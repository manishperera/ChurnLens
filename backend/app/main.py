import uuid, json
import pandas as pd
from fastapi import FastAPI, UploadFile, File, Depends, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse

from .auth import login, require_user, require_analyst
from .storage import dataset_dir, EXPORTS, ARTIFACTS
from .ml_core import ingest_multifile, train_models, score_with_reasons, metrics_at_threshold

app = FastAPI(title="ChurnLens API")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],  # prototype only
    allow_methods=["*"],
    allow_headers=["*"],
)

@app.get("/health")
def health():
    return {"status": "ok"}

@app.post("/auth/login")
def auth_login(payload: dict):
    return login(payload)

@app.post("/ingest")
async def ingest(
    demographics: UploadFile = File(...),
    services: UploadFile = File(...),
    billing: UploadFile = File(...),
    labels: UploadFile = File(None),
    user=Depends(require_user)
):
    dataset_id = str(uuid.uuid4())
    ddir = dataset_dir(dataset_id)

    (ddir / "demographics.csv").write_bytes(await demographics.read())
    (ddir / "services.csv").write_bytes(await services.read())
    (ddir / "billing.csv").write_bytes(await billing.read())

    labels_path = None
    if labels:
        (ddir / "labels.csv").write_bytes(await labels.read())
        labels_path = str(ddir / "labels.csv")

    table = ingest_multifile(
        str(ddir / "demographics.csv"),
        str(ddir / "services.csv"),
        str(ddir / "billing.csv"),
        labels_path
    )
    (ddir / "model_table.csv").write_text(table.to_csv(index=False))

    return {
        "dataset_id": dataset_id,
        "rows": int(table.shape[0]),
        "cols": int(table.shape[1]),
        "has_labels": "Churn" in table.columns,
        "null_percent_first_15_cols": {c: float(table[c].isna().mean()) for c in list(table.columns)[:15]},
    }

@app.post("/train")
def train(payload: dict, user=Depends(require_analyst)):
    dataset_id = payload.get("dataset_id")
    if not dataset_id:
        raise HTTPException(400, "dataset_id required")

    path = dataset_dir(dataset_id) / "model_table.csv"
    if not path.exists():
        raise HTTPException(404, "model_table.csv not found for this dataset")

    df = pd.read_csv(path)
    if "Churn" not in df.columns:
        raise HTTPException(400, "No labels found. Upload labels.csv to train.")

    return train_models(df, ARTIFACTS)

@app.get("/models")
def list_models(user=Depends(require_user)):
    reg = ARTIFACTS / "registry.json"
    if not reg.exists():
        return []
    return json.loads(reg.read_text())

@app.post("/score")
def score(payload: dict, user=Depends(require_user)):
    dataset_id = payload.get("dataset_id")
    version = payload.get("version")
    model_key = payload.get("model", "lgbm_cal")
    top_k = float(payload.get("top_k", 0.10))

    if not dataset_id or not version:
        raise HTTPException(400, "dataset_id and version are required")

    path = dataset_dir(dataset_id) / "model_table.csv"
    if not path.exists():
        raise HTTPException(404, "model_table.csv not found for this dataset")

    df = pd.read_csv(path)
    top, drift = score_with_reasons(df, ARTIFACTS, version, model_key, top_k)

    export_id = str(uuid.uuid4())
    exp_path = EXPORTS / f"{export_id}.csv"
    top.to_csv(exp_path, index=False)

    return {
        "export_id": export_id,
        "topk_rows": int(len(top)),
        "drift_psi": drift,
        "preview": top.head(20).to_dict(orient="records")
    }

@app.get("/export/{export_id}")
def export_file(export_id: str, user=Depends(require_user)):
    path = EXPORTS / f"{export_id}.csv"
    if not path.exists():
        raise HTTPException(404, "Export not found")
    return FileResponse(path, media_type="text/csv", filename=f"churnlens_topk_{export_id}.csv")

@app.get("/eval/threshold")
def threshold_eval(version: str, model: str = "lgbm_cal", threshold: float = 0.5, user=Depends(require_user)):
    return metrics_at_threshold(ARTIFACTS, version, model, threshold)
