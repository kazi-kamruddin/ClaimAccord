"""Replay the locked Phase 2 study and the Phase 3 exploratory policy."""
import argparse
from collections import Counter
from datetime import date
import hashlib
from pathlib import Path
import sys
from time import perf_counter

from study import DATA, DATASETS, DOCS, REGISTRATION, ROOT, RUN, WORKER, canonical, digest, json_read, split_path, store_json

from dataset_facts import peak_rss_mib
from evaluate.metrics import flags
from evaluate.render import LABELS, render_results, table
from evaluate_phase2 import HOLDOUT, analysis_sources, calculate, read_jsonl
from policy import invoice_and_regulator, payment_status, simulate_one, triage


RESULT_SHA256 = "2349da9a3c68d4ddd0212a56acb395bf5bb1b61833c0df8882e6790568b6eb7c"
COMMITMENT_SHA256 = "068509646e8aa5d29d117f9186c75f99e7600d2b507a97b86dabf9f5169323c8"
EBM_SHA256 = "a4fe03bf8a32af3a65f8cc1bbebff5dba69b359d15467b39f624c422f08bea85"
EBM_EVALUATOR = "51695fae7d7f026a3c096f35217c1037a041d368b126fd8181b060bc13f68e83"
POLICY_SHA256 = "0cb01b4fd4d8a7acf352795a3ac35a3a462a862c42e5c1747ed6c7c78a8e542b"
OUTPUT = DATA / "phase3-20261130-policy-v3" / "policy-v3.json"
SECTION = "## Exploratory (post-exposure): deployed policy v3"
AMENDMENT = (
    "\n- **30 November 2026, Phase 3, POST-EXPOSURE EXPLORATORY.** Evaluate policy v3 "
    "after the confirmatory Task C outcomes were opened. Set the EBM threshold using "
    "the Task C calibration split and the frozen 20% ranking boundary. Record the "
    "realised rate under the inclusive threshold. The rule checks required evidence, "
    "model risk, OOD and the fraud singleton before requiring independent payment. "
    "The simulation keeps the Phase 2 UTC windows, evidence delays, review and delay "
    "costs, and ideal panel. This addition changes no confirmatory metric, comparator, "
    "or winner. Preceding registration SHA-256: {previous}. "
    "Replay with phase3_policy_replay.py.\n"
).format(previous=REGISTRATION).encode("utf-8")


def verify_hash(path, expected):
    actual = digest(path)
    if actual != expected:
        raise ValueError(f"Identity mismatch for {path}: {actual}")


def verify_phase2():
    if Path(sys.prefix).resolve() != (ROOT / ".venv-ml").resolve() or sys.version_info[:2] != (3, 11):
        raise RuntimeError("Run with the Fabric .venv-ml Python 3.11")
    original_results = RUN / "results.json"
    verify_hash(original_results, RESULT_SHA256)
    commitment_path = RUN / "artifact-manifest.json"
    verify_hash(commitment_path, COMMITMENT_SHA256)
    verify_hash(WORKER / "frozen/triage-policy.json", POLICY_SHA256)
    release_dir = WORKER / "models/ml-v2/a4fe03bf8a32"
    verify_hash(release_dir / "artifact.json", EBM_SHA256)
    release = json_read(release_dir / "manifest.json")
    if release["artifactSha256"] != EBM_SHA256 or release["evaluatorIdentityHash"] != EBM_EVALUATOR:
        raise ValueError("EBM release identity differs from Phase 2")

    commitment = json_read(commitment_path)
    if commitment["registrationSha256"] != REGISTRATION:
        raise ValueError("Unexpected confirmatory registration")
    for task, (directory, expected) in DATASETS.items():
        if commitment["datasets"][task] != expected:
            raise ValueError(f"Commitment has a different Task {task} manifest")
        verify_hash(DATA / directory / "manifest.json", expected)
    for field, base in (("artifacts", RUN), ("evaluatorSources", ROOT), ("referenceSources", ROOT)):
        for name, expected in commitment[field].items():
            verify_hash(base / name, expected)

    exposure = json_read(RUN / "exposure.json")
    if exposure["commitment"] != COMMITMENT_SHA256 or exposure["registrationSha256"] != REGISTRATION:
        raise ValueError("Unexpected exposure identity")
    if exposure["analysisSourceSha256"] != analysis_sources():
        raise ValueError("Changed confirmatory analysis code")
    for name, expected in json_read(HOLDOUT / "manifest.json").items():
        verify_hash(HOLDOUT / name, expected)
    parity = json_read(RUN / "parity/summary.json")
    if parity["commitment"] != COMMITMENT_SHA256 or parity["mismatches"] != 0 or len(parity["freshNodeProcesses"]) != 3:
        raise ValueError("Independent Node parity receipt is unavailable")
    for name, expected in parity["scoreSha256"].items():
        verify_hash(RUN / "parity/python" / name, expected)
        for run in parity["freshNodeProcesses"]:
            verify_hash(RUN / "parity" / run / name, expected)

    prereg = (DOCS / "PREREGISTRATION.md").read_bytes()
    checksum = (DOCS / "PREREGISTRATION.sha256").read_text(encoding="utf-8").split()[0]
    if hashlib.sha256(prereg).hexdigest() != checksum:
        raise ValueError("Current pre-registration differs from its checksum")
    original = prereg.removesuffix(AMENDMENT)
    if hashlib.sha256(original).hexdigest() != REGISTRATION:
        raise ValueError("The original pre-registration prefix differs from Phase 2")
    return original, original_results


def release_threshold(calibration, predictions):
    eligible = [(-int(pred["probability"]), -int(pred["margin"]), claim["id"])
                for claim, pred in zip(calibration, predictions, strict=True) if not flags(claim)[0]]
    eligible.sort()
    target = len(eligible) // 5
    if target == 0:
        raise ValueError("No observations at the required calibration rank")
    threshold = -eligible[target - 1][0]
    strictly_above = sum(-item[0] > threshold for item in eligible)
    equal = sum(-item[0] == threshold for item in eligible)
    return {
        "sourceSplit": "C-calibration", "thresholdUnits": threshold, "targetPct": 20,
        "eligible": len(eligible), "targetRank": target, "strictlyAbove": strictly_above,
        "equal": equal, "inclusiveReviewed": strictly_above + equal,
        "inclusiveRate": (strictly_above + equal) / len(eligible),
    }


def v3_plan(claim, prediction, threshold):
    records = {record["recordId"]: record for feed in claim["sources"].values() for record in feed}
    if len(records) != sum(map(len, claim["sources"].values())):
        raise ValueError(f"Ambiguous evidence lineage for {claim['id']}")
    hard, _ = flags(claim)
    evidence, invoice = invoice_and_regulator(claim, records)
    if hard or evidence == "hard":
        return "hard", False, None
    score_gate = int(prediction["probability"]) >= threshold
    if evidence != "pass" or score_gate or prediction["ood"] or set(prediction["conformal"]) == {1}:
        return "panel", False, None
    # Evidence enters the replay only at its prescribed 24-hour arrival.
    # Unavailable or unverifiable evidence closes to the panel at hour 48.
    return "auto", True, payment_status(claim, records, invoice)


def calculate_v3():
    cal = read_jsonl(split_path("C", "calibration"))
    cal_scores = [row["ebm"] for row in read_jsonl(RUN / "parity/python/C-calibration.jsonl")]
    threshold = release_threshold(cal, cal_scores)
    entries, arrivals = [], Counter()
    for split in ("test", "sealed"):
        rows = read_jsonl(HOLDOUT / f"C-{split}.jsonl")
        scores = read_jsonl(RUN / f"parity/python/C-{split}.jsonl")
        for claim, all_predictions in zip(rows, scores, strict=True):
            prediction = all_predictions["ebm"]
            arrival = date.fromisoformat(claim["invoiceDate"]).toordinal() * 24
            plan = v3_plan(claim, prediction, threshold["thresholdUnits"])
            if plan[0] != "hard":
                arrivals[arrival] += 1
            entries.append((claim, prediction, arrival, plan))
    if len({claim["id"] for claim, *_ in entries}) != len(entries):
        raise ValueError("Repeated Task C claim in the held-out cohort")
    capacity = Counter({day: count // 5 for day, count in arrivals.items()})
    first = min(entry[2] for entry in entries)
    last = max(entry[2] for entry in entries) + 48
    # Use the Phase 2 queue and costs with a trigger for claims eligible for automatic approval.
    result = simulate_one("evidence-or-review", entries, capacity, first, last, triage()["costs"])
    return {
        "phase2ResultsSha256": RESULT_SHA256, "ebmArtifactSha256": EBM_SHA256, "threshold": threshold,
        "planning": {"reviewBudgetPct": 20, "paymentArrivalHours": 24, "deadlineHours": 48, "roundLimit": 1},
        "outcomes": result,
    }


def results_section(value, base):
    boundary = value["threshold"]
    comparisons = base["policy"]["ebm"]["policies"]
    names = ("evidence-or-review", "all-uncertain-to-panel", "request-all-evidence")
    inputs = [(LABELS[name], comparisons[name]) for name in names]
    inputs.append(("Verify-before-pay (exploratory)", value["outcomes"]))
    metrics = (
        "wrongPayouts", "wrongPayoutLossMinor", "panelLoad", "heldClaims",
        "delayedLegitimateClaims", "requestsEmitted", "verifiedAbsence", "totalCost",
    )
    headings = ("Policy", "Wrong payouts", "Loss (poisha)", "Panel", "Held",
                "Legitimate delayed", "S-D requests", "Verified absence", "Cost")

    def summary(phantom=False):
        rows = []
        for name, result in inputs:
            if phantom:
                result = result["phantom"]
            stats = [f"{result[key]:,.2f}" if key == "totalCost" else f"{result[key]:,d}" for key in metrics]
            rows.append((name, *stats))
        return table(headings, rows)

    return (
        f"\n{SECTION}\n\n"
        "This comparison uses the already exposed Task C test and sealed cohorts and the frozen EBM predictions. "
        "The three Phase 2 comparator rows reproduce the confirmatory policy results.\n\n"
        f"The calibration-only boundary is {boundary['thresholdUnits']:,d} score units, at rank "
        f"{boundary['targetRank']:,d} of {boundary['eligible']:,d} eligible claims. "
        f"{boundary['strictlyAbove']:,d} scored strictly above and {boundary['equal']:,d} tied at the boundary. "
        f"The inclusive deployed gate sends {boundary['inclusiveReviewed']:,d} "
        f"({100 * boundary['inclusiveRate']:.2f}%) of the eligible calibration claims to review based on the score. "
        "The preregistered score, raw margin and ASCII claim ID order selects the boundary rank. "
        "The live score comparison includes every claim at that score.\n\n"
        "Verified S-A, S-B and S-C fact checks come first. The score threshold, OOD and the fraud "
        "singleton route to the panel. The two-label set alone allows the payment check. Otherwise eligible "
        "claims request S-D once, with payment available after 24 hours. Absence or a failed check closes "
        "to the panel after 48 hours. The simulation retains UTC 20% windows, the ideal panel, and the Phase 2 "
        "request, delay and disposition costs. Synthetic fixtures stand in for verified evidence. The simulation "
        "does not exercise on-chain signature, anchor or private-payload verification.\n\n"
        f"{summary()}\n\n"
        "### Phantom-family outcomes (200 claims)\n\n"
        f"{summary(phantom=True)}\n\n"
        "Run the combined confirmatory and exploratory replay from the repository root:\n\n"
        "\x60\x60\x60powershell\n"
        ".venv-ml/Scripts/python.exe -B benchmarks/ml-v2/phase3_policy_replay.py\n"
        "\x60\x60\x60\n"
    ).encode("utf-8")


def publish(path, original, complete, write):
    actual = path.read_bytes()
    if actual == complete:
        return
    if not write or actual != original:
        raise ValueError(f"Replay bytes differ in {path}")
    path.write_bytes(complete)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--write", action="store_true", help="Write the exploratory output and append the documents")
    args = parser.parse_args()
    start = perf_counter()
    original, result_path = verify_phase2()
    base = json_read(result_path)
    # Replay saved inputs and predictions without fitting or selecting again.
    replay = calculate(True)
    if (canonical(replay) + "\n").encode("utf-8") != result_path.read_bytes():
        raise RuntimeError("Phase 2 confirmatory result replay differs")
    before = render_results(base["taskC"], base["taskP"], base["policy"]).encode("utf-8")

    result = calculate_v3()
    encoded = (canonical(result) + "\n").encode("utf-8")
    if args.write and not OUTPUT.exists():
        store_json(OUTPUT, result)
    if not OUTPUT.exists() or OUTPUT.read_bytes() != encoded:
        raise RuntimeError("Phase 3 exploratory result replay differs")
    prereg = DOCS / "PREREGISTRATION.md"
    amended = original + AMENDMENT
    publish(DOCS / "RESULTS.md", before, before + results_section(result, base), args.write)
    publish(prereg, original, amended, args.write)
    checksum = DOCS / "PREREGISTRATION.sha256"
    old_checksum = f"{REGISTRATION}  PREREGISTRATION.md\n".encode("utf-8")
    new_checksum = f"{hashlib.sha256(amended).hexdigest()}  PREREGISTRATION.md\n".encode("utf-8")
    publish(checksum, old_checksum, new_checksum, args.write)

    print(f"Confirmatory JSON, exploratory JSON, results document and registration replay matched in {perf_counter() - start:.2f}s")
    print(f"Result SHA-256 {digest(OUTPUT)} | pre-registration SHA-256 {digest(prereg)}")
    print(f"Threshold {result['threshold']['thresholdUnits']} | peak RSS {peak_rss_mib():.1f} MiB")


if __name__ == "__main__":
    main()
