import pandas as pd
from pathlib import Path

BASE = Path(__file__).resolve().parent
src = BASE / "WA_Fn-UseC_-Telco-Customer-Churn.csv"
outdir = BASE / "multifile"
outdir.mkdir(exist_ok=True)

df = pd.read_csv(src)
df.columns = df.columns.str.strip()

df["TotalCharges"] = pd.to_numeric(df["TotalCharges"].astype(str).str.strip(), errors="coerce").fillna(0)

demo = df[["customerID", "gender", "SeniorCitizen", "Partner", "Dependents", "tenure"]].copy()
demo.to_csv(outdir / "demographics.csv", index=False)

services_cols = [
    "customerID","PhoneService","MultipleLines","InternetService","OnlineSecurity",
    "OnlineBackup","DeviceProtection","TechSupport","StreamingTV","StreamingMovies"
]
df[services_cols].copy().to_csv(outdir / "services.csv", index=False)

billing = df[[
    "customerID","Contract","PaperlessBilling","PaymentMethod","MonthlyCharges","TotalCharges"
]].copy()
billing.to_csv(outdir / "billing.csv", index=False)

labels = df[["customerID","Churn"]].copy()
labels.to_csv(outdir / "labels.csv", index=False)

print("DONE. Files created in:", outdir)
for p in outdir.glob("*.csv"):
    print(" -", p.name)
