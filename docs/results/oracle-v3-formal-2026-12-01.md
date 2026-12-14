# Oracle V3 bounded formal verification

The [Phase 4b formal follow-up](oracle-v3-phase4b-formal-2026-12-01.md) checks the request-pinned public evidence content rules and retains the unversioned signed-licence witness below as historical evidence.

The 1 December 2026 run models the `verify-before-pay-v3` policy for one
medical claim version and three Oracle subjects. TLC used the local source
and jar with Fabric stopped. The ledger height comes from the prior
five-peer readback. The [model and source map](../../formal/oracle-v3/README.md)
define the checked bounds.

## Oracle V3 baseline

TLC2 2026.09.17.032053 (rev 142d0ba) ran under Eclipse Adoptium Java
17.0.21.1 with SerialGC, a 512 MB maximum heap, and one worker. The
breadth-first search started from 114 distinct initial profiles, generated
46,447 states, and found 38,534 distinct states at depth 18. The queue
emptied and both temporal branches completed. The runner measured 11.890
seconds wall time.

| Property | Result |
| --- | --- |
| `NoAutoApproveWithoutVerifiedPayment` | PASS |
| `NoAutoApproveOnFraudSetOODOrHighRisk` | PASS |
| `NoAutoApproveInRoundOneWithoutPayment` | PASS |
| `AtMostOneEvidenceRound` | PASS |
| `OverflowNeverApproves` | PASS |
| `PanelOverridesRespected` | PASS |
| `DecisionBackedByExactQuorum` | PASS |
| `CommitmentsUnique` | PASS |
| `CopiedCommitmentCannotContribute` | PASS |
| `EveryEvidenceRequestTerminates` | PASS |
| `DecisionOrPanel` | PASS |

The liveness results assume weak fairness only on deadline transitions.
Reaching the held queue satisfies panel routing. Panel service and later
admission remain discretionary in this model.

## Mutants

Each configuration stopped on its nominated invariant, with TLC exit 12.
The state counts reflect the search up to the violation.

| Configuration | Generated | Distinct | Depth | Wall time (s) | Witness |
| --- | ---: | ---: | ---: | ---: | --- |
| `AllowAnotherEvidenceRound` | 37,743 | 31,007 | 12 | 10.618 | A round-two quorum requests payment again. |
| `AllowDuplicateDigest` | 1,867 | 972 | 3 | 9.119 | Two subjects store the same digest. |
| `ApproveHeldOnRelease` | 12,058 | 9,395 | 6 | 9.469 | A full window holds a timed-out request. Later admission directly approves it. |
| `CountDecisionOnly` | 12,099 | 9,434 | 6 | 9.476 | Different exact vectors with the same decision open an evidence request. |
| `IgnoreCommitmentSubject` | 3,737 | 2,674 | 4 | 9.320 | An opening using another subject's digest is accepted as a vote. |
| `IgnorePanelOverride` | 38,235 | 31,412 | 12 | 9.803 | Verified round-two payment yields automatic approval despite the panel override. |
| `IgnorePaymentProof` | 37,170 | 30,632 | 12 | 9.864 | Two subjects agree on PASS with an invalid payment root, and the claim auto-approves. |
| `IgnoreRiskGate` | 38,379 | 31,518 | 12 | 9.849 | Round-two exact quorum auto-approves an OOD claim. |
| `SkipRoundOnePayment` | 8,602 | 6,898 | 6 | 9.472 | Round-one exact quorum approves with unverified payment. |

The [machine-readable report](oracle-v3-formal-2026-12-01.json) includes
each config hash, outcome, search count, runtime, and complete TLC
counterexample. The raw outputs remain under the ignored
`data/oracle-v3-formal/` run directories.

## Historical model regressions

The existing configurations ran unchanged with the same runtime settings.
All four matched the distinct-state counts reported on 25 November. [Prior formal results](r2-formal-2026-11-25.md)

| Configuration | Generated | Distinct | Depth | Wall time (s) | Result |
| --- | ---: | ---: | ---: | ---: | --- |
| OracleV2 | 214,221 | 76,236 | 11 | 11.484 | PASS |
| MedicalCertificate | 1,110,263 | 173,318 | 22 | 32.197 | PASS |
| MedicalCertificateSealed | 3,824 | 2,334 | 12 | 9.133 | PASS |
| MedicalModelRelease | 404 | 153 | 10 | 9.022 | PASS |

## Source and deployment

- The model uses checkout `e885fa37049610cca17d9041e88a2b47fc9ccdba`,
  including the V3 implementation introduced in
  `75b16a53e736bad26a86895cdb8b8682caee736c`. The JSON
  report records the SHA-256 of each input file and of the TLA+ modules and
  configurations.
- The retained CCaaS package `insurance-contract_1.10.0-ml` hashes to
  `ec8b643592768a4d64e266c5bed7b77d848aea2840911797b84681bdf9d2baa9`.
  Its metadata pins the separately retained binary SHA-256
  `86ac07f36f6e799bcdc6c2ee859def8961f93bd1e1516f47317712a1c62c7a4f`.
  Both hashes were checked offline. The CCaaS archive contains a connection
  descriptor and package metadata. The source mapping and package identity
  have separate verification records. [Retained profile](../../scripts/profiles/dev-lite-190.json)
- The five-peer readback on 30 November reported `1.10.0-ml`, lifecycle
  sequence 5, and the retained package on `insurance-dev-lite-190`. The last
  recorded five-peer checkpoint after the 1 December paid rehearsals was
  height 1322 with head
  `74ef85292a118d65cf0476df1d23cb41c0e2454e617c3c0801b593131b46727e`.
  Governance recorded a 180-second evidence window and a live panel cap of
  9,007,199,254,740,991. The model uses a cap of one to reach overflow. [Five-peer checkpoint and policy](ml-phase3-history-closeout-2026-11-30.md)

## Signed licence status finding

`SemanticLicence.cfg` checks the stronger property
`AutoApprovalRequiresAttestedBasePass` with `Mutation = "None"`. Its
admissible starting scenario has a signed S-B licence record for the claim's
hospital carrying `SUSPENDED`, while the Oracle vector claims PASS. The
publisher can re-sign that record when it migrates the authorized S-B feed.
The fixture generator has a suspended licence, and the worker evaluator
would interpret such a record as `CONTRADICTED` with `INACTIVE_LICENCE`.
[Source fixture](../../services/integrations/source-adapters/fixtures/generate.mjs#L29-L43),
[publisher](../../services/integrations/source-adapters/medical-publisher-v3.mjs#L94-L113),
[worker policy](../../services/oracle-worker/src/v2/evidence-policy.mjs#L51-L61)

The chaincode authenticates the envelope and checks its binding to the
hospital and fact. It compares the signed hashes and reads the claimed
status from the Oracle vector. The proof contains no decoded licence
predicate for chaincode to compare against the claim of PASS. The twelve
states include round-one exact quorum opening the payment request,
authorized Bank confirmation with valid S-D evidence, and round-two
exact quorum reaching `AUTO_APPROVED` with the remaining gates clear
and no panel override. The stronger property fails. TLC generated 205
states and found 174 distinct states at depth 12 in 9.088 seconds wall
time, ending with exit 12.
[Binding check](../../chaincode/insurance-contract/src/oracle_v3_evidence.go#L238-L259),
[routing predicates](../../chaincode/insurance-contract/src/oracle_v3.go#L97-L155)

The trace requires an authenticated negative S-B attestation for the
claim's hospital. Read-only inspection of the two retained S-B legacy feed
files and the one retained V3 file found one ACTIVE licence and zero
SUSPENDED licences in each file. The evidence is a source-backed model
trace for this conditional protocol path. The ordinary
suite checks the chaincode's cryptographic, binding and lineage gates,
including rejection of PASS when payment proof verification fails. It
assumes the registered Bank payment publisher, which emits OCCURRED for
the current claim through its authorized confirmation path.
[Bank publisher](../../services/integrations/source-adapters/medical-publisher-v3.mjs#L121-L142)
