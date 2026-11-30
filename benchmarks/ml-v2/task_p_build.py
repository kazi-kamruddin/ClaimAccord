"""Build the provider-level, weak-label Medicare benchmark offline."""
import csv
import hashlib
import math
import tempfile
import time
from collections import Counter, defaultdict
from datetime import date
from fractions import Fraction
from pathlib import Path

from dataset_facts import (
    MISSING, MONEY, OUTPUT, PHYSICIANS, claims, columns, json_output,
    peak_rss_mib, raw_identities, rows, sha256, stay_days,
)

SALT = "ml-v2-task-p-v1"
SPLITS = ("train", "calibration", "conformal", "test")
TERCILES = ("small", "medium", "large")
CODES = ("diagnosis", "procedure")
MAX_CODES = 24


def partition(provider):
    digest = hashlib.sha256(f"{SALT}:{provider}".encode()).digest()
    bucket = int.from_bytes(digest[:8], "big") * 100 // 2**64
    if bucket < 60:
        return "train"
    if bucket < 70:
        return "calibration"
    if bucket < 80:
        return "conformal"
    return "test"


def nearest_rank(values, numerator, denominator):
    return sorted(values)[math.ceil(len(values) * numerator / denominator) - 1]


def age_at(birth, visit):
    return visit.year - birth.year - ((visit.month, visit.day) < (birth.month, birth.day))


def discover(partitions):
    """Estimate code vocabulary and graph references solely from training rows."""
    frequencies = {kind: Counter() for kind in CODES}
    beneficiaries = defaultdict(set)
    attending = defaultdict(set)
    code_columns = {
        setting: {
            kind: [col for col in columns(setting) if col.startswith(prefix)]
            for kind, prefix in (("diagnosis", "ClmDiagnosisCode_"), ("procedure", "ClmProcedureCode_"))
        }
        for setting in ("inpatient", "outpatient")
    }
    for setting, row in claims():
        provider = row["Provider"]
        if partitions[provider] != "train":
            continue
        beneficiaries[row["BeneID"]].add(provider)
        if row[PHYSICIANS[0]] not in MISSING:
            attending[row[PHYSICIANS[0]]].add(provider)
        for kind, fields in code_columns[setting].items():
            frequencies[kind].update({row[field] for field in fields} - MISSING)
    vocabulary = {}
    for kind, counter in frequencies.items():
        ranked = sorted(counter, key=lambda code: (-counter[code], code))
        coverage = 0
        target = math.ceil(sum(counter.values()) / 5)
        vocabulary[kind] = []
        for code in ranked[:MAX_CODES]:
            vocabulary[kind].append(code)
            coverage += counter[code]
            if coverage >= target:
                break
    return vocabulary, code_columns, beneficiaries, attending


class Provider:
    def __init__(self):
        self.patients = {}
        self.counts = Counter()
        self.los = []

    def accumulate(self, setting, row, vocab_sets, code_columns, attending):
        counts = self.counts
        counts["claims"] += 1
        counts["reimbursed"] += int(row[MONEY])
        if row["DeductibleAmtPaid"] not in MISSING:
            counts["deductible"] += int(row["DeductibleAmtPaid"])
            counts["deductibleObserved"] += 1
        if setting == "inpatient":
            self.los.append(stay_days(setting, row))
        patients = self.patients
        patient, day = row["BeneID"], row["ClaimStartDt"]
        count, first = patients.get(patient, (0, day))
        patients[patient] = count + 1, min(first, day)
        counts["distinctPhysicianSlots"] += len({row[field] for field in PHYSICIANS} - MISSING)
        references = attending.get(row[PHYSICIANS[0]], ())
        counts["sharedAttending"] += bool(references and (len(references) > 1 or row["Provider"] not in references))
        for kind, fields in code_columns[setting].items():
            observed = {row[field] for field in fields} - MISSING
            for code in observed & vocab_sets[kind]:
                counts[(kind, code)] += 1
            counts[(kind, "rare")] += bool(observed - vocab_sets[kind])

    def features(self, provider, demographics, chronic, vocabulary, beneficiaries):
        counts = self.counts
        n_claims, n_patients = counts["claims"], len(self.patients)
        n_inpatient = len(self.los)
        mean = sum(self.los) / max(1, n_inpatient)
        shared = set()
        conditions = [0] * len(chronic)
        age = 0
        for patient, (_, first_visit) in self.patients.items():
            dob, flags = demographics[patient]
            age += age_at(dob, date.fromisoformat(first_visit))
            shared.update(beneficiaries.get(patient, ()))
            for i, flag in enumerate(flags):
                conditions[i] += flag
        shared.discard(provider)
        result = {
            "inpatient_share": n_inpatient / n_claims,
            "inpatient_los_mean": mean,
            "inpatient_los_sd": math.sqrt(sum((value - mean) ** 2 for value in self.los) / max(1, n_inpatient)),
            "inpatient_los_max": max(self.los, default=0),
            "mean_deductible_paid": counts["deductible"] / max(1, counts["deductibleObserved"]),
            "mean_reimbursed_per_claim": counts["reimbursed"] / n_claims,
            "claims_per_beneficiary": n_claims / n_patients,
            "repeat_beneficiary_share": sum(count > 1 for count, _ in self.patients.values()) / n_patients,
            "distinct_physicians_per_claim": counts["distinctPhysicianSlots"] / n_claims,
            "mean_age_at_first_provider_claim": age / n_patients,
        }
        result.update({col + "_prevalence": count / n_patients for col, count in zip(chronic, conditions, strict=True)})
        for kind, codes in vocabulary.items():
            result.update({f"{kind}_{code}_claim_share": counts[(kind, code)] / n_claims for code in [*codes, "rare"]})
        result.update({
            "other_train_providers_sharing_beneficiaries": len(shared),
            "share_claims_with_attending_at_other_train_provider": counts["sharedAttending"] / n_claims,
            "log_claim_count": math.log1p(n_claims),
            "log_total_reimbursed": math.log1p(counts["reimbursed"]),
        })
        return result


def build():
    raw_files = raw_identities()
    builder_sha = sha256(Path(__file__))
    support_sha = sha256(Path(__file__).with_name("dataset_facts.py"))
    identity = {
        "schema": "blockinsure-task-p-v1",
        "splitSalt": SALT,
        "rawSha256": raw_files,
        "builderSha256": builder_sha,
        "supportSha256": support_sha,
    }
    digest = hashlib.sha256(repr(identity).encode()).hexdigest()[:12]
    output = OUTPUT / f"task-p-{digest}"
    labels = {row["Provider"]: {"Yes": 1, "No": 0}[row["PotentialFraud"]] for row in rows("providers")}
    partitions = {provider: partition(provider) for provider in labels}
    if set(partitions.values()) != set(SPLITS):
        raise ValueError("Missing provider partition")
    vocabulary, code_columns, training_beneficiaries, training_attending = discover(partitions)
    vocab_sets = {kind: set(values) for kind, values in vocabulary.items()}
    chronic = [col for col in columns("beneficiaries") if col.startswith("ChronicCond_")]
    demographics = {}
    for row in rows("beneficiaries"):
        demographics[row["BeneID"]] = (
            date.fromisoformat(row["DOB"]),
            tuple({"1": True, "2": False}[row[col]] for col in chronic),
        )
    providers = {provider: Provider() for provider in labels}
    for setting, row in claims():
        providers[row["Provider"]].accumulate(setting, row, vocab_sets, code_columns, training_attending)
    training_sizes = [value.counts["claims"] for p, value in providers.items() if partitions[p] == "train"]
    cut1, cut2 = (nearest_rank(training_sizes, q, 3) for q in (1, 2))
    test_overlap = {}
    for p, value in providers.items():
        if partitions[p] == "test":
            test_overlap[p] = Fraction(sum(b in training_beneficiaries for b in value.patients), len(value.patients))
    quartile = nearest_rank(list(test_overlap.values()), 1, 4)
    low_overlap = {p for p, overlap in test_overlap.items() if overlap <= quartile}
    zero_overlap = {p for p, overlap in test_overlap.items() if overlap == 0}
    split_counts = {split: {"providers": 0, "positives": 0, "terciles": {
        t: {"providers": 0, "positives": 0} for t in TERCILES}} for split in SPLITS}
    first_provider = next(iter(providers))
    feature_names = list(providers[first_provider].features(first_provider, demographics, chronic, vocabulary, training_beneficiaries))
    files = {}
    OUTPUT.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix=".task-p-", dir=OUTPUT) as stage_path:
        stage = Path(stage_path)
        for split in SPLITS:
            name = split + ".csv"
            with (stage / name).open("w", newline="", encoding="utf-8") as dest:
                writer = csv.DictWriter(dest, lineterminator="\n", fieldnames=[
                    "provider", "label", "size_tercile", "train_beneficiary_overlap", "low_overlap",
                    "claim_count", "total_reimbursed_usd", *feature_names,
                ])
                writer.writeheader()
                for provider in sorted(p for p in labels if partitions[p] == split):
                    summary = providers[provider]
                    n = summary.counts["claims"]
                    tercile = "small" if n <= cut1 else "medium" if n <= cut2 else "large"
                    for counts in (split_counts[split], split_counts[split]["terciles"][tercile]):
                        counts["providers"] += 1
                        counts["positives"] += labels[provider]
                    writer.writerow({
                        "provider": provider, "label": labels[provider], "size_tercile": tercile,
                        "train_beneficiary_overlap": float(test_overlap[provider]) if split == "test" else "",
                        "low_overlap": int(provider in low_overlap) if split == "test" else "",
                        "claim_count": n, "total_reimbursed_usd": summary.counts["reimbursed"],
                        **summary.features(provider, demographics, chronic, vocabulary, training_beneficiaries),
                    })
            files[name] = sha256(stage / name)

        manifest = {
            **identity,
            "splitMethod": "floor(100 * unsigned big-endian first 64 SHA-256 bits of salt:provider / 2^64), buckets 0–59/60–69/70–79/80–99",
            "splits": split_counts,
            "features": feature_names,
            "volumeFeatures": ["log_claim_count", "log_total_reimbursed"],
            "volumeBaselines": ["claim_count", "total_reimbursed_usd"],
            "vocabulary": vocabulary,
            "codeEncoding": "Per-claim occurrence of distinct nonempty code values. Minimum training top K to cover 20% of occurrences, capped at 24 per kind; count order then lexical ties. Rare feature is share of claims containing any non-vocabulary code.",
            "graphReference": "Training claims only. Exclude the target provider itself. Held-out graph summaries query the frozen training reference without contributing to it.",
            "deductible": "Mean over nonmissing claim amounts, zero if unavailable.",
            "beneficiaries": "Age at first claim with the provider; chronic-condition prevalence across unique provider beneficiaries, code 1 positive.",
            "los": "Population standard deviation and mean over inpatient stays; all length summaries zero if there are none.",
            "terciles": {"trainClaimCountUpperBounds": [cut1, cut2], "ties": "lower tercile", "thinDefinition": "fewer than 10 positives"},
            "testOverlap": {
                "definition": "Share of a provider's distinct beneficiaries seen at any training provider.",
                "minimum": float(min(test_overlap.values())),
                "median": float(nearest_rank(list(test_overlap.values()), 1, 2)),
                "maximum": float(max(test_overlap.values())),
                "lowOverlapUpperBound": float(quartile),
                "lowOverlapRule": "Nearest-rank bottom quartile, include all ties.",
                "lowOverlapProviders": len(low_overlap),
                "lowOverlapPositives": sum(labels[p] for p in low_overlap),
                "zeroOverlapProviders": len(zero_overlap),
                "zeroOverlapPositives": sum(labels[p] for p in zero_overlap),
            },
            "files": files,
        }
        json_output(stage / "manifest.json", manifest)
        manifest_digest = sha256(stage / "manifest.json")
        if output.exists():
            for name, expected in {**files, "manifest.json": manifest_digest}.items():
                if sha256(output / name) != expected:
                    raise ValueError(f"Existing output mismatches regeneration: {name}")
        else:
            stage.rename(output)
    return output, manifest_digest


if __name__ == "__main__":
    start = time.perf_counter()
    path, digest = build()
    print(f"{path.name} {digest} | {time.perf_counter() - start:.2f}s | peak RSS {peak_rss_mib():.1f} MiB")
