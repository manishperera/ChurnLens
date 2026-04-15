import os
import sys
import joblib
import matplotlib.pyplot as plt
from sklearn.metrics import roc_curve, auc

print("Script started")

# Add backend folder to Python path so 'app' can be found
backend_path = os.path.abspath("backend")
sys.path.insert(0, backend_path)

print("Backend path added:", backend_path)
print("Backend exists:", os.path.exists(backend_path))

artifact_path = "artifacts/20260407_034450/logreg_cal.joblib"
print("Artifact path:", artifact_path)
print("Artifact exists:", os.path.exists(artifact_path))

pack = joblib.load(artifact_path)
print("Artifact loaded successfully")

y_true = pack["metrics"]["test_cache"]["y"]
y_prob = pack["metrics"]["test_cache"]["p"]
print("Loaded y_true and y_prob")

fpr, tpr, _ = roc_curve(y_true, y_prob)
roc_auc = auc(fpr, tpr)
print("ROC calculated. AUC =", roc_auc)

plt.figure(figsize=(6, 5))
plt.plot(fpr, tpr, label=f"ROC curve (AUC = {roc_auc:.3f})")
plt.plot([0, 1], [0, 1], linestyle="--")
plt.xlabel("False Positive Rate")
plt.ylabel("True Positive Rate")
plt.title("ROC Curve - ChurnLens")
plt.legend(loc="lower right")
plt.tight_layout()

output_file = "roc_curve_actual.png"
plt.savefig(output_file, dpi=300)
plt.close()

print("ROC curve saved as", output_file)
print("Full path:", os.path.abspath(output_file))