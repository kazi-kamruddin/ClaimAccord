"""Render the deterministic Phase 2 evaluation and policy tables."""
from .metrics import BASELINES, TASK_C_FAMILIES, TASK_P_FAMILIES, TERCILES


LABELS = {
    "xgboost": "XGBoost", "ebm": "EBM", "tabm": "TabM", "nb": "Bernoulli NB",
    "frozen": "Frozen XGBoost", "total_reimbursed_usd": "Reimbursement", "claim_count": "Claim count",
    "evidence-or-review": "Evidence-or-review", "all-uncertain-to-panel": "All-uncertain → panel",
    "request-all-evidence": "Request-all-evidence",
}


def table(headers, rows):
    def row(values):
        return "| " + " | ".join(str(value) for value in values) + " |"
    return "\n".join([row(headers), row(["---"] * len(headers)), *[row(values) for values in rows]])


def number(value):
    return "—" if value is None else f"{value:.4f}"


def pct(value):
    return "—" if value is None else f"{100 * value:.1f}%"


def interval(values):
    return "[" + ", ".join(number(value) for value in values) + "]"


def winner_table(results):
    intervals = results["bootstrap"]
    rows = [(LABELS[family], number(info["cost"]), info["reviewed"], info["fn"], info["fp"],
             pct(info["caughtLossFraction"]), interval(intervals["hospital"]["costDifferenceVsXgboost"][family]),
             interval(intervals["connectedHospitalGroups"]["costDifferenceVsXgboost"][family]))
            for family, info in ((name, results["winnerCosts"][name]) for name in TASK_C_FAMILIES)]
    return table(("Model", "Cost per eligible claim", "Reviewed", "Missed", "False escalation",
                  "Loss caught", "Δ cost vs XGBoost, hospital CI", "Δ cost vs XGBoost, connected CI"), rows)


def c_discrimination(cohort):
    rows = []
    for family in TASK_C_FAMILIES:
        model = cohort["models"][family]
        uncertainty = model["uncertainty"]
        rows.append((LABELS[family], number(model["discrimination"]["auroc"]), number(model["discrimination"]["ap"]),
                     *(pct(uncertainty["conformalCoverage"][str(i)]["rate"]) for i in (0, 1)),
                     *(uncertainty["setSizeCounts"][str(i)] for i in range(3)), pct(uncertainty["oodRate"])))
    return table(("Model", "AUROC", "AP", "Coverage (legit)", "Coverage (injected)", "Empty", "Singleton", "Both", "OOD"), rows)


def c_capacity(cohort):
    rows = [(LABELS[family], budget + "%", values["reviewed"], values["mandatoryReviewed"], values["mandatoryHeld"],
             values["tp"], values["fp"], values["fn"], pct(values["precision"]), pct(values["recall"]),
             pct(values["caughtLossFraction"]), number(values["cost"]))
            for family in TASK_C_FAMILIES for budget, values in cohort["models"][family]["capacity"].items()]
    return table(("Model", "Budget", "Reviewed", "Mandatory reviewed", "Mandatory held", "TP", "FP", "FN",
                  "Precision", "Recall", "Loss caught", "Cost/claim"), rows)


def c_d8(cohort):
    rows = [(LABELS[family], cell["prevalencePct"], cell["budgetPct"], pct(cell["caughtLossFraction"]),
             f'{cell["caughtLossMinor"]:.1f}', pct(cell["precision"]), pct(cell["recall"]),
             pct(cell["fpr"]), number(cell["cost"]))
            for family in TASK_C_FAMILIES for cell in cohort["models"][family]["d8"]]
    return table(("Model", "Prevalence %", "Budget %", "Loss caught", "Caught poisha", "Precision", "Recall", "FPR", "Expected cost"), rows)


def c_d9(cohort):
    groups = {}
    for family in TASK_C_FAMILIES:
        for cell in cohort["models"][family]["d9"]["cells"]:
            key = cell["family"], cell["strength"]
            row = groups.setdefault(key, [cell["positives"], {}])
            row[1][family] = f'{pct(cell["recall"])} / {pct(cell["caughtLossFraction"])}'
    rows = [(*key, count, *(rates[family] for family in TASK_C_FAMILIES)) for key, (count, rates) in sorted(groups.items())]
    names = sorted({name for name, _ in groups})
    breaks = [(name, *(cohort["models"][family]["d9"]["observedFirstStrengthAt50PctRecall"][name] or "—"
                       for family in TASK_C_FAMILIES)) for name in names]
    return "\n\n".join([
        "Each cell shows recall / fraction of injected loss caught at 20% review capacity.",
        table(("Family", "Strength", "Positives", *(LABELS[name] for name in TASK_C_FAMILIES)), rows),
        "The descriptive breakpoint is the first observed strength with recall of at least 50%. It does not imply a monotone response.",
        table(("Family", *(LABELS[name] for name in TASK_C_FAMILIES)), breaks),
    ])


def p_discrimination(scope):
    rows = [(LABELS[family], number(stats["auroc"]), number(stats["ap"]))
            for family, stats in scope["metrics"].items()]
    return table(("Model or ranking", "AUROC", "AP"), rows)


def p_paired(data):
    rows = [(LABELS[family], LABELS[base], number(values["auroc"]["difference"]), interval(values["auroc"]["interval95"]),
            number(values["ap"]["difference"]), interval(values["ap"]["interval95"]))
            for family, comparisons in data.items() for base, values in comparisons.items()]
    return table(("Model", "Baseline", "Δ AUROC", "95% CI", "Δ AP", "95% CI"), rows)


def task_p_tables(result):
    sections = ["## Task P provider prioritisation"]
    for label, key in (("Overall", "overall"), ("Bottom-quartile overlap", "lowOverlap"), ("Zero overlap", "zeroOverlap")):
        scope = result[key]
        description = f'{scope["providers"]} providers, including {scope["positives"]} weak positives.'
        if key == "lowOverlap":
            description += f' Frozen maximum overlap {pct(scope["upperBound"])}.'
        sections += [f"### {label}", description, p_discrimination(scope)]
    sections += [
        "### Within-tercile comparisons",
        "Cut points are 15 and 61 claims. Superiority requires larger point estimates for both AP and AUROC against both baselines in all terciles. Size matching is a complementary comparison for thin strata. Paired intervals resample providers within each label.",
        table(("Model", *TERCILES, "All terciles"), [
            (LABELS[family], *("yes" if result["superiority"][family][size] else "no" for size in (*TERCILES, "allTerciles")))
            for family in TASK_P_FAMILIES
        ]),
    ]
    for size in TERCILES:
        scope = result["terciles"][size]
        sections += [f"#### {size.title()}", f'{scope["providers"]} providers, including {scope["positives"]} weak positives.',
                     p_discrimination(scope)]
        if "pairedVsVolume" in scope:
            sections.append(p_paired(scope["pairedVsVolume"]))
        if "sizeMatched" in scope:
            matched = scope["sizeMatched"]
            sections += [
                f'Thin stratum. Size-matched comparison uses {matched["positives"]} positive provider(s) and '
                f'{matched["negativeMatches"]} negative matches, including {matched["distinctNegatives"]} distinct negatives.',
                p_discrimination(matched), p_paired(matched["pairedVsVolume"]),
            ]
    return sections


def policy_table(simulation, *, phantom=False):
    rows = []
    for name, payload in simulation["policies"].items():
        stats = payload["phantom"] if phantom else payload
        rows.append((LABELS[name], stats["wrongPayouts"], stats["wrongPayoutLossMinor"], stats["panelLoad"],
                     stats["heldClaims"], stats["delayedLegitimateClaims"], stats["legitimateDelayHours"],
                     stats["requestsEmitted"], stats["verifiedPayment"], stats["verifiedAbsence"], stats["failedRetrieval"],
                     number(stats["totalCost"])))
    return table(("Policy", "Wrong payouts", "Loss (poisha)", "Panel", "Held at horizon", "Legit delayed",
                  "Legit delay hours", "S-D requests", "Payment verified", "Absence verified", "Failed retrieval", "Total cost"), rows)


def render_results(task_c_result, task_p_result, policy_by_family=None):
    picked = task_c_result["winner"]
    output = [
        "# Phase 2 offline study results",
        "## Winner at 20% review capacity",
        f"**{LABELS[picked]}** has the lowest pooled Task C expected cost among the three deployment candidates.",
        winner_table(task_c_result),
        "Paired intervals use 1,000 draws within test and sealed. The connected-hospital sensitivity groups hospitals that share a synthetic patient token. NB and frozen XGBoost are reporting references.",
    ]
    for split in ("test", "sealed", "pooled"):
        cohort = task_c_result["cohorts"][split]
        output += [
            f"## Task C {split}",
            f'{cohort["rows"]} claims, including {cohort["positives"]} injected positives. '
            f'{cohort["hardBlocked"]} hard-blocked ({cohort["hardBlockedPositives"]} injected) and {cohort["eligible"]} eligible for capacity.',
            c_discrimination(cohort), "### Natural prevalence", c_capacity(cohort),
            "### D8 · Injected loss caught by review budget", c_d8(cohort),
            "### D9 · Strength sweep", c_d9(cohort),
        ]
    output.extend(task_p_tables(task_p_result))
    if task_c_result["explanationStability"]:
        output += ["## EBM explanation stability", stability_table(task_c_result["explanationStability"])]
    if policy_by_family:
        output += [
            "## Evidence-or-review simulation",
            "The simulation assumes ideal adjudication at panel admission. A verified payment arrives at 24 hours. Verified absence and failed retrieval close at 48 hours. Each UTC arrival date supplies slots for 20% of that day's eligible claims, rounded down. The queue admits the earliest ready cases first and applies the frozen ranking to ties. Pending cases at last arrival plus 48 hours are reported as held.",
        ]
        for family in (picked, *(name for name in TASK_C_FAMILIES[:3] if name != picked)):
            payload = policy_by_family[family]
            title = "Primary" if family == picked else "Sensitivity"
            output += [f'### {title} · {LABELS[family]}', policy_table(payload),
                       "#### Phantom family", policy_table(payload, phantom=True)]
    output += [
        "## What this does and does not show",
        "Task C measures detection of injected scenarios on synthetic claims. Caught loss is the share of constructed loss assigned to selected cases. The scores have no interpretation as real-world fraud probabilities.",
        "Task P uses weak provider labels from the Medicare-derived archive. Reimbursements and claim counts are strong volume baselines, and patient overlap remains possible across providers. Neither the provider labels nor these results establish fraud on real claims.",
        "Conformal coverage is empirical on each test cohort. Exchangeability can fail across hospitals and under the sealed scenario shift, so nominal coverage carries no guarantee there.",
    ]
    return "\n\n".join(output) + "\n"


def stability_table(stability):
    # Keep named fold pairs and the complete summary if supplied with the fit log.
    import json

    rows = []
    for task, details in stability.items():
        if isinstance(details, dict) and "pairs" in details:
            entries = details["pairs"]
        elif isinstance(details, list):
            entries = details
        else:
            entries = [details]
        for entry in entries:
            rows.append((task, '\x60' + json.dumps(entry, ensure_ascii=True, sort_keys=True).replace("|", r"\u007c") + '\x60'))
    return table(("Task", "Training-fold comparison"), rows)
