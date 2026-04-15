import { useEffect, useMemo, useState } from "react";
import api from "./api";
import Badge from "./components/Badge";
import StepProgress from "./components/StepProgress";
import FileDropZone from "./components/FileDropZone";
import { isViewer } from "./utils/auth";

function niceErr(e) {
  return (
    e?.response?.data?.detail ||
    e?.response?.data?.message ||
    e?.message ||
    "Unknown error"
  );
}

const MODEL_LABEL = {
  logreg_cal: "LogReg (calibrated)",
  lgbm_cal: "LightGBM (calibrated)",
};

export default function Dashboard({ role, onLogout }) {
  const viewerMode = (role || "").toLowerCase() === "viewer" || isViewer();

  // step status
  const [ingestStatus, setIngestStatus] = useState("idle");
  const [trainStatus, setTrainStatus] = useState("idle");
  const [scoreStatus, setScoreStatus] = useState("idle");

  const steps = useMemo(
    () => [
      { label: "Ingest", status: ingestStatus },
      { label: "Train", status: trainStatus },
      { label: "Score", status: scoreStatus },
    ],
    [ingestStatus, trainStatus, scoreStatus]
  );

  // files
  const [demographics, setDemographics] = useState(null);
  const [services, setServices] = useState(null);
  const [billing, setBilling] = useState(null);
  const [labels, setLabels] = useState(null);

  // dataset
  const [datasetId, setDatasetId] = useState("");
  const [summary, setSummary] = useState(null);

  // models registry
  const [models, setModels] = useState([]);
  const [version, setVersion] = useState("");
  const [modelKey, setModelKey] = useState("logreg_cal");
  const [recommended, setRecommended] = useState(null);

  // train feedback
  const [trainInfo, setTrainInfo] = useState(null);

  // score
  const [topK, setTopK] = useState(0.1);
  const [scoreInfo, setScoreInfo] = useState(null); // {export_id, preview, drift}

  // threshold
  const [threshold, setThreshold] = useState(0.5);
  const [thMetrics, setThMetrics] = useState(null);

  // banner
  const [banner, setBanner] = useState({ tone: "neutral", text: "" });

  const show = (tone, text) => setBanner({ tone, text });

  // --------- load models after login ----------
  useEffect(() => {
    refreshModels();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function refreshModels(autoPick = true) {
    try {
      const res = await api.get("/models");
      const list = Array.isArray(res.data) ? res.data : [];
      setModels(list);

      const v = version || list?.[0]?.version || "";
      if (v) setVersion(v);

      const entry = list.find((x) => x.version === v) || list?.[0];
      const best = entry?.best || null;

      if (best) {
        setRecommended({ version: entry.version, best });
        if (autoPick) setModelKey(best); // ✅ auto-select best
      }
    } catch (e) {
      show("bad", `Failed to load models: ${niceErr(e)}`);
    }
  }

  const selectedEntry = useMemo(() => {
    return models.find((x) => x.version === version) || null;
  }, [models, version]);

  const selectedMetrics = useMemo(() => {
    const m = selectedEntry?.metrics || null;
    return m ? m[modelKey] : null;
  }, [selectedEntry, modelKey]);

  // --------- ingest ----------
  async function ingest() {
    setIngestStatus("working");
    setTrainStatus("idle");
    setScoreStatus("idle");
    setTrainInfo(null);
    setScoreInfo(null);
    setThMetrics(null);

    try {
      if (viewerMode) throw new Error("Viewer mode: Upload/Ingest is hidden.");

      if (!demographics || !services || !billing) {
        throw new Error("Please select demographics.csv, services.csv, and billing.csv");
      }

      const fd = new FormData();
      fd.append("demographics", demographics);
      fd.append("services", services);
      fd.append("billing", billing);
      if (labels) fd.append("labels", labels);

      const res = await api.post("/ingest", fd, {
        headers: { "Content-Type": "multipart/form-data" },
      });

      const data = res.data || {};
      setDatasetId(data.dataset_id || "");
      setSummary({
        rows: data.rows,
        cols: data.cols,
        hasLabels: data.has_labels,
      });

      setIngestStatus("done");
      show("ok", "Ingest completed successfully.");
    } catch (e) {
      setIngestStatus("error");
      show("bad", `Ingest failed: ${niceErr(e)}`);
    }
  }

  // --------- train ----------
  async function train() {
    setTrainStatus("working");
    setScoreStatus("idle");
    setTrainInfo(null);
    setScoreInfo(null);
    setThMetrics(null);

    try {
      if (viewerMode) throw new Error("Viewer mode: Training is hidden.");
      if (!datasetId) throw new Error("Please ingest a dataset first.");

      const res = await api.post("/train", { dataset_id: datasetId });
      const data = res.data || {};
      setTrainInfo({ version: data.version, best: data.best });

      setTrainStatus("done");
      show("ok", `Training done. Version: ${data.version} | Best: ${data.best}`);

      // refresh and auto-select recommended
      await refreshModels(true);
      setVersion(data.version);
      setModelKey(data.best);
    } catch (e) {
      setTrainStatus("error");
      show("bad", `Training failed: ${niceErr(e)}`);
    }
  }

  // --------- score ----------
  async function score() {
    setScoreStatus("working");
    setScoreInfo(null);
    setThMetrics(null);

    try {
      if (!datasetId) throw new Error("Dataset ID is missing (Ingest first, or paste Dataset ID).");
      if (!version) throw new Error("Select a model version.");
      if (!modelKey) throw new Error("Select a model.");

      // ✅ Your backend expects "model" (not model_key)
      const res = await api.post("/score", {
        dataset_id: datasetId,
        version,
        model: modelKey,
        top_k: Number(topK),
      });

      setScoreInfo(res.data || {});
      setScoreStatus("done");
      show("ok", "Scoring completed. Preview available + export ready.");
    } catch (e) {
      setScoreStatus("error");
      show("bad", `Scoring failed: ${niceErr(e)}`);
    }
  }

  // --------- download export (AUTH SAFE) ----------
  async function downloadExport() {
    const exportId = scoreInfo?.export_id;
    if (!exportId) return;

    try {
      // ✅ Your backend endpoint: GET /export/{export_id}
      const res = await api.get(`/export/${exportId}`, { responseType: "blob" });
      const blob = new Blob([res.data], { type: "text/csv" });
      const url = URL.createObjectURL(blob);

      const a = document.createElement("a");
      a.href = url;
      a.download = `churnlens_topk_${exportId}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (e) {
      show("bad", `Download failed: ${niceErr(e)}`);
    }
  }

  // --------- threshold metrics ----------
  async function getThresholdMetrics() {
    setThMetrics(null);
    try {
      if (!version) throw new Error("Select a model version first.");
      if (!modelKey) throw new Error("Select a model first.");

      // ✅ Your backend: GET /eval/threshold?version=&model=&threshold=
      const res = await api.get("/eval/threshold", {
        params: { version, model: modelKey, threshold: Number(threshold) },
      });

      setThMetrics(res.data);
      show("ok", "Threshold metrics loaded.");
    } catch (e) {
      show("bad", `Threshold metrics failed: ${niceErr(e)}`);
    }
  }

  // --------- UI helpers ----------
  const chips = useMemo(() => {
    if (!selectedMetrics) return [];
    return [
      ["ROC-AUC", selectedMetrics.roc_auc],
      ["PR-AUC", selectedMetrics.pr_auc],
      ["Brier", selectedMetrics.brier],
      ["Recall@10%", selectedMetrics["recall@10%"]],
      ["Lift@10%", selectedMetrics["lift@10%"]],
    ];
  }, [selectedMetrics]);

  const recommendedActive =
    recommended?.version === version && recommended?.best === modelKey;

  return (
    <div className="page">
      <div className="topbar">
        <div className="row" style={{ gap: "12px" }}>
          <img src="/logo.png" alt="Logo" className="logo" onError={(e) => e.target.style.display='none'} />
          <div className="title">ChurnLens Dashboard</div>
        </div>
        <div className="right">
          <span className="muted">
            Role: <b>{role}</b>
          </span>
          {viewerMode ? <Badge tone="warn">Viewer mode</Badge> : <Badge tone="ok">Analyst mode</Badge>}
          <button className="btn" onClick={onLogout}>
            Logout
          </button>
        </div>
      </div>

      {banner.text ? (
        <div className={`alert alert--${banner.tone}`}>{banner.text}</div>
      ) : null}

      <div className="card">
        <div className="card__head">
          <div className="card__title">Progress</div>
          <div className="muted">Ingest → Train → Score</div>
        </div>
        <StepProgress steps={steps} />
      </div>

      {/* Viewer: allow manual dataset id */}
      {viewerMode ? (
        <div className="card">
          <div className="card__head">
            <div className="card__title">Dataset</div>
            <div className="muted">Viewer mode hides Upload/Train. Paste Dataset ID provided by Analyst.</div>
          </div>
          <div className="row">
            <div style={{ width: 420 }}>
              <div className="label">Dataset ID</div>
              <input value={datasetId} onChange={(e) => setDatasetId(e.target.value)} placeholder="Paste dataset id here" />
            </div>
          </div>
        </div>
      ) : null}

      {/* 1) Ingest (Analyst only) */}
      {!viewerMode ? (
        <div className="card">
          <div className="card__head">
            <div className="card__title">1) Upload & Ingest (Multi-file)</div>
            <div className="muted">Drag & drop CSV files (demographics, services, billing + optional labels).</div>
          </div>

          <div className="grid2">
            <FileDropZone
              label="demographics.csv"
              hint="Customer demographic details"
              file={demographics}
              onPick={setDemographics}
              required
            />
            <FileDropZone
              label="services.csv"
              hint="Subscribed services / plans"
              file={services}
              onPick={setServices}
              required
            />
            <FileDropZone
              label="billing.csv"
              hint="Charges and billing fields"
              file={billing}
              onPick={setBilling}
              required
            />
            <FileDropZone
              label="labels.csv (for training)"
              hint="Churn labels (Yes/No) used for model training"
              file={labels}
              onPick={setLabels}
              required={false}
            />
          </div>

          <div className="row">
            <button className="btn btn--primary" onClick={ingest}>
              Ingest
            </button>

            {datasetId ? <Badge tone="ok">Dataset: {datasetId}</Badge> : <Badge tone="neutral">No dataset</Badge>}

            {summary ? (
              <span className="muted">
                Rows: <b>{summary.rows}</b> | Cols: <b>{summary.cols}</b> | Has Labels:{" "}
                <b>{String(summary.hasLabels)}</b>
              </span>
            ) : null}
          </div>
        </div>
      ) : null}

      {/* 2) Train (Analyst only) */}
      {!viewerMode ? (
        <div className="card">
          <div className="card__head">
            <div className="card__title">2) Train (Analyst only)</div>
            <div className="muted">Trains LogReg + LightGBM and chooses the best based on evaluation metrics.</div>
          </div>
          <div className="row">
            <button className="btn btn--primary" onClick={train}>
              Train
            </button>
            {trainInfo?.version ? (
              <span className="muted">
                Version: <b>{trainInfo.version}</b> | Best: <b>{trainInfo.best}</b>
                {trainInfo.training_time ? ` | Time: ${trainInfo.training_time}s` : ""}
              </span>
            ) : null}
          </div>
        </div>
      ) : null}

      {/* 3) Model selection */}
      <div className="card">
        <div className="card__head">
          <div className="card__title">3) Select Model Version</div>
          <div className="muted">Recommended model is auto-selected (best model per version).</div>
        </div>

        <div className="row wrap">
          <div style={{ width: 320 }}>
            <div className="label">Version</div>
            <select value={version} onChange={(e) => setVersion(e.target.value)}>
              {models.map((m) => (
                <option key={m.version} value={m.version}>
                  {m.version} (best: {m.best})
                </option>
              ))}
            </select>
          </div>

          <div style={{ width: 260 }}>
            <div className="label">Model</div>
            <select value={modelKey} onChange={(e) => setModelKey(e.target.value)}>
              <option value="logreg_cal">{MODEL_LABEL.logreg_cal}</option>
              <option value="lgbm_cal">{MODEL_LABEL.lgbm_cal}</option>
            </select>
          </div>

          <button className="btn" onClick={() => refreshModels(false)}>
            Refresh models
          </button>

          {recommended ? (
            <div className="row" style={{ gap: 10 }}>
              <Badge tone={recommendedActive ? "ok" : "warn"}>
                Recommended: {MODEL_LABEL[recommended.best] || recommended.best}
              </Badge>
              {!recommendedActive ? (
                <button className="btn" onClick={() => setModelKey(recommended.best)}>
                  Use recommended
                </button>
              ) : null}
            </div>
          ) : null}
        </div>

        {/* metrics chips */}
        <div className="chips">
          {chips.length ? (
            chips.map(([k, v]) => (
              <div key={k} className="chip">
                <span className="chip__k">{k}:</span>{" "}
                <span className="chip__v">{typeof v === "number" ? v.toFixed(4) : String(v)}</span>
              </div>
            ))
          ) : (
            <div className="muted">No metrics loaded yet. Train or refresh models.</div>
          )}
        </div>
      </div>

      {/* 4) Score + export + reasons */}
      <div className="card">
        <div className="card__head">
          <div className="card__title">4) Score Top-K + Export + Reasons (SHAP)</div>
          <div className="muted">Scores customers, generates Top-K preview, and exports CSV results.</div>
        </div>

        <div className="row wrap">
          <div style={{ width: 260 }}>
            <div className="label">Top-K fraction (0.10 = top 10%)</div>
            <input
              value={topK}
              onChange={(e) => setTopK(e.target.value)}
              placeholder="0.1"
            />
          </div>

          <div style={{ width: 420 }}>
            <div className="label">Dataset ID</div>
            <input
              value={datasetId}
              onChange={(e) => setDatasetId(e.target.value)}
              placeholder="(auto after ingest) or paste here"
            />
          </div>

          <button className="btn btn--primary" onClick={score}>
            Score
          </button>

          <button className="btn" onClick={downloadExport} disabled={!scoreInfo?.export_id}>
            Download Export CSV
          </button>
        </div>

        {scoreInfo?.export_id ? (
          <div className="muted small">Export ID: <b>{scoreInfo.export_id}</b></div>
        ) : null}

        {scoreInfo?.preview?.length ? (
          <>
            <div className="subhead">Top-K Preview (first 20)</div>
            <div className="table">
              <div className="table__row table__head">
                <div>customerID</div>
                <div>churn_probability</div>
                <div>reasons</div>
              </div>
              {scoreInfo.preview.map((r, idx) => (
                <div key={idx} className="table__row">
                  <div>{r.customerID}</div>
                  <div>{Number(r.churn_probability).toFixed(4)}</div>
                  <div>{Array.isArray(r.reasons) ? r.reasons.join(" | ") : String(r.reasons)}</div>
                </div>
              ))}
            </div>
          </>
        ) : null}

        {scoreInfo?.drift ? (
          <div className="muted small">
            Drift (PSI): tenure={scoreInfo.drift.tenure_psi?.toFixed?.(4)} , monthlyCharges={scoreInfo.drift.monthlyCharges_psi?.toFixed?.(4)}
          </div>
        ) : null}
      </div>

      <div className="card">
        <div className="card__head" style={{ marginBottom: "12px" }}>
          <div className="card__title">5) Threshold Metrics (Confusion Matrix)</div>
          <div className="muted">Evaluates precision/recall at a chosen threshold.</div>
        </div>

        <div className="alert alert--ok" style={{ fontSize: "14px", marginBottom: "20px", marginTop: 0 }}>
          <b>Why tweak the Threshold?</b> The model predicts a <i>probability</i> of churn (0.0 to 1.0). By default, a threshold of 0.5 is used to label "Churn=Yes". 
          If you lower the threshold (e.g., 0.3), you catch more potential churners (<b>Higher Recall</b>), but you might mislabel more loyal customers (<b>Lower Precision</b>). 
          The confusion matrix below helps you visually measure this trade-off between false alarms (FP) and missed churners (FN).
        </div>

        <div className="row wrap">
          <div style={{ width: 240 }}>
            <div className="label">Threshold</div>
            <input value={threshold} onChange={(e) => setThreshold(e.target.value)} />
          </div>
          <button className="btn btn--primary" onClick={getThresholdMetrics}>
            Get Metrics
          </button>
        </div>

        {thMetrics ? (
          <>
            <div className="chips">
              <div className="chip"><span className="chip__k">Precision:</span> <span className="chip__v">{Number(thMetrics.precision).toFixed(4)}</span></div>
              <div className="chip"><span className="chip__k">Recall:</span> <span className="chip__v">{Number(thMetrics.recall).toFixed(4)}</span></div>
              <div className="chip"><span className="chip__k">Expected positives:</span> <span className="chip__v">{thMetrics.expected_positives}</span></div>
            </div>
            
            {(() => {
              const cm = thMetrics.cm || thMetrics.confusion_matrix;
              if (!cm || !cm.length) return null;
              return (
                <div className="cm-matrix">
                  <div className="cm-row"><div className="cm-cell header"></div><div className="cm-cell header">Pred. Negative</div><div className="cm-cell header">Pred. Positive</div></div>
                  <div className="cm-row"><div className="cm-cell header">Actual Negative</div><div className="cm-cell">{cm[0][0]} <span className="muted small">(TN)</span></div><div className="cm-cell">{cm[0][1]} <span className="muted small">(FP)</span></div></div>
                  <div className="cm-row"><div className="cm-cell header">Actual Positive</div><div className="cm-cell">{cm[1][0]} <span className="muted small">(FN)</span></div><div className="cm-cell">{cm[1][1]} <span className="muted small">(TP)</span></div></div>
                </div>
              );
            })()}
          </>
        ) : null}
      </div>
    </div>
  );
}
