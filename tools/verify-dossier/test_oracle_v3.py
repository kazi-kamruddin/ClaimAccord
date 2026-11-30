import json
import unittest
from pathlib import Path

from oracle_v2 import E4_IDENTITY, E4_THRESHOLD, V3_POLICY, canonical, digest, verify_manifest
from oracle_v3 import verify_finalization, verify_result


class OracleV3DossierTest(unittest.TestCase):
    def test_public_v3_payout_transcript(self):
        fixture_path = Path(__file__).resolve().parents[2] / "chaincode/insurance-contract/src/testdata/oracle-v3-portable.json"
        fixture = json.loads(fixture_path.read_text(encoding="utf-8"))
        binding = fixture["binding"]
        claim = {"id": binding["claimId"], "version": binding["claimVersion"], "hospitalId": binding["hospitalId"],
                 "incidentDate": binding["serviceDate"], "hospitalInvoiceId": binding["invoiceId"], "amountMinor": binding["amountMinor"]}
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
        verify_manifest(dossier, request)

        vector_hash = digest("oracle-v3:vector", vector)
        encoded = canonical(vector)
        request.update(decision="AUTO_APPROVE", factVectorJSON=encoded, factVectorHash=vector_hash, resultHash=vector_hash,
                       finalizationCode=f"V3:AUTO_APPROVE:{vector_hash}")
        observed, submitted = {}, {}
        for i, subject in enumerate(("oracle1", "oracle2"), start=1):
            salt = str(i) * 64
            reveal = {"requestId": request["id"], "oracleId": subject, "salt": salt}
            commitment = {"commitmentHash": digest("oracle-v3:commit", [
                dossier["channel"], request["id"], claim["version"], subject, vector_hash, "AUTO_APPROVE", salt])}
            result = {"oracleId": subject, "protocolVersion": "v2", "modelVersion": request["modelVersion"],
                      "workerDiagnosticsHash": "a" * 64, "resultHash": vector_hash,
                      "verificationCode": request["finalizationCode"], "verified": True,
                      "decision": request["decision"], "factVectorJSON": encoded}
            verify_result(dossier, request, result, reveal, commitment)
            observed[subject], submitted[subject] = result, commitment
        verify_finalization(request, observed, submitted)
        with self.assertRaisesRegex(ValueError, "exact two-subject quorum"):
            verify_finalization(request, {"oracle1": observed["oracle1"]}, submitted)
        with self.assertRaisesRegex(ValueError, "claim binding"):
            verify_result({**dossier, "claim": {**claim, "amountMinor": claim["amountMinor"] + 1}},
                          request, result, reveal, commitment)
