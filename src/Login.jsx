import { useState } from "react";
import api, { API_BASE } from "./api";
import { setAuth } from "./utils/auth";

function niceErr(e) {
  return (
    e?.response?.data?.detail ||
    e?.response?.data?.message ||
    e?.message ||
    "Unknown error"
  );
}

export default function Login({ onSuccess }) {
  const [err, setErr] = useState("");
  const [loading, setLoading] = useState(false);
  const [selectedRole, setSelectedRole] = useState(null);
  const [password, setPassword] = useState("");

  const doLogin = async (e) => {
    if (e) e.preventDefault();
    setErr("");
    setLoading(true);
    try {
      const res = await api.post("/auth/login", { username: selectedRole, password });
      const token = res.data?.access_token;
      const role = res.data?.role || "analyst";

      if (!token) throw new Error("No access_token returned from backend.");

      setAuth(token, role);
      onSuccess?.();
    } catch (e) {
      setErr(niceErr(e));
    } finally {
      setLoading(false);
    }
  };

  const handleRoleSelect = (roleName) => {
    setSelectedRole(roleName);
    setPassword("");
    setErr("");
  };

  return (
    <div className="landing">
      <div className="landing__left">
        <div className="landing__brand">
          <img src="/logo.png" alt="ChurnLens Logo" className="logo-large" onError={(e) => e.target.style.display='none'} />
          <div className="brand__title" style={{ textAlign: "left", marginBottom: 0 }}>ChurnLens Dashboard</div>
        </div>
        <div className="landing__hero">
          Transform customer data into actionable retention strategies using advanced machine learning.
        </div>
        
        <div className="landing__features">
          <div className="feature">
            <div className="feature__dot"></div>
            <div>
              <div className="feature__title">Automated ML Pipelines</div>
              <div className="feature__desc">Seamlessly ingest demographics, services, and billing data to compare state-of-the-art models like LightGBM.</div>
            </div>
          </div>
          <div className="feature">
            <div className="feature__dot"></div>
            <div>
              <div className="feature__title">SHAP Explainability</div>
              <div className="feature__desc">Understand exactly why any given customer is predicted to churn with feature-level reasons.</div>
            </div>
          </div>
          <div className="feature">
            <div className="feature__dot"></div>
            <div>
              <div className="feature__title">Interactive Thresholds</div>
              <div className="feature__desc">Manually fine-tune the decision threshold to balance precision and recall tailored to your business needs.</div>
            </div>
          </div>
        </div>
      </div>

      <div className="landing__right">
        <div className="login-panel card">
          <h2 className="login-panel__title">{!selectedRole ? "Select Workspace Role" : "Enter Password"}</h2>
          <p className="login-panel__sub">{!selectedRole ? "Choose how you want to securely access the system." : `Please authenticate to access the ${selectedRole} workspace.`}</p>

          {err && <div className="alert alert--bad" style={{ padding: "12px 16px" }}>❌ {err}</div>}

          {!selectedRole ? (
            <div className="role-cards">
              <button 
                type="button"
                className="role-card" 
                onClick={() => handleRoleSelect("analyst")}
                disabled={loading}
              >
                <div className="role-card__header">
                  <span className="role-card__icon">📊</span>
                  <span className="role-card__name">Login as Analyst</span>
                </div>
                <div className="role-card__desc">
                  Full system access. Upload raw data, initiate training pipelines, run evaluations, and export scoring data.
                </div>
              </button>

              <button 
                type="button"
                className="role-card" 
                onClick={() => handleRoleSelect("viewer")}
                disabled={loading}
              >
                <div className="role-card__header">
                  <span className="role-card__icon">👀</span>
                  <span className="role-card__name">Login as Viewer</span>
                </div>
                <div className="role-card__desc">
                  Read-only access. View existing datasets, analyze generation metrics, and download Top-K scored exports.
                </div>
              </button>
            </div>
          ) : (
            <form onSubmit={doLogin} style={{ display: "flex", flexDirection: "column", gap: "20px" }}>
              <div style={{ background: "rgba(255,255,255,0.6)", border: "1px solid rgba(14,47,118,0.15)", padding: "16px", borderRadius: "12px", display: "flex", alignItems: "center", gap: "12px" }}>
                 <span className="role-card__icon" style={{ fontSize: "20px", display: "inline-block" }}>{selectedRole === "analyst" ? "📊" : "👀"}</span>
                 <span style={{ fontWeight: 600, fontSize: "16px", color: "var(--text-main)" }}>{selectedRole === "analyst" ? "Analyst Role" : "Viewer Role"}</span>
              </div>
              
              <div>
                <label className="label">Password <span className="req">*</span></label>
                <input 
                  type="password" 
                  value={password} 
                  onChange={e => setPassword(e.target.value)} 
                  autoFocus 
                  placeholder="Enter your secure password" 
                />
              </div>

              <div className="row" style={{ marginTop: "8px" }}>
                 <button type="button" className="btn" onClick={() => setSelectedRole(null)} disabled={loading}>
                   ← Back
                 </button>
                 <button type="submit" className="btn btn--primary" disabled={loading || !password} style={{ flex: 1 }}>
                   Sign In securely
                 </button>
              </div>
            </form>
          )}

          <div className="login-panel__footer muted small">
            API Base: {API_BASE} <br/>Ensure your backend is running on port 8000.
          </div>
        </div>
      </div>
    </div>
  );
}
