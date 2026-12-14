"""Frozen identities, split access, and deterministic local study I/O."""
import csv
import hashlib
import json
import os
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

for variable in ("OMP_NUM_THREADS", "OPENBLAS_NUM_THREADS", "MKL_NUM_THREADS", "NUMEXPR_NUM_THREADS", "BLIS_NUM_THREADS"):
    os.environ[variable] = "1"

ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / "data/research/ml-v2"
DOCS = ROOT / "docs/ml-v2"
PROGRESS = ROOT / ".project-context/implementation/ML_PROGRESS.md"
WORKER = ROOT / "services/oracle-worker"
PRIOR_REGISTRATION = "9be9a835bd76001adee92f95281884e7269c643e26805db67ff34cb9ab460668"
REGISTRATION = "a60d78f3e9163025972f7744a538f7dac6c5c2c96000b79ce08f233f2e959e17"
RUN_ID = "20261130-" + REGISTRATION[:8]
RUN = DATA / f"phase2-{RUN_ID}"
DATASETS = {
    "C": ("task-c-52bf7de7600c", "73342733f22adaa1cd1f0da0bc0737c2d8c74e6d4a621d3ea335775db6df8e1d"),
    "P": ("task-p-767f590c9fec", "3b3f926928e68eeeba45c53566453bef94adbfae57dec258e5c5746197c64cdc"),
}
SPLITS = {"C": ("train", "calibration", "conformal", "test", "sealed"),
          "P": ("train", "calibration", "conformal", "test")}
FIT_SPLITS = SPLITS["C"][:3]
FAMILIES = ("nb", "xgboost", "ebm", "tabm")
DEPLOYABLE = FAMILIES[1:]
SEED = 20261130


def timestamp():
    return datetime.now(timezone(timedelta(hours=6))).isoformat(timespec="seconds")


def digest(path):
    with path.open("rb") as source:
        return hashlib.file_digest(source, "sha256").hexdigest()


def json_read(path):
    return json.loads(path.read_text(encoding="utf-8-sig"))


def canonical(value):
    return json.dumps(value, sort_keys=True, ensure_ascii=False, allow_nan=False, separators=(",", ":"))


def store_json(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(path.suffix + ".tmp")
    temporary.write_text(canonical(value) + "\n", encoding="utf-8", newline="\n")
    temporary.replace(path)


def log(wp, status, detail):
    with PROGRESS.open("a", encoding="utf-8", newline="\n") as target:
        target.write(f"- {timestamp()} | Phase 2 {wp} | {status} | {detail}\n")


def environment():
    if Path(sys.prefix).resolve() != (ROOT / ".venv-ml").resolve() or sys.version_info[:2] != (3, 11):
        raise RuntimeError("Run Phase 2 with the Fabric .venv-ml Python 3.11")
    registration = digest(DOCS / "PREREGISTRATION.md")
    if registration != REGISTRATION or (DOCS / "PREREGISTRATION.sha256").read_text().split()[0] != registration:
        raise RuntimeError("Phase 2 registration identity has changed")
    if digest(WORKER / "frozen/triage-policy.json") != "0cb01b4fd4d8a7acf352795a3ac35a3a462a862c42e5c1747ed6c7c78a8e542b":
        raise RuntimeError("Frozen triage policy identity has changed")
    for task, (name, expected) in DATASETS.items():
        if digest(DATA / name / "manifest.json") != expected:
            raise RuntimeError(f"Task {task} manifest identity has changed")


def manifest(task):
    return json_read(DATA / DATASETS[task][0] / "manifest.json")


def feature_names(task):
    data = manifest(task)
    return data["featureExtractor"]["features"] if task == "C" else data["features"]


def split_path(task, split):
    if split not in SPLITS[task]:
        raise ValueError(f"Invalid split {split} for task {task}")
    suffix = ".jsonl" if task == "C" else ".csv"
    path = DATA / DATASETS[task][0] / (split + suffix)
    if digest(path) != manifest(task)["files"][path.name]:
        raise RuntimeError(f"Phase 1 split digest mismatch for {task} {split}")
    return path


def fit_input(task, split):
    if split not in FIT_SPLITS:
        raise ValueError("Holdout access is prohibited from the fit interface")
    path = split_path(task, split)
    names = feature_names(task)
    import numpy as np

    if task == "C":
        records = []
        with path.open(encoding="utf-8") as source:
            for line in source:
                row = json.loads(line)
                records.append((row["hospitalId"], row["label"], row["features"]))
        dtype = np.float32
    else:
        with path.open(encoding="utf-8", newline="") as source:
            records = [(row["provider"], int(row["label"]), [float(row[name]) for name in names])
                       for row in csv.DictReader(source)]
        dtype = np.float64
    ids, labels, features = zip(*records, strict=True)
    matrix = np.asarray(features, dtype=dtype)
    if matrix.shape != (len(ids), len(names)) or not np.isfinite(matrix).all():
        raise ValueError(f"Invalid feature shape or value for {task} {split}")
    return np.asarray(ids), np.asarray(labels, dtype=np.int8), matrix


def feature_only(task, split):
    """Yield only numeric feature values, never parsing label or outcome fields."""
    path = split_path(task, split)
    names = feature_names(task)
    with path.open(encoding="utf-8", newline="") as source:
        if task == "C":
            for line in source:
                prefix, separator, tail = line.rpartition('"features":')
                if not prefix or not separator or not tail.rstrip().endswith("]}"):
                    raise ValueError("Task C feature array must be the last object member")
                values = json.loads(tail.rstrip()[:-1])
                if len(values) != len(names):
                    raise ValueError("Task C feature vector width mismatch")
                yield values
        else:
            header = next(source).strip().split(",")
            offset = len(header) - len(names)
            if header[offset:] != names or "label" not in header[:offset]:
                raise ValueError("Task P feature columns differ from the frozen schema")
            for line in source:
                values = line.rstrip().split(",", offset)[offset].split(",")
                if len(values) != len(names):
                    raise ValueError("Task P feature vector width mismatch")
                yield [float(value) for value in values]


def fold_index(group):
    return int.from_bytes(hashlib.sha256(f"ml-v2-inner-v1:{group}".encode()).digest()[:8], "big") % 3


def model_path(task, family):
    return RUN / "models" / f"{task}-{family}.pkl"


def artifact_path(task, family):
    return RUN / "artifacts" / f"{task}-{family}.json"
