"""Offline evidence-or-review policies over the frozen synthetic sources."""
from collections import Counter, defaultdict
from datetime import date
from functools import lru_cache
from heapq import heappop, heappush
import json
from pathlib import Path

from evaluate.metrics import flags


POLICIES = ("evidence-or-review", "all-uncertain-to-panel", "request-all-evidence")
ROOT = Path(__file__).resolve().parents[3]
# One tick is 1/240 cost units. A 0.10 daily delay costs one tick per hour.
COST_UNIT = 240


@lru_cache(maxsize=1)
def triage():
    return json.loads((ROOT / "services/oracle-worker/frozen/triage-policy.json").read_text(encoding="utf-8"))


def ancestry(record, records, visited=frozenset()):
    key = record.get("recordId")
    origin = record.get("originId")
    if not key or not origin or key in visited:
        return None
    result = {origin}
    for parent in record.get("derivedFrom", []):
        if parent not in records or (origins := ancestry(records[parent], records, visited | {key})) is None:
            return None
        result.update(origins)
    return result


def invoice_and_regulator(row, records):
    """Faithful fixture checks for the current S-A, S-B, S-C authorities."""
    source = row["sources"]
    invoice_list = source["S-A"]
    if len(invoice_list) != 1:
        return "unavailable", None
    invoice, = invoice_list
    body = invoice["payload"]
    service_date = body.get("serviceDate", "")
    expected = {
        "kind": "INVOICE", "claimId": row["id"], "claimVersion": 1, "hospitalId": row["hospitalId"],
        "service": row["service"], "invoiceDate": row["invoiceDate"], "billMinor": row["amountMinor"],
    }
    if any(body.get(key) != value for key, value in expected.items()) or not service_date:
        return "unavailable", None
    invoice_origins = ancestry(invoice, records)
    dependent = False
    unresolved = False
    for kind in ("LICENCE", "ACCREDITATION", "TARIFF"):
        selected = [
            record for record in source["S-B"]
            if record["payload"].get("kind") == kind and record["payload"].get("hospitalId") == row["hospitalId"]
            and (kind == "LICENCE" or record["payload"].get("service") == row["service"])
            and record["payload"].get("validFrom", "") <= service_date < record["payload"].get("validUntil", "")
        ]
        selected.sort(key=lambda record: record["payload"]["validFrom"], reverse=True)
        if not selected or (len(selected) > 1 and selected[0]["payload"]["validFrom"] == selected[1]["payload"]["validFrom"]):
            unresolved = True
            continue
        record = selected[0]
        status = record["payload"].get("status")
        if (kind == "LICENCE" and status != "ACTIVE") or (kind == "ACCREDITATION" and status != "ACCREDITED"):
            return "hard", invoice
        origins = ancestry(record, records)
        dependent |= not invoice_origins or not origins or bool(invoice_origins & origins)
        if kind == "TARIFF":
            low = record["payload"].get("bandMinMinor")
            high = record["payload"].get("bandMaxMinor")
            unresolved |= (type(low) is not int or type(high) is not int or
                           not 0 <= low <= high or row["amountMinor"] > high)
    receipts = source["S-C"]
    if len(receipts) != 1:
        unresolved = True
    else:
        receipt, = receipts
        expected_receipt = {
            "kind": "RECEIPT", "claimId": row["id"], "claimVersion": 1, "hospitalId": row["hospitalId"],
            "serviceDate": service_date, "billMinor": row["amountMinor"], "invoiceRecordId": invoice["recordId"],
        }
        unresolved |= (
            invoice["recordId"] not in receipt.get("derivedFrom", [])
            or any(receipt["payload"].get(key) != value for key, value in expected_receipt.items())
        )
    # An S-C receipt derived from S-A can establish consistency, never independence.
    return ("dependent" if dependent else "unavailable" if unresolved else "pass"), invoice


def payment_status(row, records, invoice):
    payments = row["sources"]["S-D"]
    if not payments and row["evidenceAvailability"].get("S-D") is False:
        # The frozen synthetic fixture explicitly defines the payment as absent.
        return "verifiedAbsence"
    if len(payments) != 1 or invoice is None:
        return "failedRetrieval"
    payment, = payments
    expected = {
        "kind": "PAYMENT", "claimId": row["id"], "claimVersion": 1, "hospitalId": row["hospitalId"],
        "status": "OCCURRED", "paidMinor": row["amountMinor"],
    }
    if (any(payment["payload"].get(key) != value for key, value in expected.items()) or
            payment["payload"].get("paymentDate", "") < invoice["payload"]["serviceDate"]):
        return "failedRetrieval"
    left, right = ancestry(invoice, records), ancestry(payment, records)
    return "verifiedPayment" if left and right and left.isdisjoint(right) else "failedRetrieval"


def record_plan(row, prediction):
    records = {}
    for source in row["sources"].values():
        for record in source:
            key = record["recordId"]
            if key in records:
                raise ValueError(f"Ambiguous source lineage for {row['id']}")
            records[key] = record
    hard, mandatory = flags(row)
    evidence, invoice = invoice_and_regulator(row, records)
    if hard or evidence == "hard":
        return "hard", False, None
    conformal = frozenset(prediction["conformal"])
    uncertain = len(conformal) != 1
    needs_panel = evidence != "pass" or mandatory or conformal != {0} or prediction["ood"]
    return "panel" if needs_panel else "auto", evidence == "dependent" or uncertain, payment_status(row, records, invoice)


def outcome_summary(outcomes, request_statuses, costs):
    n = len(outcomes)
    wrong, loss, panel, false_escalations, held = 0, 0, 0, 0, 0
    delayed, delay_hours, ever_held, prevented = 0, 0, 0, 0
    for outcome, label, loss_minor, arrived, ready, finished in outcomes:
        if outcome == "auto" and label:
            wrong += 1
            loss += loss_minor
        if outcome == "panel":
            panel += 1
            false_escalations += int(not label)
            prevented += label
        held += int(outcome == "held")
        ever_held += int(outcome == "held" or (outcome == "panel" and finished > ready))
        if not label and finished > arrived:
            delayed += 1
            delay_hours += finished - arrived
    request_count = sum(request_statuses.values())
    ticks = (int(costs["missedFraudCost"] * COST_UNIT) * wrong
             + int(costs["falseEscalationCost"] * COST_UNIT) * false_escalations
             + int(costs["manualReviewCost"] * COST_UNIT) * panel
             + 24 * request_count + delay_hours)
    return {
        "claims": n, "wrongPayouts": wrong, "wrongPayoutLossMinor": loss, "panelLoad": panel,
        "falseEscalations": false_escalations, "fraudCaughtByPanel": prevented,
        "heldClaims": held, "everCapacityDeferred": ever_held,
        "hardBlocked": sum(item[0] == "hard" for item in outcomes),
        "delayedLegitimateClaims": delayed, "legitimateDelayHours": delay_hours,
        "requestsEmitted": request_count, "verifiedPayment": request_statuses["verifiedPayment"],
        "verifiedAbsence": request_statuses["verifiedAbsence"],
        "failedRetrieval": request_statuses["failedRetrieval"],
        "totalCost": ticks / COST_UNIT, "costPerClaim": ticks / (COST_UNIT * n) if n else None,
    }


def simulate_one(policy, entries, daily_slots, start, horizon, costs):
    incoming = defaultdict(list)
    pending = []
    states = {}
    request_statuses = Counter()
    phantom_request_statuses = Counter()
    for row, prediction, arrival, (base, triggered, payment) in entries:
        identifier = row["id"]
        request = base != "hard" and (
            policy == "request-all-evidence" or (policy == "evidence-or-review" and triggered)
        )
        finish = arrival
        if request:
            request_statuses[payment] += 1
            if row["family"] == "phantom":
                phantom_request_statuses[payment] += 1
            finish += 24 if payment == "verifiedPayment" else 48
            if payment != "verifiedPayment":
                base = "panel"
            # A matching payment supplies its own fact; the fixed conformal set,
            # regulator authority, remaining integrity and OOD checks still apply.
        if base == "panel":
            incoming[finish].append((finish, -int(prediction["probability"]), -int(prediction["margin"]), identifier))
        states[identifier] = [base, int(row["label"]), int(row["lossMinor"]), arrival, finish, finish]
    for hour in range(start, horizon + 1, 24):
        for item in incoming[hour]:
            heappush(pending, item)
        for _ in range(min(daily_slots[hour], len(pending))):
            _, _, _, identifier = heappop(pending)
            states[identifier][-1] = hour
    for _, _, _, identifier in pending:
        states[identifier][0] = "held"
        states[identifier][-1] = horizon
    all_outcomes = list(states.values())
    phantom = [states[row["id"]] for row, _, _, _ in entries if row["family"] == "phantom"]
    return {**outcome_summary(all_outcomes, request_statuses, costs),
            "phantom": outcome_summary(phantom, phantom_request_statuses, costs)}


def simulate(rows, predictions):
    """Compare policies on aligned WP7 Task C claims and integer predictions."""
    if not rows or len(rows) != len(predictions) or len({row["id"] for row in rows}) != len(rows):
        raise ValueError("Expected nonempty aligned Task C rows with unique claim IDs")
    entries = []
    counts = Counter()
    for row, prediction in zip(rows, predictions, strict=True):
        arrival = date.fromisoformat(row["invoiceDate"]).toordinal() * 24
        plan = record_plan(row, prediction)
        if plan[0] != "hard":
            counts[arrival] += 1
        entries.append((row, prediction, arrival, plan))
    policy = triage()
    if policy["capacity"]["nominalReviewRate"] != 0.2:
        raise ValueError("Frozen daily review rate changed")
    daily_slots = Counter({day: count // 5 for day, count in counts.items()})
    start = min(entry[2] for entry in entries)
    horizon = max(entry[2] for entry in entries) + 48
    return {"policies": {name: simulate_one(name, entries, daily_slots, start, horizon, policy["costs"]) for name in POLICIES},
            "assumptions": {
                "reviewCapacityPct": 20, "reviewWindow": "UTC invoice date", "availablePaymentDelayHours": 24,
                "deadlineHours": 48, "maximumRequestsPerClaim": 1, "panel": "ideal adjudication at admission",
                "overflow": "FIFO by review-ready UTC date, then frozen risk/margin/ID; report unresolved at last arrival +48 h",
                "delayCostPerDay": 0.10, "requestCost": 0.10,
                "payment": "synthetic presence/verified absence only; no feed signature is manufactured",
            }}
