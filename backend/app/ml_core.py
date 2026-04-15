import json, time
from pathlib import Path
import numpy as np
import pandas as pd
import joblib

from sklearn.preprocessing import OneHotEncoder
from sklearn.compose import ColumnTransformer
from sklearn.pipeline import Pipeline
from sklearn.linear_model import LogisticRegression
from sklearn.isotonic import IsotonicRegression
from sklearn.calibration import calibration_curve
from sklearn.metrics import (
    roc_auc_score, average_precision_score, brier_score_loss,
    confusion_matrix, precision_score, recall_score
)

import lightgbm as lgb
import shap


# ----------------------------
# Helpers
# ----------------------------
def psi(expected, actual, bins=10):
    expected = np.asarray(expected, dtype=float)
    actual = np.asarray(actual, dtype=float)
    if expected.size == 0 or actual.size == 0:
        return 0.0
    if np.all(expected == expected[0]) or np.all(actual == actual[0]):
        return 0.0
    qs = np.linspace(0, 1, bins + 1)
    edges = np.quantile(expected, qs)
    edges = np.unique(edges)
    if len(edges) < 3:
        return 0.0
    e_counts, _ = np.histogram(expected, bins=edges)
    a_counts, _ = np.histogram(actual, bins=edges)
    e_perc = (e_counts + 1e-6) / (e_counts.sum() + 1e-6)
    a_perc = (a_counts + 1e-6) / (a_counts.sum() + 1e-6)
    return float(np.sum((e_perc - a_perc) * np.log(e_perc / a_perc)))


def ingest_multifile(demo_path, services_path, billing_path, labels_path=None):
    demo = pd.read_csv(demo_path)
    services = pd.read_csv(services_path)
    billing = pd.read_csv(billing_path)

    for df in (demo, services, billing):
        df.columns = df.columns.str.strip()
        if "customerID" not in df.columns:
            raise ValueError("All files must contain customerID")

    demo = demo.drop_duplicates("customerID")
    services = services.drop_duplicates("customerID")
    billing = billing.drop_duplicates("customerID")

    table = demo.merge(services, on="customerID", how="inner").merge(billing, on="customerID", how="inner")

    if labels_path:
        labels = pd.read_csv(labels_path)
        labels.columns = labels.columns.str.strip()
        labels = labels.drop_duplicates("customerID")
        table = table.merge(labels[["customerID", "Churn"]], on="customerID", how="inner")

    return table


def build_features(df: pd.DataFrame):
    df = df.copy()
    df.columns = df.columns.str.strip()

    if "TotalCharges" in df.columns:
        df["TotalCharges"] = pd.to_numeric(df["TotalCharges"].astype(str).str.strip(), errors="coerce").fillna(0)

    if "tenure" in df.columns:
        df["tenure"] = pd.to_numeric(df["tenure"], errors="coerce").fillna(0).astype(int)

    if all(c in df.columns for c in ["MonthlyCharges", "TotalCharges", "tenure"]):
        denom = df["tenure"].replace(0, 1)
        df["avg_monthly_spend"] = df["TotalCharges"] / denom
        df["recent_charge_delta"] = df["MonthlyCharges"] - df["avg_monthly_spend"]

    # pseudo temporal split (because Telco dataset doesn't have month)
    if "tenure" in df.columns:
        base = pd.Timestamp("2019-01-01")
        df["as_of_date"] = base + pd.to_timedelta(df["tenure"] * 30, unit="D")

    return df


# ----------------------------
# Calibration wrapper (works on sklearn 1.8+)
# ----------------------------
class ManualCalibratedModel:
    """
    Wraps a fitted classifier (pipeline) and calibrates using a separate validation set.
    - method="sigmoid": Platt scaling via LogisticRegression on logit(p)
    - method="isotonic": IsotonicRegression on p
    """
    def __init__(self, base_estimator, method="sigmoid"):
        self.base_estimator = base_estimator
        self.method = method
        self._calibrator = None
        self._eps = 1e-6

    def fit_calibrator(self, X_cal, y_cal):
        p = self.base_estimator.predict_proba(X_cal)[:, 1]

        if self.method == "sigmoid":
            # Platt scaling on logit(p)
            p_clip = np.clip(p, self._eps, 1 - self._eps)
            z = np.log(p_clip / (1 - p_clip)).reshape(-1, 1)

            lr = LogisticRegression(max_iter=1000)
            lr.fit(z, y_cal)
            self._calibrator = ("sigmoid", lr)

        elif self.method == "isotonic":
            ir = IsotonicRegression(out_of_bounds="clip")
            ir.fit(p, y_cal)
            self._calibrator = ("isotonic", ir)

        else:
            raise ValueError("Unknown calibration method. Use 'sigmoid' or 'isotonic'.")

        return self

    def _apply_calibration(self, p):
        if self._calibrator is None:
            return np.clip(p, 0.0, 1.0)

        kind, cal = self._calibrator
        if kind == "sigmoid":
            p_clip = np.clip(p, self._eps, 1 - self._eps)
            z = np.log(p_clip / (1 - p_clip)).reshape(-1, 1)
            p_cal = cal.predict_proba(z)[:, 1]
        else:
            p_cal = cal.transform(p)

        return np.clip(p_cal, 0.0, 1.0)

    def predict_proba(self, X):
        p_raw = self.base_estimator.predict_proba(X)[:, 1]
        p_cal = self._apply_calibration(p_raw)
        return np.column_stack([1 - p_cal, p_cal])


# ----------------------------
# Training / Scoring
# ----------------------------
def train_models(df: pd.DataFrame, artifacts_dir: Path):
    start_time = time.time()
    df = build_features(df)
    if "Churn" not in df.columns:
        raise ValueError("Training requires 'Churn' column")

    y = df["Churn"].replace({"Yes": 1, "No": 0}).astype(int)
    X = df.drop(columns=["Churn"])
    X_feat = X.drop(columns=["customerID"], errors="ignore")

    if "as_of_date" not in X_feat.columns:
        raise ValueError("Expected tenure to create pseudo temporal split.")

    X_feat = X_feat.sort_values("as_of_date")
    y = y.loc[X_feat.index]
    X_feat = X_feat.drop(columns=["as_of_date"])

    n = len(X_feat)
    i1, i2 = int(n * 0.6), int(n * 0.8)
    Xtr, ytr = X_feat.iloc[:i1], y.iloc[:i1]
    Xva, yva = X_feat.iloc[i1:i2], y.iloc[i1:i2]
    Xte, yte = X_feat.iloc[i2:], y.iloc[i2:]

    cat_cols = Xtr.select_dtypes(include=["object"]).columns.tolist()
    num_cols = [c for c in Xtr.columns if c not in cat_cols]

    pre = ColumnTransformer([
        ("cat", OneHotEncoder(handle_unknown="ignore"), cat_cols),
        ("num", "passthrough", num_cols),
    ])

    lr_pipe = Pipeline([
        ("pre", pre),
        ("clf", LogisticRegression(max_iter=900, class_weight="balanced"))
    ])

    lgbm_pipe = Pipeline([
        ("pre", pre),
        ("clf", lgb.LGBMClassifier(
            n_estimators=450, learning_rate=0.05, random_state=42, class_weight="balanced"
        ))
    ])

    # Fit base models on TRAIN
    lr_pipe.fit(Xtr, ytr)
    lgbm_pipe.fit(Xtr, ytr)

    # Calibrate on VALIDATION (manual calibration to avoid cv="prefit")
    lr_cal = ManualCalibratedModel(lr_pipe, method="sigmoid").fit_calibrator(Xva, yva)
    lgb_cal = ManualCalibratedModel(lgbm_pipe, method="isotonic").fit_calibrator(Xva, yva)

    def eval_model(name, model):
        p = model.predict_proba(Xte)[:, 1]
        roc = roc_auc_score(yte, p)
        pr = average_precision_score(yte, p)
        brier = brier_score_loss(yte, p)

        prob_true, prob_pred = calibration_curve(yte, p, n_bins=10, strategy="uniform")

        def recall_lift_at(k):
            kN = max(1, int(len(p) * k))
            idx = np.argsort(p)[::-1][:kN]
            recall_k = yte.iloc[idx].sum() / max(1, yte.sum())
            base_rate = float(yte.mean())
            lift_k = (float(yte.iloc[idx].mean()) / base_rate) if base_rate > 0 else 0.0
            return float(recall_k), float(lift_k)

        r5, l5 = recall_lift_at(0.05)
        r10, l10 = recall_lift_at(0.10)

        return {
            "name": name,
            "roc_auc": float(roc),
            "pr_auc": float(pr),
            "brier": float(brier),
            "reliability": {"prob_true": prob_true.tolist(), "prob_pred": prob_pred.tolist()},
            "recall_lift": {"recall@5%": r5, "lift@5%": l5, "recall@10%": r10, "lift@10%": l10},
            "test_cache": {"y": yte.to_numpy().tolist(), "p": p.tolist()},
        }

    m_lr = eval_model("logreg_cal", lr_cal)
    m_lgb = eval_model("lgbm_cal", lgb_cal)

    version = time.strftime("%Y%m%d_%H%M%S")
    vdir = artifacts_dir / version
    vdir.mkdir(parents=True, exist_ok=True)

    joblib.dump({"model": lr_cal, "metrics": m_lr}, vdir / "logreg_cal.joblib")
    joblib.dump({"model": lgb_cal, "metrics": m_lgb}, vdir / "lgbm_cal.joblib")

    baseline = {}
    for col in ["tenure", "MonthlyCharges", "TotalCharges", "recent_charge_delta"]:
        if col in Xtr.columns:
            baseline[col] = Xtr[col].astype(float).tolist()
    (vdir / "baseline.json").write_text(json.dumps(baseline))

    reg_path = artifacts_dir / "registry.json"
    registry = json.loads(reg_path.read_text()) if reg_path.exists() else []
    best = "lgbm_cal" if m_lgb["pr_auc"] >= m_lr["pr_auc"] else "logreg_cal"
    registry.append({"version": version, "best": best, "metrics": {"logreg_cal": m_lr, "lgbm_cal": m_lgb}})
    reg_path.write_text(json.dumps(registry, indent=2))

    train_time_sec = round(time.time() - start_time, 2)

    return {"version": version, "best": best, "training_time": train_time_sec, "metrics": {"logreg_cal": m_lr, "lgbm_cal": m_lgb}}


def score_with_reasons(df: pd.DataFrame, artifacts_dir: Path, version: str, model_key: str, top_k: float):
    df = build_features(df)
    ids = df["customerID"] if "customerID" in df.columns else pd.Series(range(len(df)))
    X_feat = df.drop(columns=["customerID", "Churn", "as_of_date"], errors="ignore")

    pack = joblib.load(artifacts_dir / version / f"{model_key}.joblib")
    model = pack["model"]
    p = model.predict_proba(X_feat)[:, 1]

    out = pd.DataFrame({"customerID": ids, "churn_probability": p}).sort_values("churn_probability", ascending=False)
    n = max(1, int(len(out) * top_k))
    top = out.head(n).copy()

    # drift PSI
    baseline_path = artifacts_dir / version / "baseline.json"
    drift = {}
    if baseline_path.exists():
        baseline = json.loads(baseline_path.read_text())
        for col in baseline:
            if col in df.columns:
                drift[col] = psi(np.array(baseline[col], dtype=float), df[col].astype(float).to_numpy(), bins=10)
    drift["score"] = psi(np.array(pack["metrics"]["test_cache"]["p"], dtype=float), p, bins=10)

    # SHAP reasons for Top-K only
    base_pipe = model.base_estimator
    pre = base_pipe.named_steps["pre"]
    clf = base_pipe.named_steps["clf"]

    X_top = X_feat.loc[top.index]
    X_trans = pre.transform(X_top)
    X_dense = X_trans.toarray() if hasattr(X_trans, "toarray") else np.asarray(X_trans)

    try:
        fnames = list(pre.get_feature_names_out())
    except Exception:
        fnames = [f"f{i}" for i in range(X_dense.shape[1])]

    if model_key == "lgbm_cal":
        explainer = shap.TreeExplainer(clf)
        sv = explainer.shap_values(X_dense)
        shap_vals = sv[1] if isinstance(sv, list) else sv
    else:
        explainer = shap.LinearExplainer(clf, X_dense, feature_names=fnames)
        shap_vals = explainer.shap_values(X_dense)

    def pretty(f):
        f = f.lower()
        if "tenure" in f: return "Short/low tenure"
        if "monthlycharges" in f: return "High monthly charges"
        if "totalcharges" in f: return "Total charges pattern"
        if "contract" in f: return "Contract type"
        if "techsupport" in f: return "Lack of tech support"
        if "onlinesecurity" in f: return "No online security"
        if "internetservice" in f: return "Internet service type"
        if "paymentmethod" in f: return "Payment method"
        return f.replace("cat__", "").replace("num__", "")

    def top3(i):
        row = shap_vals[i]
        idx = np.argsort(np.abs(row))[::-1][:3]
        reasons = []
        for j in idx:
            direction = "increases risk" if row[j] > 0 else "reduces risk"
            reasons.append(f"{pretty(fnames[j])} ({direction})")
        return reasons

    top["reasons"] = [top3(i) for i in range(len(top))]
    return top, drift


def metrics_at_threshold(artifacts_dir: Path, version: str, model_key: str, threshold: float):
    pack = joblib.load(artifacts_dir / version / f"{model_key}.joblib")
    y = np.array(pack["metrics"]["test_cache"]["y"], dtype=int)
    p = np.array(pack["metrics"]["test_cache"]["p"], dtype=float)
    pred = (p >= threshold).astype(int)

    cm = confusion_matrix(y, pred).tolist()
    prec = precision_score(y, pred, zero_division=0)
    rec = recall_score(y, pred, zero_division=0)

    return {
        "threshold": float(threshold),
        "precision": float(prec),
        "recall": float(rec),
        "expected_positives": int(pred.sum()),
        "confusion_matrix": cm,
    }
