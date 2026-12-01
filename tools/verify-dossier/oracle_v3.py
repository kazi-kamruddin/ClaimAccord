"""Verify the public Oracle v3 dossier transcript and automatic approval proof."""

import json
import re
from collections import Counter
from datetime import date

from oracle_v2 import (
    E4_THRESHOLD, FACTS, HASH, ID, STATES, canonical, digest, instant, matching,
    object_pairs, require, verify_signatures,
)

FACT_KINDS = {
    "invoiceIssued": "HOSPITAL_HIS",
    "licenceActiveOnServiceDate": "REGULATOR",
    "serviceAccredited": "REGULATOR",
    "tariffBand": "REGULATOR",
    "receiptConsistent": "CLAIMANT_RECEIPT",
    "paymentOccurred": "PAYMENT",
}
ENVELOPE = {"recordId", "issuerId", "keyVersion", "originId", "derivedFrom", "effectiveAt",
            "bindingHash", "payloadHash", "predicateHash", "signature"}
DECISIONS = {"AUTO_APPROVE", "PANEL_REVIEW", "REQUEST_EVIDENCE", "INTEGRITY_FAIL"}
PREDICATE_MISMATCH = "V3_PREDICATE_MISMATCH"
PUBLIC_KINDS = {"licenceActiveOnServiceDate": "LICENCE", "serviceAccredited": "ACCREDITATION",
                "tariffBand": "TARIFF", "paymentOccurred": "PAYMENT"}
REGULATOR_FIELDS = {"kind", "hospitalId", "validFrom", "validUntil"}
PUBLIC_FIELDS = {
    "LICENCE": (REGULATOR_FIELDS | {"status"}, {"service"}),
    "ACCREDITATION": (REGULATOR_FIELDS | {"service", "status"}, set()),
    "TARIFF": (REGULATOR_FIELDS | {"service", "bandMinMinor", "bandMaxMinor"}, {"supersedes"}),
    "PAYMENT": ({"kind", "claimId", "claimVersion", "hospitalId", "invoiceId", "paidMinor",
                 "paymentDate", "status"}, set()),
}
PUBLIC_STATUS = re.compile(r"[A-Z][A-Z0-9_]{0,31}")
PUBLIC_DATE = re.compile(r"[0-9]{4}-[0-9]{2}-[0-9]{2}")


def predicate_version(request):
    version = request.get("predicateVersion", 0)
    require(type(version) is int and version in (0, 1), "Invalid Oracle v3 predicate version")
    return version


def public_date(value):
    require(matching(PUBLIC_DATE, value), "Invalid Oracle v3 predicate date")
    try:
        return date.fromisoformat(value)
    except ValueError as error:
        raise ValueError("Invalid Oracle v3 predicate date") from error


def verify_public_payload(body):
    require(type(body) is dict and type(body.get("kind")) is str and body["kind"] in PUBLIC_FIELDS,
            "Invalid Oracle v3 public predicate body")
    required, optional = PUBLIC_FIELDS[body["kind"]]
    require(required <= set(body) <= required | optional, "Invalid Oracle v3 public predicate fields")
    for field, value in body.items():
        if field in {"validFrom", "validUntil", "paymentDate"}:
            public_date(value)
        elif field == "status":
            require(matching(PUBLIC_STATUS, value), "Invalid Oracle v3 predicate status")
        elif field in {"bandMinMinor", "bandMaxMinor", "claimVersion", "paidMinor"}:
            minimum = 0 if field in {"bandMinMinor", "paidMinor"} else 1
            require(type(value) is int and minimum <= value < 2**53, "Invalid Oracle v3 predicate amount or version")
        else:
            require(matching(ID, value), "Invalid Oracle v3 predicate identifier")


def parse_vector(encoded, request):
    version = predicate_version(request)
    require(isinstance(encoded, str) and len(encoded.encode("utf-8")) <= 65536, "Invalid Oracle v3 vector length")
    vector = json.loads(encoded, object_pairs_hook=object_pairs)
    pins = ("claimId", "claimVersion", "manifestHash", "policyVersion", "evidenceRound", "thresholdUnits")
    require(type(vector) is dict and set(vector) == {*pins, "schema", "facts", "tariffBand", "receiptCheck",
                "riskScoreUnits", "conformalSet", "oodFlag", "bundles"} and
            vector["schema"] == "fact-vector-v3" and canonical(vector) == encoded and
            all(vector[name] == request.get(name) for name in pins), "Oracle v3 vector or pins differ")
    require(type(vector["riskScoreUnits"]) is int and 0 <= vector["riskScoreUnits"] <= 10**9 and
            type(vector["oodFlag"]) is int and vector["oodFlag"] in (0, 1) and
            type(vector["conformalSet"]) is int and 0 <= vector["conformalSet"] <= 3 and
            vector["tariffBand"] in ("BELOW", "IN", "ABOVE", "FAR_ABOVE") and
            vector["receiptCheck"] in ("MATCH", "MISMATCH", "ABSENT"), "Invalid Oracle v3 vector fields")
    facts = vector["facts"]
    require(type(facts) is dict and set(facts) == set(FACT_KINDS), "Oracle v3 fact set differs")
    for fact in facts.values():
        require(type(fact) is dict and set(fact) in ({"status", "evidence"}, {"status", "evidence", "integrity"}) and
                fact["status"] in STATES and isinstance(fact["evidence"], list) and
                len(fact["evidence"]) <= 1 and all(matching(ID, evidence) for evidence in fact["evidence"]),
                "Invalid Oracle v3 fact")
    require(type(vector["bundles"]) is list and len(vector["bundles"]) <= 16, "Invalid Oracle v3 bundle count")
    if version == 1:
        base = {"envelope", "feedVersion", "proof"}
        for bundle in vector["bundles"]:
            require(type(bundle) is dict and base <= set(bundle) <= base | {"payload"}, "Invalid Oracle v3 bundle")
            if "payload" in bundle:
                verify_public_payload(bundle["payload"])
    return vector


def verify_inclusion(envelope, proof, root):
    require(type(proof) is dict and set(proof) == {"index", "size", "siblings"}, "Malformed Oracle v3 Merkle proof")
    index, size, siblings = proof["index"], proof["size"], proof["siblings"]
    require(type(index) is int and type(size) is int and 0 <= index < size <= 1_000_000 and
            type(siblings) is list and len(siblings) == (size - 1).bit_length(), "Invalid Oracle v3 inclusion position")
    current = digest("oracle-v3:leaf", envelope)
    for sibling in siblings:
        require(matching(HASH, sibling) and (index % 2 or index + 1 != size or sibling == current),
                "Invalid Oracle v3 Merkle sibling")
        pair = [sibling, current] if index % 2 else [current, sibling]
        current = digest("oracle-v3:node", pair)
        size, index = (size + 1) // 2, index // 2
    require(current == root, "Oracle v3 inclusion differs from the anchored root")


def verify_auto_sources(dossier, request, vector):
    claim = dossier["claim"]
    keys = {(row["issuerId"], row["keyVersion"]): row for row in dossier.get("oracleSourceIssuers", [])}
    pins = {row["issuerId"]: row for row in request["manifest"]["pins"]}
    envelopes, signatures = {}, []
    legacy = predicate_version(request) == 0
    for bundle in vector["bundles"]:
        if legacy:
            require(type(bundle) is dict and set(bundle) == {"envelope", "feedVersion", "proof"}, "Invalid Oracle v3 bundle")
        envelope = bundle["envelope"]
        require(type(envelope) is dict and set(envelope) == ENVELOPE, "Invalid Oracle v3 envelope")
        record, issuer = envelope["recordId"], envelope["issuerId"]
        pin = pins.get(issuer, {})
        key = keys.get((issuer, envelope["keyVersion"]))
        previous = next(reversed(envelopes), None)
        lineage = envelope["derivedFrom"]
        require(matching(ID, record) and (previous is None or previous < record) and matching(ID, envelope["originId"]) and
                type(lineage) is list and len(lineage) <= 8 and all(matching(ID, parent) for parent in lineage) and
                lineage == sorted(set(lineage)) and record not in lineage and
                all(matching(HASH, envelope[field]) for field in ("bindingHash", "payloadHash", "predicateHash")) and
                key and pin.get("keyVersion") == envelope["keyVersion"] and pin.get("feedVersion") == bundle["feedVersion"] and
                instant(envelope["effectiveAt"]) <= instant(pin["effectiveAt"]), "Invalid Oracle v3 envelope pins")
        verify_inclusion(envelope, bundle["proof"], pin["root"])
        body = {field: value for field, value in envelope.items() if field != "signature"}
        signatures.append([key["ed25519PublicKey"], digest("oracle-v3:envelope", body), envelope["signature"]])
        envelopes[record] = envelope, key

    verify_signatures(signatures)
    memo = {}

    def origins(record, visiting):
        require(record in envelopes and record not in visiting, "Incomplete or circular Oracle v3 ancestry")
        if record not in memo:
            envelope, _ = envelopes[record]
            closure = {envelope["originId"]}
            for parent in envelope["derivedFrom"]:
                closure |= origins(parent, visiting | {record})
            memo[record] = closure
        return memo[record]

    proof_ids = {}
    for name, kind in FACT_KINDS.items():
        fact = vector["facts"][name]
        require(fact["status"] == "PASS" and len(fact["evidence"]) == 1, "Automatic approval is missing a verified fact")
        record = fact["evidence"][0]
        require(record in envelopes, "Oracle v3 fact is missing its evidence bundle")
        envelope, issuer = envelopes[record]
        require(issuer["kind"] == kind and name in issuer["authorizedFacts"], "Oracle v3 fact authority differs")
        if request["claimVersion"] == claim["version"]:
            service = instant(claim["incidentDate"] + "T00:00:00Z")
            require(instant(issuer["validFrom"]) <= service < instant(issuer["validUntil"]), "Oracle v3 service-date authority differs")
            if kind == "HOSPITAL_HIS":
                require(issuer["hospitalId"] == claim["hospitalId"], "Oracle v3 Hospital authority differs")
            binding = [name, claim["hospitalId"], "DIAGNOSTIC"] if kind == "REGULATOR" else [
                name, claim["id"], claim["version"], claim["hospitalId"], claim["hospitalInvoiceId"], claim["amountMinor"]]
            require(digest("oracle-v3:binding", binding) == envelope["bindingHash"], "Oracle v3 claim binding differs")
        if kind in {"REGULATOR", "PAYMENT"}:
            require(envelope["payloadHash"] == envelope["predicateHash"], "Oracle v3 predicate commitment differs")
        origins(record, set())
        proof_ids[name] = record

    def independent(left, right):
        return (envelopes[left][1]["controlDomain"] != envelopes[right][1]["controlDomain"] and
                memo[left].isdisjoint(memo[right]))

    invoice, receipt, payment = (proof_ids[name] for name in ("invoiceIssued", "receiptConsistent", "paymentOccurred"))
    require(invoice in envelopes[receipt][0]["derivedFrom"], "Oracle v3 receipt ancestry differs")
    for name in FACTS:
        source = proof_ids[name]
        require(independent(payment, source), "Oracle v3 payment source is not independent")
        if FACT_KINDS[name] == "REGULATOR":
            require(independent(source, invoice), "Oracle v3 regulator source is not independent")


def verify_public_predicates(dossier, request, vector, *, check_current_semantics):
    claim = dossier["claim"]
    check_revision = check_current_semantics and request["claimVersion"] == claim["version"]
    bundles = {}
    for bundle in vector["bundles"]:
        envelope = bundle["envelope"]
        require(type(envelope) is dict and matching(ID, envelope.get("recordId")) and envelope["recordId"] not in bundles,
                "Invalid Oracle v3 predicate envelope")
        if "payload" in bundle:
            commitment = digest("oracle-v3:payload", bundle["payload"])
            require(commitment == envelope.get("payloadHash") == envelope.get("predicateHash"),
                    "Oracle v3 public predicate hash differs")
        bundles[envelope["recordId"]] = bundle

    for name, kind in PUBLIC_KINDS.items():
        fact = vector["facts"][name]
        if not fact["evidence"]:
            require(fact["status"] != "PASS" and not fact.get("integrity"), "Missing Oracle v3 public predicate reference")
            continue
        bundle = bundles.get(fact["evidence"][0], {})
        body = bundle.get("payload")
        require(body is not None and body["kind"] == kind, "Missing or wrong Oracle v3 public predicate")
        if check_revision:
            verify_current_predicate(body, fact["status"], vector["tariffBand"], dossier, request)


def verify_current_predicate(body, status, band, dossier, request):
    claim, kind = dossier["claim"], body["kind"]
    service_date = public_date(claim.get("incidentDate"))
    require(body["hospitalId"] == claim.get("hospitalId"), "Oracle v3 predicate Hospital binding differs")
    if kind == "PAYMENT":
        require((body["claimId"], body["claimVersion"], body["invoiceId"]) ==
                (claim["id"], claim["version"], claim.get("hospitalInvoiceId")),
                "Oracle v3 payment predicate claim binding differs")
        paid = (body["status"] == "OCCURRED" and body["paidMinor"] == claim.get("amountMinor") and
                service_date <= public_date(body["paymentDate"]) <= instant(request["requestedAt"]).date())
        require(status in ({"PASS", "INSUFFICIENT"} if paid else {"CONTRADICTED"}), "Oracle v3 payment predicate differs")
        return

    require(public_date(body["validFrom"]) <= service_date < public_date(body["validUntil"]),
            "Oracle v3 regulator predicate service date differs")
    if kind == "LICENCE":
        require(status in ({"PASS", "INSUFFICIENT"} if body["status"] == "ACTIVE" else {"CONTRADICTED"}),
                "Oracle v3 licence predicate differs")
        return

    revision = dossier.get("revisionProof")
    require(type(revision) is dict and revision.get("id") == claim.get("episodeId") and
            revision.get("revision") == claim.get("episodeRevision") and revision.get("serviceDate") == claim["incidentDate"] and
            revision.get("service") == body["service"], "Oracle v3 predicate does not match the private revision proof")
    if kind == "ACCREDITATION":
        require(status in ({"PASS", "INSUFFICIENT"} if body["status"] == "ACCREDITED" else {"CONTRADICTED"}),
                "Oracle v3 accreditation predicate differs")
        return

    bill, minimum, maximum = revision.get("billMinor"), body["bandMinMinor"], body["bandMaxMinor"]
    require(type(bill) is int and bill > 0 and minimum <= maximum and status in {"PASS", "INSUFFICIENT"},
            "Invalid Oracle v3 tariff predicate amounts or status")
    if bill < minimum:
        computed = "BELOW"
    elif bill <= maximum:
        computed = "IN"
    else:
        computed = "ABOVE" if bill * 100 <= maximum * 115 else "FAR_ABOVE"
    require(band == computed, "Oracle v3 tariff predicate band differs")


def verify_result(dossier, request, result, reveal, commitment):
    require(result.get("protocolVersion") == "v2" and result.get("modelVersion") == request.get("modelVersion") and
            matching(HASH, result.get("workerDiagnosticsHash")), "Invalid Oracle v3 result metadata")
    vector = parse_vector(result.get("factVectorJSON"), request)
    verdict = result.get("decision")
    fact_hash = digest("oracle-v3:vector", vector)
    code = result.get("verificationCode")
    mismatch = code == PREDICATE_MISMATCH
    require(verdict in DECISIONS and result.get("resultHash") == fact_hash and
            (predicate_version(request) == 1 if mismatch else code == f"V3:{verdict}:{fact_hash}") and
            result.get("verified") is (verdict == "AUTO_APPROVE" and not mismatch), "Oracle v3 result digest or decision differs")
    if predicate_version(request) == 1 and not mismatch:
        winning_approval = verdict == request.get("decision") == "AUTO_APPROVE" and request.get("status") == "CONSENSUS" and (
            request.get("factVectorHash") == fact_hash)
        verify_public_predicates(dossier, request, vector, check_current_semantics=winning_approval)
    if verdict == "AUTO_APPROVE" and not mismatch:
        require(vector["riskScoreUnits"] < E4_THRESHOLD and vector["oodFlag"] == 0 and vector["conformalSet"] != 2 and
                vector["tariffBand"] in {"BELOW", "IN"} and vector["receiptCheck"] == "MATCH", "Oracle v3 risk bar failed")
        verify_auto_sources(dossier, request, vector)
    if verdict == "REQUEST_EVIDENCE" and not mismatch:
        require(request["evidenceRound"] == 1, "Oracle v3 evidence requested again after round one")
    require(reveal and reveal.get("requestId") == request["id"] and reveal.get("oracleId") == result["oracleId"] and
            matching(HASH, reveal.get("salt")), "Missing or invalid Oracle v3 reveal")
    expected = digest("oracle-v3:commit", [dossier["channel"], request["id"], request["claimVersion"],
                      result["oracleId"], fact_hash, verdict, reveal["salt"]])
    require(commitment.get("commitmentHash") == expected, "Oracle v3 subject commitment differs")


def verify_finalization(request, observed, submitted):
    require(matching(ID, request.get("rosterVersion")) and request.get("requiredConfirmations") == 2 and
            len({row["commitmentHash"] for row in submitted.values()}) == len(submitted),
            "Invalid Oracle v3 roster or duplicate commitment")
    code = request.get("finalizationCode", "")
    version = predicate_version(request)
    if code == PREDICATE_MISMATCH:
        vector = parse_vector(request.get("factVectorJSON"), request)
        result_hash = digest("oracle-v3:vector", vector)
        require(version == 1 and request.get("decision") == "PANEL_REVIEW" and request.get("status") == "FAILED" and
                request.get("verifiedResult") is False and request.get("resultHash") == request.get("factVectorHash") == result_hash,
                "Oracle v3 predicate mismatch finalization differs from its vector")
        exact = [row for row in observed.values() if row.get("decision") in DECISIONS and
                 row.get("factVectorJSON") == request["factVectorJSON"] and row.get("resultHash") == result_hash]
        agreeing = Counter(row["decision"] for row in exact)
        require(any(agreeing[row["decision"]] >= 2 and row.get("verificationCode") == code and row.get("verified") is False
                    for row in exact), "Oracle v3 finalization needs an exact two-subject quorum")
        return
    if not code.startswith("V3:"):
        require(request.get("status") != "CONSENSUS" and not request.get("decision") and
                code in {"", "CONFLICT", "TIMEOUT", "MODEL_HELD"}, "Invalid Oracle v3 finalization")
        return
    vector = parse_vector(request.get("factVectorJSON"), request)
    verdict = request.get("decision")
    result_hash = digest("oracle-v3:vector", vector)
    consensus = verdict in {"AUTO_APPROVE", "REQUEST_EVIDENCE"}
    require(verdict in DECISIONS and code == f"V3:{verdict}:{result_hash}" and
            request.get("resultHash") == request.get("factVectorHash") == result_hash and
            request.get("status") == ("CONSENSUS" if consensus else "FAILED"),
            "Oracle v3 finalization differs from its vector")
    exact = [row for row in observed.values() if row["factVectorJSON"] == request["factVectorJSON"] and row["decision"] == verdict]
    require(len(exact) >= 2 and (version == 0 or any(row.get("verificationCode") == code for row in exact)),
            "Oracle v3 finalization needs an exact two-subject quorum")
