import json
import unittest
from pathlib import Path

from oracle_v2 import E4_IDENTITY, E4_THRESHOLD, V3_POLICY, canonical, digest, verify_manifest
from oracle_v3 import verify_finalization, verify_result
from verify_dossier import R2_SECTIONS, READBACK_SECTIONS, canonical_digest, verify


class OracleV3DossierTest(unittest.TestCase):
    def transcript(self, predicate_version=None):
        fixture_path = Path(__file__).resolve().parents[2] / "chaincode/insurance-contract/src/testdata/oracle-v3-portable.json"
        fixture = json.loads(fixture_path.read_text(encoding="utf-8"))
        binding = fixture["binding"]
        claim = {"id": binding["claimId"], "version": binding["claimVersion"], "hospitalId": binding["hospitalId"],
                 "incidentDate": binding["serviceDate"], "hospitalInvoiceId": binding["invoiceId"], "amountMinor": binding["amountMinor"],
                 "episodeId": "episode-v3-test", "episodeRevision": 1}
        anchors = list(fixture["anchors"].values())
        pins = [{key: value for key, value in row.items() if key not in {"signature", "coverageHash"}} for row in anchors]
        manifest = {"schema": "oracle-v3-source-manifest-v1", "requestedAt": fixture["requestedAt"], "pins": pins}
        request = {"id": "test-v3-request", "claimId": claim["id"], "claimVersion": claim["version"],
                   "policyVersion": V3_POLICY, "evidenceRound": 2, "thresholdUnits": E4_THRESHOLD,
                   "modelVersion": "fabric-ebm-synthetic-e4", "modelHash": E4_IDENTITY,
                   "manifest": manifest, "manifestHash": digest("oracle-v3:manifest", manifest),
                   "requestedAt": manifest["requestedAt"], "commitDeadline": "2029-02-05T08:01:15Z",
                   "rosterVersion": "test-roster", "requiredConfirmations": 2, "status": "CONSENSUS"}
        vector = {"schema": "fact-vector-v3", "facts": fixture["facts"], "bundles": fixture["bundles"],
                  "tariffBand": "IN", "receiptCheck": "MATCH", "riskScoreUnits": 1000, "conformalSet": 3, "oodFlag": 0,
                  **{key: request[key] for key in ("claimId", "claimVersion", "policyVersion", "evidenceRound", "thresholdUnits", "manifestHash")}}
        dossier = {"claim": claim, "channel": "insurance-dev-lite-190", "oracleV3SourceFeeds": anchors,
                   "oracleSourceIssuers": list(fixture["issuers"].values())}
        if predicate_version == 1:
            request["predicateVersion"] = 1
            public = {row["envelope"]["recordId"]: row["payload"]
                      for source in ("S-B", "S-D") for row in fixture["feeds"][source]["records"]}
            for bundle in vector["bundles"]:
                body = public.get(bundle["envelope"]["recordId"])
                if body:
                    bundle["payload"] = body
            dossier["revisionProof"] = {"id": claim["episodeId"], "revision": claim["episodeRevision"],
                                        "serviceDate": claim["incidentDate"], "service": "DIAGNOSTIC", "billMinor": 15000}
        return dossier, request, vector

    def finalize(self, dossier, request, vector, *, verdict="AUTO_APPROVE", mismatch=False):
        vector_hash = digest("oracle-v3:vector", vector)
        encoded = canonical(vector)
        code = "V3_PREDICATE_MISMATCH" if mismatch else f"V3:{verdict}:{vector_hash}"
        request.update(decision="PANEL_REVIEW" if mismatch else verdict, factVectorJSON=encoded,
                       factVectorHash=vector_hash, resultHash=vector_hash, finalizationCode=code,
                       status="FAILED" if mismatch else "CONSENSUS", verifiedResult=not mismatch and verdict == "AUTO_APPROVE")
        observed, submitted, reveals = {}, {}, {}
        for i, subject in enumerate(("oracle1", "oracle2"), start=1):
            salt = str(i) * 64
            reveal = {"requestId": request["id"], "oracleId": subject, "salt": salt}
            commitment = {"commitmentHash": digest("oracle-v3:commit", [
                dossier["channel"], request["id"], request["claimVersion"], subject, vector_hash, verdict, salt])}
            result = {"oracleId": subject, "protocolVersion": "v2", "modelVersion": request["modelVersion"],
                      "workerDiagnosticsHash": "a" * 64, "resultHash": vector_hash,
                      "verificationCode": code, "verified": request["verifiedResult"],
                      "decision": verdict, "factVectorJSON": encoded}
            observed[subject], submitted[subject], reveals[subject] = result, commitment, reveal
        return observed, submitted, reveals

    def test_public_v3_payout_transcript(self):
        dossier, request, vector = self.transcript()
        claim = dossier["claim"]
        verify_manifest(dossier, request)
        observed, submitted, reveals = self.finalize(dossier, request, vector)
        for subject in observed:
            verify_result(dossier, request, observed[subject], reveals[subject], submitted[subject])
        verify_finalization(request, observed, submitted)
        with self.assertRaisesRegex(ValueError, "exact two-subject quorum"):
            verify_finalization(request, {"oracle1": observed["oracle1"]}, submitted)
        with self.assertRaisesRegex(ValueError, "claim binding"):
            verify_result({**dossier, "claim": {**claim, "amountMinor": claim["amountMinor"] + 1}},
                          request, observed["oracle1"], reveals["oracle1"], submitted["oracle1"])

    def test_versioned_public_predicates_use_bound_current_revision(self):
        dossier, request, vector = self.transcript(1)
        verify_manifest(dossier, request)
        observed, submitted, reveals = self.finalize(dossier, request, vector)
        args = request, observed["oracle1"], reveals["oracle1"], submitted["oracle1"]
        verify_result(dossier, *args)
        verify_finalization(request, observed, submitted)
        proof = dossier["revisionProof"]
        for changed in ({"billMinor": 25000}, {"service": "SURGERY"}, {"serviceDate": "2029-02-03"}):
            with self.subTest(changed=changed), self.assertRaisesRegex(ValueError, "Oracle v3 .*predicate"):
                verify_result({**dossier, "revisionProof": {**proof, **changed}}, *args)

        # Older revisions can still be audited without comparing their body
        # values to a later claim's private facts.
        current = {**dossier["claim"], "version": 2, "amountMinor": 1}
        verify_result({**dossier, "claim": current, "revisionProof": None}, *args)
        unfinalized = {**request, "status": "PENDING"}
        verify_result({**dossier, "revisionProof": None}, unfinalized, *args[1:])

    def test_mismatch_finalization_keeps_original_commitment_verdict(self):
        dossier, request, vector = self.transcript(1)
        for bundle in vector["bundles"]:
            if bundle.get("payload", {}).get("kind") == "PAYMENT":
                del bundle["payload"]
        observed, submitted, reveals = self.finalize(dossier, request, vector, mismatch=True)
        for subject in observed:
            verify_result(dossier, request, observed[subject], reveals[subject], submitted[subject])
        verify_finalization(request, observed, submitted)
        with self.assertRaisesRegex(ValueError, "exact two-subject quorum"):
            verify_finalization(request, {"oracle1": observed["oracle1"]}, submitted)
        wrong_verdict = {**observed["oracle2"], "decision": "PANEL_REVIEW"}
        with self.assertRaisesRegex(ValueError, "exact two-subject quorum"):
            verify_finalization(request, {**observed, "oracle2": wrong_verdict}, submitted)
        with self.assertRaisesRegex(ValueError, "subject commitment"):
            verify_result(dossier, request, wrong_verdict, reveals["oracle2"], submitted["oracle2"])

    def test_mismatch_quorum_allows_a_normal_first_reveal_with_the_same_commitment(self):
        dossier, request, vector = self.transcript(1)
        observed, submitted, reveals = self.finalize(dossier, request, vector, mismatch=True)
        observed["oracle1"].update(verificationCode=f"V3:AUTO_APPROVE:{request['resultHash']}", verified=True)
        for subject in observed:
            verify_result(dossier, request, observed[subject], reveals[subject], submitted[subject])
        verify_finalization(request, observed, submitted)

    def test_versioned_payout_rejects_a_changed_public_preimage(self):
        dossier, request, vector = self.transcript(1)
        tariff = next(bundle["payload"] for bundle in vector["bundles"] if bundle.get("payload", {}).get("kind") == "TARIFF")
        tariff["bandMaxMinor"] += 1
        observed, submitted, reveals = self.finalize(dossier, request, vector)
        with self.assertRaisesRegex(ValueError, "public predicate hash differs"):
            verify_result(dossier, request, observed["oracle1"], reveals["oracle1"], submitted["oracle1"])

    def test_peer_readback_accepts_a_bound_predicate_mismatch_panel_referral(self):
        dossier, request, vector = self.transcript(1)
        for bundle in vector["bundles"]:
            if bundle.get("payload", {}).get("kind") == "PAYMENT":
                del bundle["payload"]
        observed, submitted, reveals = self.finalize(dossier, request, vector, mismatch=True)
        claim = dossier["claim"]
        claim.update(status="MEDICAL_REVIEW_REQUIRED", oracleOutcome="V3_PREDICATE_MISMATCH",
                     oracleResultHash=request["resultHash"], currentOracleRequestId=request["id"])
        request.update(protocolVersion="v2", patientTokenKeyVersion=1, expectedResponses=3,
                       assignedOracleIds=["oracle1", "oracle2", "oracle3"], commitmentCount=2, revealCount=2)
        for subject in observed:
            submission = {"id": request["id"] + ":" + subject, "requestId": request["id"], "oracleId": subject,
                          "oracleIdentity": subject, "claimId": claim["id"], "claimVersion": claim["version"]}
            observed[subject].update(submission)
            submitted[subject].update(submission)
            reveals[subject]["resultId"] = submission["id"]
        proof = dossier["revisionProof"]
        proof.update(patientReferenceHash="a" * 64, admissionDate=proof["serviceDate"], dischargeDate=proof["serviceDate"],
                     invoiceDate=proof["serviceDate"], diagnosisCode="", digestVersion=2, revisionNonce="b" * 64)
        fields = ("revisionNonce", "id", "patientReferenceHash", "service", "serviceDate", "admissionDate", "dischargeDate",
                  "billMinor", "invoiceDate", "diagnosisCode")
        proof["publicHash"] = canonical_digest("fabric-medical-intake-v2", [str(proof[key]) for key in fields])
        for section in READBACK_SECTIONS + R2_SECTIONS:
            dossier.setdefault(section, [])
        dossier.update(schemaVersion=9, chaincode="insurance-contract", oracleRequests=[request],
                       oracleResults=list(observed.values()), oracleCommitments=list(submitted.values()),
                       oracleReveals=list(reveals.values()), oracleSourceFeeds=[], approvalCertificate=None,
                       certificateWrite=None, payoutBreakdown=None, settlement=None)
        sections = dict(dossier)
        readback = {"schema": "dossier-peer-readback-v1", "channel": dossier["channel"], "chaincode": dossier["chaincode"],
                    "blockHeight": 1, "blockHash": "c" * 64, "sections": sections}
        result = verify(dossier, readback=readback, require_readback=True)
        self.assertEqual(result["claimStatus"], "MEDICAL_REVIEW_REQUIRED")
        del sections["oracleV3SourceFeeds"]
        with self.assertRaisesRegex(ValueError, "Missing peer readback section: oracleV3SourceFeeds"):
            verify(dossier, readback=readback, require_readback=True)
