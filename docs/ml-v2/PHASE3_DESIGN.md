# Phase 3 verify-before-pay design

The sequence-5 candidate targets the dev-lite medical checkout. Deploy only after the offline gates and a separate owner approval. E4 refers to the frozen Task C EBM, with calibration boundary 170731707 score units. The inclusive threshold selects 1,242 of 5,004 eligible calibration rows because 410 share the boundary score.

## Policy and canonical contracts

Keep the v2 transport and commit transaction, but select the validator by the request's pinned policy. `RequestOracleVerificationV2` pins `verify-before-pay-v3` only when the active routing release selects `fabric-ebm-synthetic-e4`. `RevealOracleResultV2` branches on the pin. E2/E3 retain their source bytes, evaluator identities, manifest format and validator.

| First applicable condition | Decision |
| --- | --- |
| An authenticated integrity reason | INTEGRITY_FAIL |
| Any required A–C fact lacks a verified PASS, tariff is outside BELOW/IN, or receipt differs | PANEL_REVIEW |
| Risk at least the pinned threshold, OOD, or fraud-only conformal set | PANEL_REVIEW |
| Verified independent matching Bank payment | AUTO_APPROVE, subject to the existing medical panel overrides |
| Round 1, remaining cases | REQUEST_EVIDENCE |
| Round 2, remaining cases | PANEL_REVIEW |

`fact-vector-v3` carries claimId, claimVersion, manifestHash, policyVersion, six facts (the current five plus paymentOccurred), tariffBand, receiptCheck, evidenceRound, riskScoreUnits, thresholdUnits, conformalSet, oodFlag and bundles. Conformal is the bitmask 0 empty, 1 legitimate, 2 fraud, 3 both. OOD is the integer 0 or 1. Scores and thresholds use integer billionths. Existing canonical UTF-8 and key sorting rules apply, with v3 domains `oracle-v3:vector` and `oracle-v3:commit` and the same commit field order as v2. A proof bundle is {envelope,feedVersion,proof}, sorted by envelope.recordId. A proof is {index,size,siblings} with exactly the Merkle path's depth and the existing odd-node duplication rule. Fact evidence IDs refer to bundle records. Passing facts name one record each. Cross-runtime tests cover canonical vectors, signatures, claim bindings and proofs.

## Envelope feed and S1 verification

Each envelope contains recordId, issuerId, keyVersion, originId, derivedFrom, effectiveAt, bindingHash, payloadHash, predicateHash and signature. Private predicate payloads are returned only by authenticated adapters. `predicateHash` always uses the domain `oracle-v3:payload`. `payloadHash` for invoices and receipts is the corresponding Fabric private data byte hash. For regulator and payment the payload and predicate hashes are identical. Sign the unsigned envelope using `oracle-v3:envelope`. Build the tree over complete signed envelopes with `oracle-v3:leaf`, `oracle-v3:node`, and `oracle-v3:empty`. `AnchorSourceFeed` identifies the format by the signature domain. The v3 anchor domain `oracle-v3:anchor` covers the same fields as v2. It writes separate current and historical feed keys. `ReadOracleV3SourceFeed` resolves an exact anchored version. V2 keys and endpoints retain their existing behavior.

`oracle-v3:binding` hashes [fact name, claim ID, claim version, hospital ID, invoice ID, claim amount in minor units] for invoice, receipt and payment. A regulator envelope binds [fact name, hospital ID, "DIAGNOSTIC"] so the licence, accreditation and tariff can cover multiple claim versions. Workers verify the private dates and predicates. Chaincode verifies canonical issuer scope, active key validity at the service day and request time, Ed25519 signature, exact pinned inclusion, binding, and private hash for A/C when verifying their PASS. Require disjoint origins and control domains between the invoice and each regulator proof, and between the payment and A–C authorities. S-C may derive from the invoice for consistency. Bounded, acyclic closure uses only included verified ancestors.

A failed proof removes that PASS from the ledger's decision. If a supplied decision disagrees with the re-derived result, reject the reveal. Unresolved quorum takes the deadline fallback. An integrity attestation is binding only when supported by an authenticated, correctly scoped record. Private predicate semantics remain worker-verified under exact 2-of-3. Authenticity, authority, anchoring, independence and claim binding are chain-verified. The worker-visible private payload digest does not disclose the payload on the ledger.

### Public predicate content validation

The sequence-6 source pins `predicateVersion: 1` on each new E4 request and preserves that pin when it creates the evidence child. Requests that predate the upgrade lack the field and continue using their envelope-only vectors. The policy ID, evaluator identity and three-subject exact quorum are independent of this pin.

For version 1 each cited licence, accreditation, tariff and payment proof carries the exact canonical public object the issuing source signed. Go checks its digest under `oracle-v3:payload` against the signed envelope and evaluates the content for the pinned claim. It checks regulator scope and the half-open validity interval, accreditation status, the tariff band against the ledger's pinned episode bill, and independent payment status, amount, claim and invoice binding, and service-to-request date window. The Bank start checks that the S-D proof carries its signed payment body. Oracle reveal endorsements run on eligible peers that can read the existing private episode revision.

The wire schema permits only the public predicate fields for these four record kinds. An optional public licence service or tariff supersession reference is retained when the source included it in the signed bytes. Invoice and receipt bodies remain private and are bound with `GetPrivateDataHash`. Malformed public bodies are rejected before a reveal is recorded. A missing body for a cited public fact or a content disagreement becomes `V3_PREDICATE_MISMATCH` after exact quorum, with `PANEL_REVIEW` as the effective request decision. The transcript retains the original openings and their commitment binding. The proof establishes the content of the cited attestation. Selection among multiple eligible source records and private predicates remain subject to their existing worker and quorum checks.

## Evidence round and capacity

At first-round quorum `RevealOracleResultV2` terminates the request and creates exactly one deterministic round-2 request in WAITING_PAYMENT for the same claim version. The claim shows REQUEST_EVIDENCE. The pinned policy supplies an absolute evidence deadline. The Bank anchors its envelope and calls `StartMedicalEvidenceRound` with the payment feed pin and signed proof. This transitions the child to PENDING, pins A–C from its predecessor plus that exact Bank checkpoint, and emits `OracleVerificationRequested`. It retains the original evidence deadline and existing commit/reveal barrier. `FinalizeOracleTimeout` accepts the delayed-payment state or an expired pending round. Round 2 cannot request further evidence.

`ProposeMedicalV3Policy` and `ApproveMedicalV3Policy` require separate Insurer and Auditor identities. They set evidenceWindowSeconds and panelAdmissionsPerWindow. The request pins the evidence duration. The first admission on a UTC day reads and pins the effective cap for that day. The panel admission counter and FIFO queue use transactional point reads/writes. MVCC invalidates a concurrent losing admission, which can reread and retry against the updated count. Overflow enters HELD. `AdmitHeldMedicalClaim` checks queue head and a later UTC day. A held claim cannot become eligible for automatic settlement.

## Governance and integration

`ProposeOracleSubjectRevocation` takes an Insurer proposal and `ApproveOracleSubjectRevocation` requires one Insurer approval and one Auditor approval. Either governance authority can then call `RevokeOracleSubject` to finalize the key-version-scoped revocation. A worker cannot propose, approve or directly revoke. Existing through-request subject checks continue to use their pinned key versions.

`RegisterMedicalModelRelease` accepts the E4 identity only with its fixed routing contract. The existing release path still requires registration, shadow, two attesters, Insurer/Auditor/Oracle approvals and delayed activation. The E4 worker obtains its 40 inputs from the E3 token projection and existing evaluateV2/prepared observation. It uses the committed EBM artifact to score and derives the vector. The release bundle, artifact and exact validation vectors retain their Phase 2 identities.

`ReadMedicalV3ClaimBinding` shares scoped claim commitments with the server-side publisher. Adapters serve parallel v3 feed retrieval and publication alongside existing v2 paths. Bank-controlled S-D uses a dedicated server-side endpoint and signs only paymentOccurred. A Bank session submits claim ID and version to the Gateway. The Bank identity checks scope, signs and anchors payment, then opens round 2. Private keys and receipt content stay server-side. Display “Awaiting independent payment evidence” and “Held: panel capacity” in the claim views.

`processRequest` injects deadline-aware memory-refusal retry for E2, E3 and E4. The existing Gateway memory floor and other retry limits remain enforced. Backoff stops one second before the current stage deadline. Provider shadow remains available with `ORACLE_PROVIDER_SHADOW_ENABLED=true` plus the retained release, catalog and artifact settings.

## Verification

Offline verification covers the calibration replay, the Go state and policy tests, Node/Go proof vectors, pinned E2/E3 compatibility, E4 byte equality, bounded retries, payment publication scope, and the isolated web gates. Package the verified code twice using the cached toolchain. After approval, back up the preserved stack, verify the scratch rehearsal, then follow the sequence-5 lifecycle and test all five journeys. Treat the sequence-4 evidence and validators as historical checkpoints.
