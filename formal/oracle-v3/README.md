# Oracle V3 bounded model

`OracleV3.tla` checks one current medical claim version under
`verify-before-pay-v3` and Amendment 1. Three enrolled Oracle subjects can
submit commitments and open them. Exact quorum requires two non-revoked
subjects to reveal identical canonical vectors and proposal decisions. The
current model also checks public predicate contents for the Phase 4b
request version. It retains the legacy request behavior for the separate
compatibility configuration.

## Run

Use Java 17, Node.js, and a local `tla2tools.jar`. The default jar location is
`formal/insurance-workflow/.cache/tla2tools.jar`. Set `TLA2TOOLS_JAR` to use
another local copy and `TLC_JAVA` to select a Java executable.

```powershell
node formal/oracle-v3/check-model.mjs
node formal/oracle-v3/check-model.mjs --case IgnorePaymentProof
```

The default suite runs Oracle V3, the protocol and predicate mutants, the
versioned predicate checks, the legacy licence witness, Oracle V2 and the
three MedicalCertificate configurations in sequence. It uses one worker,
SerialGC, a 512 MB maximum heap, and
fingerprint polynomial 0. The runner writes logs, TLC work directories, a
JSON summary and the full counterexample traces to the ignored
`data/oracle-v3-formal/` directory. Repeat `--case NAME` to select multiple
configurations. `--report FILE` selects an alternate path for the summary.
Exit 0 means the baseline passed and all expected counterexamples were found
for the selected configurations. The suite stops on an unexpected result
and retains the completed results and logs.

## Source correspondence

| Model behavior | Source |
| --- | --- |
| Three assigned subjects, current version and request, active roster and usable release | [Request creation and caller guards](../../chaincode/insurance-contract/src/oracle_v2.go#L97-L182) |
| At most one commitment per subject and distinct digests per request. The digest covers channel, request, claim version, subject, vector hash, decision and salt. A reveal requires the caller's own opening. | [Commit and reveal checks](../../chaincode/insurance-contract/src/oracle_v2.go#L186-L302), [commitment fields](../../chaincode/insurance-contract/src/oracle_v3.go#L178-L185) |
| Quorum counts exact canonical JSON and proposed decision from non-revoked subjects. A validly encoded predicate mismatch can reach quorum and route to panel, with the original proposal retained on the result and the effective decision recorded on the request. Three differing openings close to conflict. | [Decision check](../../chaincode/insurance-contract/src/oracle_v2.go#L261-L280), [result and quorum](../../chaincode/insurance-contract/src/oracle_v2.go#L304-L372) |
| New requests pin predicate version 1. A Bank evidence child inherits the parent's pin. | [Versioned request](../../chaincode/insurance-contract/src/oracle_v2.go#L115-L122), [child creation](../../chaincode/insurance-contract/src/oracle_v3.go#L221-L252) |
| For a referenced public predicate, chaincode checks the authorized envelope, body hash and typed agreement with the asserted fact, including the service and date, exact payment, and tariff recomputed against the pinned episode bill. Malformed public bodies or an error reading the pinned episode abort that reveal. | [Public payload shape](../../chaincode/insurance-contract/src/oracle_v3_predicate.go#L35-L102), [content and references](../../chaincode/insurance-contract/src/oracle_v3_predicate.go#L104-L181), [reveal parsing and derivation](../../chaincode/insurance-contract/src/oracle_v3.go#L90-L122) |
| Worker reveals and Bank starts include eligible public bodies under predicate version 1. | [Worker bundles](../../services/oracle-worker/src/v3/evidence.mjs#L145-L174), [Bank publisher](../../services/integrations/source-adapters/medical-publisher-v3.mjs#L121-L147) |
| Five base facts, authenticated integrity failure, tariff and receipt predicates, inclusive risk threshold, OOD, and conformal code 2 for the fraud singleton. Codes 0 and 3 continue to the payment gate. | [Base facts](../../chaincode/insurance-contract/src/oracle_v2_canonical.go#L22), [decision precedence](../../chaincode/insurance-contract/src/oracle_v3.go#L124-L176) |
| Proof verification checks a pinned anchored root, Merkle inclusion, issuer and Ed25519 signature, the current binding and relevant private-data hash, and complete lineage. Receipt must derive from the invoice. Other base sources must be independent of the invoice, and payment must be independent of every base source. | [Proof authentication and binding](../../chaincode/insurance-contract/src/oracle_v3_evidence.go#L158-L270), [lineage and control domains](../../chaincode/insurance-contract/src/oracle_v3_evidence.go#L273-L307), [fact-specific checks](../../chaincode/insurance-contract/src/oracle_v3.go#L124-L169) |
| The first request pins Hospital HIS, Regulator and Claimant Receipt. For an otherwise clear vector it requests payment once. An authorized Bank starts the waiting child, pins S-D and changes the child to pending commits. For version 1 this transaction requires a valid signed payment body and defers status and amount checks to adjudication. | [First manifest](../../chaincode/insurance-contract/src/oracle_v3.go#L187-L199), [Bank start](../../chaincode/insurance-contract/src/oracle_v3.go#L255-L322), [Bank authorization](../../chaincode/insurance-contract/src/oracle_v3_evidence.go#L62-L78) |
| The recorded policy has a 180-second evidence window. The Bank start requires at least four seconds remaining. An authorized deadline closer can finalize a waiting or pending request after expiry. | [Bank deadline](../../chaincode/insurance-contract/src/oracle_v3.go#L277-L283), [timeout](../../chaincode/insurance-contract/src/oracle.go#L824-L880), [recorded policy](../../docs/results/ml-phase3-history-closeout-2026-11-30.md#prior-live-evidence-recorded-on-30-november-2026) |
| Quorum can first open `REQUEST_EVIDENCE` even if a panel override applies. Correction, supplement, appeal, duplicate review, recorded escalation and held release prevent Oracle-path approval. An override needs an approved panel certificate. | [Evidence branch](../../chaincode/insurance-contract/src/oracle_v2.go#L366-L369), [override routing](../../chaincode/insurance-contract/src/oracle.go#L779-L814), [certificate guard and override inputs](../../chaincode/insurance-contract/src/medical_approval.go#L114-L125) and [predicate](../../chaincode/insurance-contract/src/medical_approval.go#L195-L198) |
| Full capacity routes to `HELD`. The insurer may later admit the FIFO head in a new UTC window with available capacity. The resumed claim goes to panel review. | [Admission and release](../../chaincode/insurance-contract/src/medical_v3_governance.go#L147-L239) |

The panel override requirement applies to approval and terminal routing. The
intermediate evidence request is permitted, as in the source. An otherwise
clear round-one vector with any unverified payment status can ask for
evidence. An otherwise clear round-two vector with unverified, invalid,
contradicted or insufficient payment routes to the panel. Authenticated
integrity failures and non-passing base facts still take precedence.

## Signed predicate semantics

The request pins its predicate version, and the Bank child inherits that pin.
For version 1 each singly referenced public fact needs a body, matching
signed hashes and contents consistent with its asserted status. The
model separates those checks. A valid exact quorum can agree on a
vector that fails one of them. That decision routes the claim to the panel
path with `V3_PREDICATE_MISMATCH`, while quorum stays tied to the original
vector and proposal. Malformed bodies and pinned episode read errors
prevent recording a reveal.

`SemanticLicence.cfg` repeats the licence regression with the versioned
check. `SemanticPredicates.cfg` adds accreditation, tariff and payment
checks. It models missing, malformed and hash-mismatched bodies for
all four facts, as well as the Bank's separate proof check.
`LegacySemanticLicence.cfg` pins the unversioned behavior, where the
authenticated licence envelope and workers' asserted status were evaluated
separately. That configuration retains the historical stronger-invariant
counterexample. [Phase 4b results](../../docs/results/oracle-v3-phase4b-formal-2026-12-01.md) · [Phase 4 results](../../docs/results/oracle-v3-formal-2026-12-01.md)

## Bounds and assumptions

- The inputs use finite profiles. Each of the five base facts has a non-PASS
  status case and a proof failure for each check in either round. Integrity
  failures use the two facts that can carry authenticated integrity assertions.
  Payment cases cover missing, contradicted, insufficient, claimed PASS with
  failed verification, and independently verified PASS. The profiles also
  exercise all four conformal sets, the inclusive risk boundary, OOD, tariff,
  receipt, overrides, revocation, capacity, copied commits, and exact mismatch.
  Each profile focuses on one fault or boundary. Ordinary non-PASS results
  have empty reference lists in these profiles. The integrity profiles
  include the signed reference required for an integrity finding.
- The profile holds fixed representative facts and proof checks within a round.
  Exact agreement has three representative payload identities with the same
  decision to cover matching and mismatched references. The model uses one
  symbolic salt per opening and assumes collision resistance. Ledger identities,
  serialization and cryptography, certificate internals, and comparison
  arithmetic for the four public predicates are abstracted. A profile
  records each comparison as satisfied or failed. The model trusts
  authorized issuers as the sources of their signed attestations and checks
  whether the contents support the Oracle proposal. Liquidity, endorsement
  mechanics, and model accuracy are outside the model.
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
| `IgnoreLicenceContent` drops the licence content check | `AutoApprovalRequiresAttestedLicence` |
| `IgnoreAccreditationContent` drops the accreditation content check | `AutoApprovalRequiresAttestedAccreditation` |
| `IgnoreTariffContent` drops the tariff content check | `AutoApprovalRequiresAttestedTariff` |
| `IgnorePaymentContent` drops the payment content check | `AutoApprovalRequiresAttestedPayment` |
