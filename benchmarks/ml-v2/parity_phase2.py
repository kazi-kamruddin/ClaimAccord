"""Compare Python integer outputs to three fresh Node processes without labels."""
import argparse
import json
import subprocess
import tempfile
from pathlib import Path
from time import perf_counter

from commit_phase2 import commit_path, verify_commit
from dataset_facts import peak_rss_mib
from intexport.integer import score_rows
from study import (
    FAMILIES, RUN, SPLITS, WORKER, artifact_path, canonical, digest, feature_only,
    json_read, log, manifest, store_json,
)


def expected_rows(task, split):
    item = manifest(task)["splits"][split]
    return item["targets" if task == "C" else "providers"]


def spool_features():
    output = RUN / "features"
    output.mkdir(exist_ok=True)
    hashes = {}
    for task, splits in SPLITS.items():
        for split in splits:
            key = f"{task}-{split}"
            file = output / f"{key}.jsonl"
            temp = file.with_suffix(".tmp")
            with temp.open("w", encoding="utf-8", newline="\n") as sink:
                count = 0
                for count, features in enumerate(feature_only(task, split), start=1):
                    sink.write(canonical(features) + "\n")
            if count != expected_rows(task, split):
                raise ValueError(f"Feature projection row mismatch for {key}")
            temp.replace(file)
            hashes[file.name] = digest(file)
    return hashes


def python_scores():
    output = RUN / "parity" / "python"
    output.mkdir(parents=True, exist_ok=True)
    counts = {}
    for task, splits in SPLITS.items():
        artifacts = [json_read(artifact_path(task, family)) for family in FAMILIES]
        for split in splits:
            key = f"{task}-{split}"
            name = key + ".jsonl"
            with (RUN / "features" / name).open(encoding="utf-8") as source:
                features = [json.loads(line) for line in source]
            result = [score_rows(artifact, features) for artifact in artifacts]
            file = output / name
            temp = file.with_suffix(".tmp")
            with temp.open("w", encoding="utf-8", newline="\n") as sink:
                for scores in zip(*result, strict=True):
                    sink.write(canonical(dict(zip(FAMILIES, scores, strict=True))) + "\n")
            temp.replace(file)
            counts[key] = len(features)
            print(f"Python {key}: {counts[key]} rows", flush=True)
    return counts


def compare(path, other):
    """Diff the actual serialized bytes as well as retaining a provenance digest."""
    with path.open("rb") as a, other.open("rb") as b:
        while True:
            left, right = a.read(1024**2), b.read(1024**2)
            if left != right:
                break
            if not left:
                return
    with path.open("rb") as a, other.open("rb") as b:
        for index, (left, right) in enumerate(zip(a, b), start=1):
            if left != right:
                models = [family for family in FAMILIES if json.loads(left)[family] != json.loads(right)[family]]
                raise ValueError(f"Parity mismatch {other.parent.name}/{path.name} line {index}: {models}")
    raise ValueError(f"Parity output length mismatch at {other}")


def verify_parity():
    verify_commit()
    record = json_read(RUN / "parity" / "summary.json")
    if record["commitment"] != digest(commit_path()) or record["mismatches"] != 0 or len(record["freshNodeProcesses"]) != 3:
        raise ValueError("No intact three-process parity receipt")
    for key, count in record["counts"].items():
        task, split = key.split("-")
        if count != expected_rows(task, split):
            raise ValueError(f"Parity receipt row count mismatch for {key}")
        file = key + ".jsonl"
        for directory in ("python", *record["freshNodeProcesses"]):
            if digest(RUN / "parity" / directory / file) != record["scoreSha256"][file]:
                raise ValueError(f"Changed parity output in {directory}/{file}")
        if digest(RUN / "features" / file) != record["featureSha256"][file]:
            raise ValueError(f"Changed feature projection {file}")
    probe = record["taskCHoldoutProbe"]
    for split in ("test", "sealed"):
        file = f"C-{split}.jsonl"
        if digest(RUN / "parity" / "c-holdout-probe" / file) != record["scoreSha256"][file]:
            raise ValueError("Changed Task C measurement output")
        if probe["counts"][f"C-{split}"] != expected_rows("C", split):
            raise ValueError("Task C measurement row count mismatch")
    return record


def node_process(directory, counts, task_c_holdout=False):
    output = RUN / "parity" / directory
    runner = WORKER / "src/ml-v2/score-stream.mjs"
    if not output.exists():
        # An unfinished process leaves only an ignored temporary directory.
        stage = Path(tempfile.mkdtemp(prefix=f".{directory}-", dir=output.parent))
        args = ["node", "--v8-pool-size=1", str(runner), str(RUN), str(stage)]
        if task_c_holdout:
            args.append("--task-c-holdout")
        started = perf_counter()
        subprocess.run(args, check=True)
        timing = json_read(stage / "timing.json")
        timing["wallSeconds"] = perf_counter() - started
        store_json(stage / "timing.json", timing)
        validate_node(stage, counts)
        stage.replace(output)
    return validate_node(output, counts)


def validate_node(output, counts):
    timing = json_read(output / "timing.json")
    if timing["counts"] != counts:
        raise ValueError(f"Node row count mismatch: {output.name}")
    for key in counts:
        name = key + ".jsonl"
        compare(RUN / "parity" / "python" / name, output / name)
    return timing


def main(arguments=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--label-free-verification-only", action="store_true")
    args = parser.parse_args(arguments)
    verify_commit()
    summary = RUN / "parity" / "summary.json"
    if args.label_free_verification_only or summary.exists():
        verified = verify_parity()
        print(f"Byte comparison receipt verified: {verified['rows']} rows, no mismatches", flush=True)
        return
    began = perf_counter()
    features = spool_features()
    counts = python_scores()
    subprocesses = {}
    for run in range(1, 4):
        directory = f"node-{run}"
        subprocesses[directory] = node_process(directory, counts)
        print(f"{directory}: {sum(counts.values())} rows byte-identical", flush=True)
    probe = node_process("c-holdout-probe", {key: counts[key] for key in ("C-test", "C-sealed")}, True)
    record = {
        "taskCHoldoutProbe": probe,
        "commitment": digest(commit_path()), "rows": sum(counts.values()), "mismatches": 0,
        "counts": counts, "freshNodeProcesses": subprocesses,
        "featureSha256": features,
        "scoreSha256": {name: digest(RUN / "parity" / "python" / name) for name in features},
        "pythonPeakMiB": peak_rss_mib(), "wallSeconds": perf_counter() - began,
    }
    store_json(summary, record)
    verify_parity()
    log("WP6", "DONE", f"parity_phase2.py, features/, parity/ | {record['rows']} rows × 4 model outputs × 3 fresh Node processes; "
        f"0 mismatches. No label fields decoded. Python {record['pythonPeakMiB']:.1f} MiB peak, "
        f"{record['wallSeconds']:.2f}s total. Per-process RSS/latency in parity/summary.json.")


if __name__ == "__main__":
    main()
