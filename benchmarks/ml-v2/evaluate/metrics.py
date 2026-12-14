"""Capacity, discrimination and paired uncertainty for the locked evaluation."""
from collections import defaultdict
from functools import lru_cache
import json
from pathlib import Path

import numpy as np


ROOT = Path(__file__).resolve().parents[3]
SEED = 20261130
DRAWS = 1000
BUDGETS = (5, 10, 20)
PREVALENCES = (1, 5, 12)
DEPLOYMENT = ("xgboost", "ebm", "tabm")
TASK_C_FAMILIES = (*DEPLOYMENT, "nb", "frozen")
TASK_P_FAMILIES = (*DEPLOYMENT, "nb")
BASELINES = ("total_reimbursed_usd", "claim_count")
TERCILES = ("small", "medium", "large")


@lru_cache(maxsize=1)
def routing():
    oracle = ROOT / "services/oracle-worker/frozen"
    bundle = json.loads((oracle / "bundle.json").read_text(encoding="utf-8"))
    config = json.loads((oracle / "triage-policy.json").read_text(encoding="utf-8"))
    names = bundle["pipeline"]["features"]
    return (
        tuple(names.index(key) for key in config["routing"]["hardBlockingFeatures"]),
        tuple(names.index(key) for key in config["routing"]["manualReviewFeatures"]),
    )


def flags(row):
    features = row["features"]
    hard, manual = routing()
    is_hard = any(features[index] == 1 for index in hard)
    return is_hard, not is_hard and any(features[index] == 1 for index in manual)


def labels_for(rows):
    labels = np.array([int(row["label"]) for row in rows], dtype=np.int64)
    if np.any((labels != 0) & (labels != 1)):
        raise ValueError("Expected binary labels")
    return labels


def discrimination(labels, scores, weights=None):
    """Group ties by score. Weights count integral bootstrap multiplicity."""
    labels = np.asarray(labels, dtype=np.int64)
    scores = np.asarray(scores, dtype=np.int64)
    if not len(labels):
        return {"auroc": None, "ap": None}
    order = np.argsort(-scores, kind="stable")
    ordered_labels = labels[order]
    sorted_scores = scores[order]
    starts = np.r_[0, np.flatnonzero(sorted_scores[1:] != sorted_scores[:-1]) + 1]
    if weights is None:
        weights = np.ones((1, len(labels)), dtype=np.int64)
        single = True
    else:
        single = False
    counts = weights[:, order]
    positives = np.add.reduceat(counts * ordered_labels, starts, axis=1)
    negatives = np.add.reduceat(counts * (1 - ordered_labels), starts, axis=1)
    tp, fp = np.cumsum(positives, axis=1), np.cumsum(negatives, axis=1)
    total_p, total_n = tp[:, -1], fp[:, -1]
    # Sum positive/negative pairs in different score groups and award half for ties.
    pair_credit = (positives * (total_n[:, None] - fp + 0.5 * negatives)).sum(axis=1)
    denom = tp + fp
    precision = np.divide(tp, denom, out=np.zeros_like(tp, dtype=float), where=denom != 0)
    ap_credit = (precision * positives).sum(axis=1)
    with np.errstate(divide="ignore", invalid="ignore"):
        auroc = pair_credit / (total_p * total_n)
        ap = ap_credit / total_p
    if single:
        if not total_p[0] or not total_n[0]:
            return {"auroc": None, "ap": None}
        return {"auroc": float(auroc[0]), "ap": float(ap[0])}
    if np.any(total_p == 0) or np.any(total_n == 0):
        raise ValueError("Bootstrap unexpectedly lost a class")
    return {"auroc": auroc, "ap": ap}


def intervals(draws):
    return [float(value) for value in np.percentile(draws, [2.5, 97.5], method="linear")]


def rates(labels, predictions):
    class_coverage = {}
    for target in (0, 1):
        mask = labels == target
        count = int(np.count_nonzero(mask))
        covered = sum(target in item["conformal"] for item, belongs in zip(predictions, mask, strict=True) if belongs)
        class_coverage[str(target)] = {"rows": count, "covered": covered, "rate": covered / count if count else None}
    sizes = {str(size): sum(len(item["conformal"]) == size for item in predictions) for size in range(3)}
    ood = sum(bool(item["ood"]) for item in predictions)
    return {"conformalCoverage": class_coverage, "setSizeCounts": sizes,
            "oodFlags": ood, "oodRate": ood / len(predictions) if predictions else None}


def review_order(rows, predictions, hard, manual):
    return np.array(sorted(
        (i for i in range(len(rows)) if not hard[i]),
        key=lambda i: (
            not manual[i], -int(predictions[i]["probability"]), -int(predictions[i]["margin"]), rows[i]["id"],
        ),
    ), dtype=np.int64)


def natural_capacity(labels, losses, manual, order, budget):
    count = len(order)
    at_capacity = count * budget // 100
    selected = order[:at_capacity]
    positives = int(labels[order].sum())
    captured = int(labels[selected].sum())
    negatives = count - positives
    false_positives = len(selected) - captured
    missed = positives - captured
    cost_quarters = 40 * missed + 4 * false_positives + len(selected)
    total_loss = int(losses[order].sum())
    caught_loss = int(losses[selected].sum())
    mandatory = int(manual[order].sum())
    mandatory_selected = int(manual[selected].sum())
    return {
        "eligible": count, "budgetPct": budget, "reviewed": len(selected), "mandatory": mandatory,
        "mandatoryReviewed": mandatory_selected, "mandatoryHeld": mandatory - mandatory_selected,
        "tn": negatives - false_positives, "tp": captured, "fp": false_positives, "fn": missed,
        "precision": captured / len(selected) if len(selected) else None,
        "recall": captured / positives if positives else None,
        "fpr": false_positives / negatives if negatives else None,
        "totalLossMinor": total_loss, "caughtLossMinor": caught_loss,
        "caughtLossFraction": caught_loss / total_loss if total_loss else None,
        "costQuarters": cost_quarters, "cost": cost_quarters / (4 * count) if count else None,
    }


def reweighted_grid(labels, losses, order):
    ordered_labels, ordered_loss = labels[order], losses[order]
    positive = int(ordered_labels.sum())
    negative = len(order) - positive
    if not positive or not negative:
        return []
    total_loss = int(ordered_loss.sum())
    positive_prefix = np.r_[0, np.cumsum(ordered_labels)]
    loss_prefix = np.r_[0, np.cumsum(ordered_loss)]
    grid = []
    for prevalence in PREVALENCES:
        # Scale cumulative mixture mass by 100 * positive * negative.
        mass = np.where(ordered_labels == 1, prevalence * negative, (100 - prevalence) * positive)
        cumulative = np.cumsum(mass)
        for budget in BUDGETS:
            target_mass = budget * positive * negative
            boundary = int(np.searchsorted(cumulative, target_mass, side="left"))
            before = int(cumulative[boundary] - mass[boundary])
            fraction = (target_mass - before) / int(mass[boundary])
            tp = float(positive_prefix[boundary]) + fraction * int(ordered_labels[boundary])
            fp = boundary - int(positive_prefix[boundary]) + fraction * (1 - int(ordered_labels[boundary]))
            recall, fpr = tp / positive, fp / negative
            spending = prevalence / 100 * recall + (1 - prevalence / 100) * fpr
            caught = float(loss_prefix[boundary]) + fraction * int(ordered_loss[boundary])
            grid.append({
                "prevalencePct": prevalence, "budgetPct": budget, "recall": recall,
                "fpr": fpr, "precision": (prevalence / 100 * recall) / spending,
                "cost": 10 * prevalence / 100 * (1 - recall) + (1 - prevalence / 100) * fpr + budget / 400,
                "boundaryFraction": fraction, "rowsReviewedEquivalent": boundary + fraction,
                "caughtLossMinor": caught, "totalLossMinor": total_loss,
                "caughtLossFraction": caught / total_loss if total_loss else None,
            })
    return grid


def strength_results(rows, labels, losses, order):
    selected = set(int(i) for i in order[:len(order) // 5])
    groups = defaultdict(lambda: [0, 0, 0, 0])
    for i in order:
        if labels[i] == 1:
            found = i in selected
            group = groups[(rows[i]["family"], int(rows[i]["strength"]))]
            group[0] += 1
            group[1] += int(found)
            group[2] += int(losses[i])
            group[3] += int(losses[i]) * int(found)
    breakpoints = {}
    cells = []
    for (family, strength), (n, captured, loss, caught) in sorted(groups.items()):
        breakpoints.setdefault(family, None)
        if 2 * captured >= n and breakpoints[family] is None:
            breakpoints[family] = strength
        cells.append({"family": family, "strength": strength, "positives": n, "captured": captured,
                      "recall": captured / n, "caughtLossMinor": caught, "totalLossMinor": loss,
                      "caughtLossFraction": caught / loss if loss else None})
    return {"budgetPct": 20, "observedFirstStrengthAt50PctRecall": breakpoints, "cells": cells}


def connected_groups(rows):
    parents = {row["hospitalId"]: row["hospitalId"] for row in rows}

    def root(hospital):
        while hospital != parents[hospital]:
            parents[hospital] = parents[parents[hospital]]
            hospital = parents[hospital]
        return hospital

    owner = {}
    for row in rows:
        hospital, patient = row["hospitalId"], row["patientToken"]
        a, b = sorted((root(hospital), root(owner.setdefault(patient, hospital))))
        parents[b] = a
    return [root(row["hospitalId"]) for row in rows]


def bootstrap_c(rows_by_split, orders, labels, kind):
    rng = np.random.default_rng(SEED)
    offset = 0
    groups = []
    cluster_counts = {}
    for split, rows in rows_by_split.items():
        values = [row["hospitalId"] for row in rows] if kind == "hospital" else connected_groups(rows)
        names, inverse = np.unique(values, return_inverse=True)
        groups.append((len(names), inverse, len(rows), offset))
        cluster_counts[split] = len(names)
        offset += len(rows)
    result = {family: np.empty(DRAWS) for family in orders}
    weights = np.empty(offset, dtype=np.int64)
    for draw in range(DRAWS):
        for count, inverse, length, start in groups:
            multiplicity = np.bincount(rng.integers(count, size=count), minlength=count)
            weights[start:start + length] = multiplicity[inverse]
        for family, order in orders.items():
            n = int(weights[order].sum())
            if n == 0:
                raise ValueError("Bootstrap sample has no eligible claims")
            budget = n // 5
            prefix = np.cumsum(weights[order])
            boundary = int(np.searchsorted(prefix, budget, side="right"))
            selected = order[:boundary]
            selected_positives = int(np.dot(labels[selected], weights[selected]))
            taken = int(prefix[boundary - 1]) if boundary else 0
            if budget > taken:
                selected_positives += int(labels[order[boundary]]) * (budget - taken)
            # Any partially selected repeated copies have the same ID and label.
            total_positives = int(np.dot(labels[order], weights[order]))
            result[family][draw] = (40 * (total_positives - selected_positives)
                                    + 4 * (budget - selected_positives) + budget) / (4 * n)
    return {"seed": SEED, "draws": DRAWS, "clusters": cluster_counts,
            "costDifferenceVsXgboost": {family: intervals(values - result["xgboost"])
                                       for family, values in result.items()}}


def task_c(rows_by_split, scores_by_family, stability):
    rows_by_split = {split: rows_by_split[split] for split in ("test", "sealed")}
    pooled = rows_by_split["test"] + rows_by_split["sealed"]
    if len({row["id"] for row in pooled}) != len(pooled):
        raise ValueError("Task C claim IDs must be unique")
    for family in TASK_C_FAMILIES:
        for split, rows in rows_by_split.items():
            if len(scores_by_family[family][split]) != len(rows):
                raise ValueError(f"Task C row/score count mismatch for {family}/{split}")
    cohorts = {}
    for split, rows in {**rows_by_split, "pooled": pooled}.items():
        labels = labels_for(rows)
        losses = np.array([int(row["lossMinor"]) for row in rows], dtype=np.int64)
        hard, manual = (np.asarray(part, dtype=bool) for part in zip(*(flags(row) for row in rows), strict=True))
        eligible = ~hard
        cohorts[split] = {"rows": len(rows), "positives": int(labels.sum()), "eligible": int(eligible.sum()),
                          "hardBlocked": int(hard.sum()), "hardBlockedPositives": int(labels[hard].sum()),
                          "models": {}}
        orders = {}
        for family in TASK_C_FAMILIES:
            data = scores_by_family[family]
            predictions = data["test"] + data["sealed"] if split == "pooled" else data[split]
            ordered = review_order(rows, predictions, hard, manual)
            orders[family] = ordered
            probability = np.array([int(value["probability"]) for value in predictions], dtype=np.int64)
            cohorts[split]["models"][family] = {
                "discrimination": discrimination(labels, probability),
                "eligibleDiscrimination": discrimination(labels[eligible], probability[eligible]),
                "uncertainty": rates(labels, predictions),
                "capacity": {str(budget): natural_capacity(labels, losses, manual, ordered, budget) for budget in BUDGETS},
                "d8": reweighted_grid(labels, losses, ordered),
                "d9": strength_results(rows, labels, losses, ordered),
            }
        if split == "pooled":
            pooled_orders = orders
    winner_costs = {family: cohorts["pooled"]["models"][family]["capacity"]["20"] for family in TASK_C_FAMILIES}
    winner = min(DEPLOYMENT, key=lambda family: winner_costs[family]["costQuarters"])
    labels = labels_for(pooled)
    return {"winner": winner, "winnerCosts": winner_costs, "cohorts": cohorts, "explanationStability": stability,
            "bootstrap": {kind: bootstrap_c(rows_by_split, pooled_orders, labels, kind)
                          for kind in ("hospital", "connectedHospitalGroups")}}


def provider_bootstrap(labels, rng):
    # Each provider is a cluster of one in Task P.
    result = np.zeros((DRAWS, len(labels)), dtype=np.int64)
    for target in (0, 1):
        positions = np.flatnonzero(labels == target)
        result[:, positions] = rng.multinomial(len(positions), np.full(len(positions), 1 / len(positions)), size=DRAWS)
    return result


def matched_bootstrap(rows, labels, rng):
    negative = [i for i, label in enumerate(labels) if label == 0]
    positive = [i for i, label in enumerate(labels) if label == 1]
    counts = [int(row["claim_count"]) for row in rows]
    sets = [np.array([i, *sorted(negative, key=lambda j: (abs(counts[i] - counts[j]), rows[j]["provider"]))[:5]])
            for i in positive]
    result = np.zeros((DRAWS, len(rows)), dtype=np.int64)
    original_weights = np.bincount(np.concatenate(sets), minlength=len(rows))[None, :]
    multiplicities = rng.multinomial(len(sets), np.full(len(sets), 1 / len(sets)), size=DRAWS)
    for i, group in enumerate(sets):
        result[:, group] += multiplicities[:, i, None]
    return original_weights, result


def provider_scope(rows, labels, scores, *, compare=False):
    positives = int(labels.sum())
    complete = 0 < positives < len(rows)
    point = {family: discrimination(labels, values) for family, values in scores.items()}
    result = {"providers": len(rows), "positives": positives, "metrics": point}
    if not compare or not complete:
        return result
    rng = np.random.default_rng(SEED)
    boot = provider_bootstrap(labels, rng)
    samples = {family: discrimination(labels, values, boot) for family, values in scores.items()}

    def paired(reference, draws):
        return {family: {base: {metric: {
            "difference": reference[family][metric] - reference[base][metric],
            "interval95": intervals(draws[family][metric] - draws[base][metric]),
        } for metric in ("auroc", "ap")} for base in BASELINES} for family in TASK_P_FAMILIES}

    result["pairedVsVolume"] = paired(point, samples)
    result["bootstrap"] = {"draws": DRAWS, "seed": SEED, "unit": "label-stratified provider"}
    if positives < 10:
        matched, matched_draws = matched_bootstrap(rows, labels, rng)
        matched_point = {family: {key: float(value[0]) for key, value in discrimination(labels, scores[family], matched).items()}
                         for family in scores}
        matched_samples = {family: discrimination(labels, values, matched_draws) for family, values in scores.items()}
        result["sizeMatched"] = {"positives": positives, "negativeMatches": int(matched.sum()) - positives,
                                 "distinctNegatives": int(np.count_nonzero(matched[0, labels == 0])),
                                 "metrics": matched_point, "pairedVsVolume": paired(matched_point, matched_samples)}
    return result


def task_p(rows, scores_by_family, low_overlap_threshold):
    labels = labels_for(rows)
    if len({row["provider"] for row in rows}) != len(rows):
        raise ValueError("Task P provider IDs must be unique")
    if any(len(scores_by_family[family]) != len(rows) for family in TASK_P_FAMILIES):
        raise ValueError("Task P row/score count mismatch")
    scores = {family: np.array([int(item["probability"]) for item in scores_by_family[family]], dtype=np.int64)
              for family in TASK_P_FAMILIES}
    scores.update({key: np.array([int(row[key]) for row in rows], dtype=np.int64) for key in BASELINES})
    for row in rows:
        count = int(row["claim_count"])
        expected = "small" if count <= 15 else "medium" if count <= 61 else "large"
        if expected != row["size_tercile"]:
            raise ValueError("Task P provider does not match frozen tercile cut points")
        if (float(row["train_beneficiary_overlap"]) <= low_overlap_threshold) != bool(int(row["low_overlap"])):
            raise ValueError("Task P row conflicts with frozen low-overlap cutoff")

    def subset(predicate, compare=False):
        selected = [i for i, row in enumerate(rows) if predicate(row)]
        return provider_scope([rows[i] for i in selected], labels[selected],
                              {family: values[selected] for family, values in scores.items()}, compare=compare)

    terciles = {size: subset(lambda row: row["size_tercile"] == size, compare=True) for size in TERCILES}
    def beats(scope, family):
        comparisons = scope.get("pairedVsVolume", {})
        return family in comparisons and all(
            metric["difference"] > 0 for baseline in comparisons[family].values() for metric in baseline.values()
        )

    verdict = {family: {size: beats(scope, family) for size, scope in terciles.items()} for family in TASK_P_FAMILIES}
    return {"overall": provider_scope(rows, labels, scores), "terciles": terciles,
            "lowOverlap": {**subset(lambda row: bool(int(row["low_overlap"]))),
                           "upperBound": float(low_overlap_threshold)},
            "zeroOverlap": subset(lambda row: float(row["train_beneficiary_overlap"]) == 0),
            "superiority": {family: {**summaries, "allTerciles": all(summaries.values())} for family, summaries in verdict.items()}}
