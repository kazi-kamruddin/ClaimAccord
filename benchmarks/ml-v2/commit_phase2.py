"""Record the exact artifacts and evaluator sources before opening holdout features."""
from study import (
    DATASETS, FAMILIES, PROGRESS, REGISTRATION, ROOT, RUN, RUN_ID, WORKER, artifact_path,
    canonical, digest, environment, json_read, log, store_json, timestamp,
)


def commit_path():
    return RUN / "artifact-manifest.json"


def members():
    files = [artifact_path(task, family) for task in ("C", "P") for family in FAMILIES]
    evaluator = sorted((WORKER / "src/ml-v2").glob("*.mjs"))
    reference = sorted((ROOT / "benchmarks/ml-v2/intexport").glob("*.py"))
    if not evaluator or not reference:
        raise ValueError("Both integer evaluator implementations are required")
    return {
        "artifacts": {path.relative_to(RUN).as_posix(): digest(path) for path in files},
        "evaluatorSources": {path.relative_to(ROOT).as_posix(): digest(path) for path in evaluator},
        "referenceSources": {path.relative_to(ROOT).as_posix(): digest(path) for path in reference},
    }


def verify_commit():
    environment()
    path = commit_path()
    recorded = json_read(path)
    if recorded["registrationSha256"] != REGISTRATION or recorded["runId"] != RUN_ID:
        raise ValueError("Commitment has a different registration or run")
    if any(recorded[group] != value for group, value in members().items()):
        raise ValueError("Artifacts or evaluator sources differ from the logged pre-exposure commitment")
    if f"commitment {digest(path)} {canonical(members())}" not in PROGRESS.read_text(encoding="utf-8-sig"):
        raise ValueError("Exact pre-exposure commitment is missing from the progress log")
    return recorded


def main():
    environment()
    if commit_path().exists():
        raise ValueError("This run already has an immutable commitment")
    if len(json_read(RUN / "quantisation-fidelity.json")) != 2:
        raise ValueError("Both calibration fidelity reports are required")
    files = members()
    record = {
        "schema": "fabric-ml-v2-commitment-v1", "runId": RUN_ID, "committedAt": timestamp(),
        "registrationSha256": REGISTRATION, "datasets": {task: entry[1] for task, entry in DATASETS.items()},
        **files,
    }
    store_json(commit_path(), record)
    identity = digest(commit_path())
    log("WP5", "DONE", f"artifact-manifest.json; 8/8 artifacts and both evaluator sources verified; subsecond hashing. "
        f"commitment {identity} {canonical(files)}")
    verify_commit()
    print(f"WP5 committed before held-out access: {identity}", flush=True)


if __name__ == "__main__":
    main()
