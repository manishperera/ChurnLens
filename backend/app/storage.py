from pathlib import Path

BASE = Path(__file__).resolve().parents[2]  # ...\ChurnLens
UPLOADS = BASE / "uploads"
EXPORTS = BASE / "exports"
ARTIFACTS = BASE / "artifacts"

for p in (UPLOADS, EXPORTS, ARTIFACTS):
    p.mkdir(parents=True, exist_ok=True)

def dataset_dir(dataset_id: str) -> Path:
    d = UPLOADS / dataset_id
    d.mkdir(exist_ok=True)
    return d
