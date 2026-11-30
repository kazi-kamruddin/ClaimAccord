"""Open held-out labels once after commitment and parity, then replay the receipts."""
import argparse
import csv
import json
import subprocess
from time import perf_counter

from dataset_facts import peak_rss_mib
from parity_phase2 import verify_parity
from study import (
    DEPLOYABLE, DOCS, FAMILIES, REGISTRATION, ROOT, RUN, WORKER, digest, json_read, log,
    manifest, split_path, store_json, timestamp,
)

# Import after study sets all numeric thread limits.
from evaluate import render_results, task_c, task_p
from policy import simulate

HOLDOUT = RUN / "holdout"
EXPOSURE = RUN / "exposure.json"
METRICS = RUN / "evaluation.json"
EVALUATION_REPLAY = RUN / "evaluation-replay.json"
RESULTS = RUN / "results.json"
C_SPLITS = ("test", "sealed")


def analysis_sources():
    here = ROOT / "benchmarks/ml-v2"
    paths = [here / "evaluate_phase2.py", *sorted((here / "evaluate").glob("*.py")),
             *sorted((here / "policy").glob("*.py"))]
    return {path.relative_to(ROOT).as_posix(): digest(path) for path in paths}


def exposure_identity(parity):
    return {"registrationSha256": REGISTRATION, "commitment": parity["commitment"],
            "analysisSourceSha256": analysis_sources()}


def check_exposure():
    parity = verify_parity()
    exposure = json_read(EXPOSURE)
    if any(exposure[name] != value for name, value in exposure_identity(parity).items()):
        raise RuntimeError("Post-exposure input or analysis change needs a registered amendment")
    snapshots = json_read(HOLDOUT / "manifest.json")
    located = {name: digest(HOLDOUT / name) for name in snapshots}
    if located != snapshots:
        raise RuntimeError("Held-out snapshot changed after its original access")


def expose(parity):
    identity = exposure_identity(parity)
    if EXPOSURE.exists():
        stored = json_read(EXPOSURE)
        if any(stored[name] != value for name, value in identity.items()):
            raise RuntimeError("The first held-out access used a different immutable run")
        if (HOLDOUT / "manifest.json").exists():
            check_exposure()
            return
    else:
        with EXPOSURE.open("x", encoding="utf-8", newline="\n") as sink:
            json.dump({"openedAt": timestamp(), **identity}, sink, sort_keys=True, indent=2)
        print("Held-out evaluation access recorded after the verified commitment and parity", flush=True)
    HOLDOUT.mkdir(exist_ok=True)
    snapshots = {}
    for task, splits in (("C", C_SPLITS), ("P", ("test",))):
        for split in splits:
            expected_name = split + (".jsonl" if task == "C" else ".csv")
            local = HOLDOUT / (task + "-" + expected_name)
            if not local.exists():
                frozen = split_path(task, split)
                temporary = local.with_suffix(".tmp")
                # Publish a complete byte-identical snapshot before decoding any outcomes.
                with frozen.open("rb") as source, temporary.open("wb") as dest:
                    for chunk in iter(lambda: source.read(1 << 20), b""):
                        dest.write(chunk)
                temporary.replace(local)
            expected = manifest(task)["files"][expected_name]
            if digest(local) != expected:
                raise ValueError(f"The held-out snapshot for {task} {split} differs from Phase 1")
            snapshots[local.name] = expected
    c = manifest("C")
    runner = WORKER / "src/ml-v2/frozen-reference.mjs"
    for split in C_SPLITS:
        name = f"C-{split}-frozen.jsonl"
        archived = HOLDOUT / name
        if not archived.exists():
            reference = RUN / name
            if not reference.exists():
                subprocess.run(["node", "--v8-pool-size=1", str(runner), str(RUN),
                                str(c["seed"]), str(c["casesPerHospital"]), split], check=True)
            reference.replace(archived)
        snapshots[archived.name] = digest(archived)
    store_json(HOLDOUT / "manifest.json", snapshots)


def read_jsonl(path):
    with path.open(encoding="utf-8") as source:
        return [json.loads(line) for line in source]


def evaluation_inputs():
    rows_c = {split: read_jsonl(HOLDOUT / f"C-{split}.jsonl") for split in C_SPLITS}
    c_scores = {family: {} for family in (*FAMILIES, "frozen")}
    for split in C_SPLITS:
        combined = read_jsonl(RUN / f"parity/python/C-{split}.jsonl")
        for family in FAMILIES:
            c_scores[family][split] = [row[family] for row in combined]
        c_scores["frozen"][split] = read_jsonl(HOLDOUT / f"C-{split}-frozen.jsonl")
        if any(len(splits[split]) != len(rows_c[split]) for splits in c_scores.values()):
            raise ValueError(f"Unaligned Task C held-out scores for {split}")
    with (HOLDOUT / "P-test.csv").open(encoding="utf-8", newline="") as source:
        rows_p = list(csv.DictReader(source))
    combined_p = read_jsonl(RUN / "parity/python/P-test.jsonl")
    if len(combined_p) != len(rows_p):
        raise ValueError("Unaligned Task P held-out scores")
    p_scores = {family: [row[family] for row in combined_p] for family in FAMILIES}
    return rows_c, c_scores, rows_p, p_scores


def calculate(include_policy):
    c, c_scores, p, p_scores = evaluation_inputs()
    stability = {name: json_read(RUN / "models" / f"{name}-ebm-selection.json")["stability"] for name in ("C", "P")}
    result = {
        "taskC": task_c(c, c_scores, stability),
        "taskP": task_p(p, p_scores, manifest("P")["testOverlap"]["lowOverlapUpperBound"]),
        "registrationSha256": REGISTRATION,
        "commitmentSha256": json_read(EXPOSURE)["commitment"],
        "notes": {
            "taskPFeatureCount": 46,
            "frozenReference": "Task C only, frozen risk/conformal and per-row exact feature readback",
        },
    }
    if include_policy:
        result["policy"] = calculate_policy(c, c_scores)
    return result


def calculate_policy(rows_c, scores_c):
    rows = [row for split in C_SPLITS for row in rows_c[split]]
    return {family: simulate(rows, [score for split in C_SPLITS for score in scores_c[family][split]])
            for family in DEPLOYABLE}


def bytes_match(path, value):
    from study import canonical

    if path.read_bytes() != (canonical(value) + "\n").encode():
        raise RuntimeError("Result bytes differ from the saved-artifact replay")


def main(arguments=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("step", choices=["evaluate", "evaluation-replay", "policy", "replay"])
    args = parser.parse_args(arguments)
    started = perf_counter()
    if args.step == "evaluate":
        if METRICS.exists():
            raise RuntimeError("The once-only evaluation already produced its result")
        parity = verify_parity()
        expose(parity)
        check_exposure()
        result = calculate(False)
        store_json(METRICS, result)
        log("WP7", "PARTIAL", f"evaluate/, holdout/, evaluation.json | 15,012 Task C and 1,106 Task P test rows evaluated once; "
            f"all frozen comparison files checked. Mechanically selected {result['taskC']['winner']}. "
            f"{peak_rss_mib():.1f} MiB peak; {perf_counter()-started:.2f}s. Replay follows WP8.")
        print(f"Winner: {result['taskC']['winner']}", flush=True)
    elif args.step == "evaluation-replay":
        check_exposure()
        bytes_match(METRICS, calculate(False))
        metric_sha = digest(METRICS)
        timing = {"sha256": metric_sha, "seconds": perf_counter()-started, "peakMiB": peak_rss_mib()}
        store_json(EVALUATION_REPLAY, timing)
        log("WP7", "DONE", f"evaluation.json and evaluation-replay.json | 15,012 Task C and 1,106 Task P test rows; frozen XGBoost reference and one replay with identical bytes; {timing['peakMiB']:.1f} MiB peak, {timing['seconds']:.2f}s replay.")
        print(f"Held-out evaluation replay: {metric_sha}", flush=True)
    elif args.step == "policy":
        if RESULTS.exists():
            raise RuntimeError("Use replay for an already saved simulation")
        check_exposure()
        if json_read(EVALUATION_REPLAY)["sha256"] != digest(METRICS):
            raise RuntimeError("WP7 replay receipt does not match the saved evaluation")
        result = json_read(METRICS)
        c, c_scores, _, _ = evaluation_inputs()
        result["policy"] = calculate_policy(c, c_scores)
        store_json(RESULTS, result)
        ordered = json_read(RESULTS)
        report = render_results(ordered["taskC"], ordered["taskP"], ordered["policy"])
        (DOCS / "RESULTS.md").write_text(report, encoding="utf-8", newline="\n")

        store_json(RUN / "policy-run.json", {"seconds": perf_counter()-started, "peakMiB": peak_rss_mib(),
                                             "sha256": digest(RESULTS)})
        print(f"Three policies for three candidates: {digest(RESULTS)}", flush=True)
    else:
        check_exposure()
        replay = calculate(True)
        bytes_match(METRICS, {key: value for key, value in replay.items() if key != "policy"})
        bytes_match(RESULTS, replay)
        from study import canonical

        ordered = json.loads(canonical(replay))
        rendered = render_results(ordered["taskC"], ordered["taskP"], ordered["policy"])
        if (DOCS / "RESULTS.md").read_bytes() != rendered.encode():
            raise RuntimeError("Rendered result document differs")
        log("WP8", "DONE", f"policy/, results.json, RESULTS.md | 9/9 policy/candidate runs; both evaluation and integrated JSON "
            f"and Markdown replays byte-identical. Simulation peak {json_read(RUN / 'policy-run.json')['peakMiB']:.1f} MiB; "
            f"{json_read(RUN / 'policy-run.json')['seconds']:.2f}s. Replay peak {peak_rss_mib():.1f} MiB; {perf_counter()-started:.2f}s.")
        print(f"Evaluation, integrated result and rendered tables match replay: {digest(RESULTS)}", flush=True)


if __name__ == "__main__":
    main()
