# Oracle V3 bounded model

`OracleV3.tla` checks one current medical claim version under the sequence-5
`verify-before-pay-v3` policy and Amendment 1. Three enrolled Oracle subjects
submit commitments and open them. Two distinct, non-revoked subjects must reveal
an identical canonical vector and decision. A vector's assertions and the
chaincode's proof checks are separate. Two workers can commit to the same
fabricated PASS and proposed `AUTO_APPROVE`. Without valid evidence, a reveal
of that proposal fails the decision check and contributes no vote. Workers can
still agree on the same vector and its chain-derived fallback decision.

## Run

Use Java 17, Node.js, and a local `tla2tools.jar`. The default jar location is
`formal/insurance-workflow/.cache/tla2tools.jar`. Set `TLA2TOOLS_JAR` to use
another local copy and `TLC_JAVA` to select a Java executable.

```powershell
node formal/oracle-v3/check-model.mjs
node formal/oracle-v3/check-model.mjs --case IgnorePaymentProof
```

The default suite runs Oracle V3, all nine mutants, the semantic licence
check, Oracle V2 and the three MedicalCertificate configurations in
sequence. It uses one worker, SerialGC, a 512 MB maximum heap, and
fingerprint polynomial 0. The runner writes logs, TLC work directories, a
JSON summary and the full counterexample traces to the ignored
`data/oracle-v3-formal/` directory. Repeat `--case NAME` to select multiple
configurations. `--report FILE` selects an alternate path for the summary.
Exit 0 means the baseline passed and all expected counterexamples were found
for the selected configurations. The suite stops on an unexpected result
and retains the completed results and logs.

## Source correspondence

| Model behavior | Sequence-5 source |
| --- | --- |
| Three assigned subjects, current version and request, active roster and usable release | [Request creation and caller guards](../../chaincode/insurance-contract/src/oracle_v2.go#L97-L182) |
| At most one commitment per subject and distinct digests per request. The digest covers channel, request, claim version, subject, vector hash, decision and salt. A reveal requires the caller's own opening. | [Commit and reveal checks](../../chaincode/insurance-contract/src/oracle_v2.go#L185-L295), [commitment fields](../../chaincode/insurance-contract/src/oracle_v3.go#L158-L165) |
| Chaincode checks the submitted decision before recording an opening. Quorum counts exact canonical JSON and decision from non-revoked subjects, and all three differing openings close to conflict. | [Decision check](../../chaincode/insurance-contract/src/oracle_v2.go#L261-L274), [quorum and finalization](../../chaincode/insurance-contract/src/oracle_v2.go#L312-L356) |
| Five base facts, authenticated integrity failure, tariff and receipt predicates, inclusive risk threshold, OOD, and conformal code 2 for the fraud singleton. Codes 0 and 3 continue to the payment gate. | [Base facts](../../chaincode/insurance-contract/src/oracle_v2_canonical.go#L22), [decision precedence](../../chaincode/insurance-contract/src/oracle_v3.go#L97-L155) |
| Proof verification checks a pinned anchored root, Merkle inclusion, issuer and Ed25519 signature, the current binding and relevant private-data hash, and complete lineage. Receipt must derive from the invoice. Other base sources must be independent of the invoice, and payment must be independent of every base source. | [Proof authentication and binding](../../chaincode/insurance-contract/src/oracle_v3_evidence.go#L147-L259), [lineage and control domains](../../chaincode/insurance-contract/src/oracle_v3_evidence.go#L262-L295), [fact-specific checks](../../chaincode/insurance-contract/src/oracle_v3.go#L104-L149) |
| The first request pins Hospital HIS, Regulator and Claimant Receipt. There is no Payment pin, so the first request cannot independently verify a claimed S-D PASS. For an otherwise clear vector it requests payment once. A policy-authorized Bank with a valid anchored proof starts the waiting child, pins the payment feed and changes the child to pending commits. | [First manifest](../../chaincode/insurance-contract/src/oracle_v3.go#L167-L179), [child creation and Bank start](../../chaincode/insurance-contract/src/oracle_v3.go#L201-L297), [Bank authorization](../../chaincode/insurance-contract/src/oracle_v3_evidence.go#L60-L76) |
| The governed evidence window is 180 seconds for this deployment. The Bank start requires at least four seconds remaining. An authorized deadline closer can finalize a waiting or pending request after expiry. | [Bank deadline](../../chaincode/insurance-contract/src/oracle_v3.go#L257-L288), [timeout](../../chaincode/insurance-contract/src/oracle.go#L824-L880), [recorded policy](../../docs/results/ml-phase3-history-closeout-2026-11-30.md#prior-live-evidence-recorded-on-30-november-2026) |
| Quorum can first open `REQUEST_EVIDENCE` even if a panel override applies. Correction, supplement, appeal, duplicate review, recorded escalation and held release prevent Oracle-path approval. An override needs an approved panel certificate. | [Evidence branch](../../chaincode/insurance-contract/src/oracle_v2.go#L348-L354), [override routing](../../chaincode/insurance-contract/src/oracle.go#L779-L814), [certificate guard and override inputs](../../chaincode/insurance-contract/src/medical_approval.go#L114-L125) and [predicate](../../chaincode/insurance-contract/src/medical_approval.go#L195-L198) |
| Full capacity routes to `HELD`. The insurer may later admit the FIFO head in a new UTC window with available capacity. The resumed claim goes to panel review. | [Admission and release](../../chaincode/insurance-contract/src/medical_v3_governance.go#L147-L239) |

The panel override requirement applies to approval and terminal routing. The
intermediate evidence request is permitted, as in the source. An otherwise
clear round-one vector with any unverified payment status can ask for
evidence. An otherwise clear round-two vector with unverified, invalid,
contradicted or insufficient payment routes to the panel. Authenticated
integrity failures and non-passing base facts still take precedence.

## Signed predicate semantics

The baseline models the on-chain checks of provenance, binding, independence,
and asserted status. `SemanticLicence.cfg` selects an authentic, hospital-bound
licence attestation that carries a negative status and a vector that asserts
PASS. It uses the same transitions without a mutation. The separate
`AutoApprovalRequiresAttestedBasePass` property requires the signed
attestation to support the asserted status. The Go proof checker receives
hashes but has no decoding step that compares the signed licence status
with the workers' assertion. The [formal result](../../docs/results/oracle-v3-formal-2026-12-01.md)
records the witness and the retained feed scope.

## Bounds and assumptions

- The inputs use finite profiles. Each of the five base facts has a non-PASS
  status case and a proof failure for each check in either round. Integrity
  failures use the two facts that can carry authenticated integrity assertions.
  Payment cases cover missing, contradicted, insufficient, claimed PASS with
  failed verification, and independently verified PASS. The profiles also
  exercise all four conformal sets, the inclusive risk boundary, OOD, tariff,
  receipt, overrides, revocation, capacity, copied commits, and exact mismatch.
  Each profile focuses on one fault or boundary.
- The profile holds fixed representative facts and proof checks within a round.
  Exact agreement has three representative payload identities with the same
  decision to cover matching and mismatched references. The model uses one
  symbolic salt per opening and assumes collision resistance. Ledger identities,
  source cryptographic primitives, certificate internals, and the contents and
  correctness of authorized source attestations are abstracted. The payment
  gate checks the authenticated attestation. Liquidity, endorsement mechanics,
  workers' model accuracy, and the behavior of a compromised payment issuer are
  outside the model.
- The model checks each current transcript until routing or Bank start. When
  Bank starts the child, the model keeps the evidence request and Bank start
  counts and drops the finished parent's in-memory transcript. The source
  retains both request records. Revocation is modeled during the active
  transcript and evaluated at quorum.
- There is one modeled slot per UTC window. An unrelated admission may
  consume it. A held tracked claim is the FIFO head and can be admitted on a
  later day, after which a separate panel decision may approve it. The live
  policy recorded for this deployment has a higher cap.
- Fairness applies only to deadline transitions. The Bank, workers, panel,
  insurer's held-claim admission, and future windows may all fail to act.
  A routed claim has reached an Oracle approval or the panel path, including
  its held queue. Liveness establishes this routing and termination of any
  requested evidence round under deadline fairness.

## Mutation checks

| Mutation | Invariant checked |
| --- | --- |
| `IgnorePaymentProof` accepts an unauthenticated second-round payment PASS | `NoAutoApproveWithoutVerifiedPayment` |
| `IgnoreRiskGate` drops the fraud-singleton, OOD and risk gate | `NoAutoApproveOnFraudSetOODOrHighRisk` |
| `SkipRoundOnePayment` allows first-round approval without payment | `NoAutoApproveInRoundOneWithoutPayment` |
| `AllowAnotherEvidenceRound` allows a second evidence request on missing payment | `AtMostOneEvidenceRound` |
| `ApproveHeldOnRelease` turns held admission into Oracle approval | `OverflowNeverApproves` |
| `IgnorePanelOverride` allows Oracle approval for an override claim | `PanelOverridesRespected` |
| `CountDecisionOnly` counts unequal vectors sharing a decision | `DecisionBackedByExactQuorum` |
| `AllowDuplicateDigest` accepts an existing digest from another subject | `CommitmentsUnique` |
| `IgnoreCommitmentSubject` accepts a reveal with a digest bound to another subject | `CopiedCommitmentCannotContribute` |
