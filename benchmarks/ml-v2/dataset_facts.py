"""Recompute the archived Medicare facts and empirical realism reference."""
import csv
import hashlib
import json
import re
import statistics
import sys
import time
from collections import Counter, defaultdict
from datetime import date
from itertools import groupby
from math import ceil
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
ARCHIVE = ROOT / "datasets" / "hybrid-v1"
OUTPUT = ROOT / "data" / "research" / "ml-v2"
MANIFEST = ARCHIVE / "upstream-manifest.json"
FILES = {
    "providers": "Train-1542865627584.csv",
    "beneficiaries": "Train_Beneficiarydata-1542865627584.csv",
    "inpatient": "Train_Inpatientdata-1542865627584.csv",
    "outpatient": "Train_Outpatientdata-1542865627584.csv",
}
MISSING = {"NA", ""}
MONEY = "InscClaimAmtReimbursed"
PHYSICIANS = ("AttendingPhysician", "OperatingPhysician", "OtherPhysician")


def sha256(path):
    with path.open("rb") as source:
        return hashlib.file_digest(source, "sha256").hexdigest()


def raw_identities():
    declared = json.loads(MANIFEST.read_text(encoding="utf-8"))["sourceFiles"]
    actual = {name: sha256(ARCHIVE / "raw" / name) for name in FILES.values()}
    for name, digest in actual.items():
        if digest != declared[name]["sha256"]:
            raise ValueError(f"Archive hash differs from the manifest: {name}")
    return actual


def rows(table):
    with (ARCHIVE / "raw" / FILES[table]).open(encoding="utf-8-sig", newline="") as source:
        yield from csv.DictReader(source)


def columns(table):
    with (ARCHIVE / "raw" / FILES[table]).open(encoding="utf-8-sig", newline="") as source:
        return next(csv.reader(source))


def claims():
    for table in ("inpatient", "outpatient"):
        for row in rows(table):
            yield table, row


def stay_days(table, row):
    if table == "outpatient":
        return 0
    return (date.fromisoformat(row["DischargeDt"]) - date.fromisoformat(row["AdmissionDt"])).days


def ranking(scores, positive):
    order = sorted(scores, key=lambda provider: (-scores[provider], provider))
    positives = len(positive)
    negatives = len(scores) - positives
    seen_positive = seen_negative = concordance = ap = 0
    for _, tied in groupby(order, key=scores.__getitem__):
        group = list(tied)
        tp = sum(provider in positive for provider in group)
        fp = len(group) - tp
        concordance += tp * (negatives - seen_negative - fp / 2)
        seen_positive += tp
        seen_negative += fp
        ap += tp / positives * seen_positive / (seen_positive + seen_negative)
    capacity = ceil(len(order) / 5)
    boundary_score = scores[order[capacity - 1]]
    above = [provider for provider in order if scores[provider] > boundary_score]
    tied = [provider for provider in order if scores[provider] == boundary_score]
    expected_hits = sum(provider in positive for provider in above)
    expected_hits += (capacity - len(above)) * sum(provider in positive for provider in tied) / len(tied)
    return {
        "auc": concordance / (positives * negatives),
        "averagePrecision": ap,
        "recallAt20Percent": sum(provider in positive for provider in order[:capacity]) / positives,
        "expectedRecallAt20PercentRandomBoundary": expected_hits / positives,
        "boundaryTieSize": len(tied),
        "capacity": capacity,
    }


def json_output(path, payload):
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", encoding="utf-8", newline="\n") as target:
        json.dump(payload, target, indent=2, sort_keys=True, allow_nan=False)
        target.write("\n")


def peak_rss_mib():
    if sys.platform != "win32":
        import resource

        rss = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
        return rss / (1024**2 if sys.platform == "darwin" else 1024)

    import ctypes
    from ctypes import wintypes

    class Counters(ctypes.Structure):
        _fields_ = [("cb", wintypes.DWORD), ("PageFaultCount", wintypes.DWORD)] + [
            (field, ctypes.c_size_t) for field in (
                "PeakWorkingSetSize", "WorkingSetSize", "QuotaPeakPagedPoolUsage",
                "QuotaPagedPoolUsage", "QuotaPeakNonPagedPoolUsage", "QuotaNonPagedPoolUsage",
                "PagefileUsage", "PeakPagefileUsage",
            )
        ]

    kernel = ctypes.WinDLL("kernel32")
    kernel.GetCurrentProcess.restype = wintypes.HANDLE
    query = ctypes.WinDLL("psapi").GetProcessMemoryInfo
    query.argtypes = [wintypes.HANDLE, ctypes.POINTER(Counters), wintypes.DWORD]
    counters = Counters()
    counters.cb = ctypes.sizeof(counters)
    if not query(kernel.GetCurrentProcess(), ctypes.byref(counters), counters.cb):
        raise ctypes.WinError()
    return counters.PeakWorkingSetSize / 1024**2


def build():
    raw = raw_identities()
    upstream = json.loads(MANIFEST.read_text(encoding="utf-8"))
    headers = {key: columns(key) for key in FILES}
    labels = {row["Provider"]: row["PotentialFraud"] for row in rows("providers")}
    if set(labels.values()) != {"No", "Yes"}:
        raise ValueError("Unexpected provider label vocabulary")
    positive = {provider for provider, label in labels.items() if label == "Yes"}
    bene = {row["BeneID"] for row in rows("beneficiaries")}
    bene_first_provider = {}
    multi_provider = set()
    physicians = set()
    claim_ids = set()
    by_setting = Counter()
    claim_count = Counter()
    reimbursement = Counter()
    code_totals = Counter()
    code_icd9_format = Counter()
    first = "9999-12-31"
    last = ""
    histories = defaultdict(list)
    amounts = Counter()
    stays = Counter()
    code_columns = {
        table: [col for col in headers[table] if col.startswith(("ClmDiagnosisCode_", "ClmProcedureCode_"))]
        for table in ("inpatient", "outpatient")
    }
    patterns = {
        "diagnosis": re.compile(r"(?:\d{3,5}|V\d{2,4}|E\d{3,4})"),
        "procedure": re.compile(r"\d{2,4}"),
    }
    for table, row in claims():
        claim_id, provider, patient = (row[key] for key in ("ClaimID", "Provider", "BeneID"))
        if claim_id in claim_ids or provider not in labels or patient not in bene:
            raise ValueError(f"Invalid source relationship at {claim_id}")
        claim_ids.add(claim_id)
        by_setting[table] += 1
        claim_count[provider] += 1
        value = int(row[MONEY])
        reimbursement[provider] += value
        amounts[value] += 1
        stays[stay_days(table, row)] += 1
        start = row["ClaimStartDt"]
        first, last = min(first, start), max(last, start)
        histories[patient].append(date.fromisoformat(start).toordinal())
        if bene_first_provider.setdefault(patient, provider) != provider:
            multi_provider.add(patient)
        physicians.update(row[key] for key in PHYSICIANS if row[key] not in MISSING)
        for col in code_columns[table]:
            value = row[col]
            if value in MISSING:
                continue
            kind = "procedure" if col.startswith("ClmProcedureCode_") else "diagnosis"
            code_totals[kind] += 1
            code_icd9_format[kind] += bool(patterns[kind].fullmatch(value))

    prior_visits = Counter()
    for days in histories.values():
        days.sort()
        left = previous = 0
        for current, tied in groupby(days):
            while left < previous and days[left] < current - 90:
                left += 1
            count = sum(1 for _ in tied)
            prior_visits[previous - left] += count
            previous += count
    claim_scores = {provider: claim_count[provider] for provider in labels}
    amount_scores = {provider: reimbursement[provider] for provider in labels}
    return {
        "rawSha256": raw,
        "claimsBySetting": dict(by_setting),
        "claims": len(claim_ids),
        "providers": len(labels),
        "positiveProviders": len(positive),
        "beneficiaries": len(bene),
        "claimBeneficiaries": len(histories),
        "multiProviderBeneficiaries": len(multi_provider),
        "physicians": len(physicians),
        "claimStartDateRange": [first, last],
        "ranking": {
            "totalReimbursed": ranking(amount_scores, positive),
            "claimCount": ranking(claim_scores, positive),
        },
        "medianClaimsPerProvider": {
            "positive": statistics.median(claim_scores[p] for p in positive),
            "negative": statistics.median(claim_scores[p] for p in labels if p not in positive),
        },
        "rankingMethod": "Whole labelled set. AUC and AP group score ties. Capacity ties use ascending provider ID.",
        "license": upstream["source"]["license"],
        "historicalTrainTestBeneficiaryOverlap": upstream["beneficiaryOverlap"]["trainTest"],
        "literatureComparator": {
            "source": "Kaur, Chawla and Kumar, Secure and explainable fraud detection, Table 7, p. 17 (reported)",
            "models": 15,
            "aucRange": [0.928, 0.953],
            "apRange": [0.702, 0.746],
            "rangeExcludingAdaBoost": {"models": 14, "auc": [0.936, 0.953], "ap": [0.706, 0.746]},
        },
        "sourceSchema": {
            "headers": headers,
            "chronicConditionColumns": [col for col in headers["beneficiaries"] if col.startswith("ChronicCond_")],
            "icd9CompatibleFormatCount": dict(code_icd9_format),
            "nonemptyCodeCount": dict(code_totals),
            "icd9CodeFormat": {kind: pattern.pattern for kind, pattern in patterns.items()},
            "originInterpretation": "Names, code syntax and claim years are compatible with DE-SynPUF. Origin and weak-label generation are undocumented.",
        },
        "realismReference": {
            "amountUsd": dict(amounts),
            "stayDays": dict(stays),
            "priorVisits90Days": dict(prior_visits),
            "definition": "All source claims, regardless of weak provider label. Outpatient stay is zero. Earlier dates within 90 days across providers, excluding same-day visits.",
        },
    }


if __name__ == "__main__":
    start = time.perf_counter()
    path = OUTPUT / "dataset-facts.json"
    json_output(path, build())
    print(f"{path.name} {sha256(path)} | {time.perf_counter() - start:.2f}s | peak RSS {peak_rss_mib():.1f} MiB")
