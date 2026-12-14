# ML Phase 4 verification and measurement

The [Phase 4b addendum](ml-phase4b-closeout-2026-12-01.md) records the versioned public evidence checks, the stronger formal results, and the separate upgrade evidence.

1 December 2026, Asia/Dhaka. Fabric checkout `overhaul` at baseline `e885fa37049610cca17d9041e88a2b47fc9ccdba`. The active target is `insurance-dev-lite-190`, chaincode `1.10.0-ml` at lifecycle sequence 5, LevelDB. The study uses the pinned E4 release `medical-ebm-e4-v1` and v3 verify-before-pay policy.

## Evidence

- [Bounded v3 formal model](../../formal/oracle-v3/README.md)
- [TLC run report](oracle-v3-formal-2026-12-01.md)
- [Go S1 verification benchmarks](ml-phase4-go-verification-2026-12-01.md)
- [LevelDB latency and cohort outcomes](ml-phase4-latency-2026-12-01.md)
- [Thesis results register](../ml-v2/RESULTS_REGISTER.md)
- [Generator release preparation](../../benchmarks/ml-v2/generator/RELEASE_CHECKLIST.md)
- [Dated Phase 3 correction](ml-phase3-history-closeout-2026-11-30.md#L11)

## Offline test counts

Fabric was stopped during these tests. Logs are retained in the ignored `.project-context/implementation/ml-phase4/` directory unless linked elsewhere.

| Check | Outcome | Run evidence |
| --- | --- | --- |
| Oracle worker root and ML v2 test suites | 94 passed, 0 failed, 0 skipped | `worker-tests.log` |
| Oracle worker syntax check | Exit 0 | `worker-check.log` |
| Next.js web unit tests, including the two Fabric Gateway test files | 239 passed across 69 files, 0 failed | `web-tests.log` |
| Scoped Fabric Gateway follow-up | 3 passed across the 2 Gateway files, already included in the web total | `gateway-tests.log` |
| Next.js web typecheck and lint | Both exit 0 | `web-typecheck.log`, `web-lint.log` |
| Source adapters | 11 passed, 0 failed, 0 skipped | `adapters.log` |
| Hospital 2 history importer | 6 passed, 0 failed, 0 skipped | `history.log` |
| Dossier verifier | 19 passed, 0 failed | `dossier.log` |
| Generator smoke tests | 9 passed. Isolated regeneration matched the 5 split files and 1 generated manifest. The reproduction scan checked 22 allowlisted files and 50,040 synthetic rows. | `generator-tests.log`, [Release checklist](../../benchmarks/ml-v2/generator/RELEASE_CHECKLIST.md), `data/research/ml-v2/phase4-offline/generator-full-audit.log` |
| Go format, vet and tests | Both Go packages passed. The JSON rerun counted 113 top-level tests and 41 subtests passed, with 0 failures or skips. Eight microbenchmark cases completed five repetitions each. | [Go report](ml-phase4-go-verification-2026-12-01.md) |
| TLC | 9 v3 safety invariants, 2 liveness properties and 4 unchanged regression configurations passed. All 9 mutants failed as expected. The stronger licence-status property has a separate counterexample. | [Formal report](oracle-v3-formal-2026-12-01.md), [Machine-readable evidence](oracle-v3-formal-2026-12-01.json) |

## Live measurement

The retained stack came up with all five peers on sequence 5 at height 1322. The history top-up read back 188 expected Hospital 2 episodes and committed zero additional intake transactions. At the end, all peers agreed at height 1531 and head `3020f62bdfd48fcc14a7d9eef7733c486ea5408e19429557b0571de54a07d93f`. The stack stopped with the same six volumes. [Retained profile and live receipts](ml-phase4-latency-2026-12-01.md#observed-results)

The one-day run used nine of the ten pinned cases. Five paid cases settled, two timed out without payment and reached the panel, and two scored exactly at the threshold and went directly to the panel. OOD was off for all nine. The cohort stopped at the authorized minimum after two memory-floor pauses. [Cohort rows](ml-phase4-latency-2026-12-01.md#observed-results)

The run produced 101 valid transaction receipts. Round-one and round-two finalizing reveals both had p50 2,237 ms, with 9 and 5 observations respectively. Observed request commit to `REQUEST_EVIDENCE` had p50 15,381 ms over 7 observations. Bank round-start commit to automatic approval had p50 15,257 ms over 5 observations. The two no-payment windows took 180,390 ms and 180,413 ms from observed open to observed close. [Full min/p50/p95/max and method](ml-phase4-latency-2026-12-01.md#transaction-and-journey-timing)

## Corrections to the brief

| Brief or planning statement | Source-backed statement | Source |
| --- | --- | --- |
| Four of four pre-import claims flagged OOD | 3/3 finalized E4 vectors flagged OOD across four pre-import attempts. The fourth timed out before scoring. | [Dated close-out correction](ml-phase3-history-closeout-2026-11-30.md#L11) and retained `closeout-final-proof.json` |
| Override claims route to the panel regardless of Oracle decision | An override claim can enter `REQUEST_EVIDENCE`. Only the panel can approve it. | [oracle_v2.go:350](../../chaincode/insurance-contract/src/oracle_v2.go#L350), [medical_approval.go:121](../../chaincode/insurance-contract/src/medical_approval.go#L121), [oracle.go:783](../../chaincode/insurance-contract/src/oracle.go#L783) |
| The third paid case reproduced the near-duplicate profile | Its diagnosis, bill and risk matched the control. Its prior claim was dated 29 November. The controlled near-duplicate had a 13-day prior. | [Paid run](ml-phase3-history-closeout-2026-11-30.md#L199), [Control setup](ml-phase3-history-closeout-2026-11-30.md#L127), ignored `ml-phase3/closeout-browser-claims.ndjson:122` |
| No auto-approval on an uncertain conformal set in the original plan | Empty and two-label sets can reach the payment gate. The fraud singleton, OOD flag and inclusive high-risk threshold route to review. | [Amendment 1](../../.project-context/31_FINAL_4_PHASE_PLAN.md#L345), [oracle_v3.go:138](../../chaincode/insurance-contract/src/oracle_v3.go#L138) |
| DEMO timing described as 15 seconds to commit and 30 seconds to reveal | Round 1 uses 15 seconds for commit followed by 30 seconds for reveal. Round 2 uses up to 15 seconds for commit and the original payment-evidence deadline for reveal. A quorum can finalize before either configured phase deadline. | [medical_timing.go:24](../../chaincode/insurance-contract/src/medical_timing.go#L24), [oracle_v2.go:111](../../chaincode/insurance-contract/src/oracle_v2.go#L111), [oracle_v3.go:286](../../chaincode/insurance-contract/src/oracle_v3.go#L286) |
| The original plan summarized Kaur with 14 rows | Published Table 7 lists 15 rows. The cited 14-row interval excludes AdaBoost. | [Phase 1 report:51](../../.project-context/implementation/reports/ml-phase-1-report.md#L51) |
| Medicare volume-only result stated as a single number | Total reimbursement ranking gave AUROC 0.937537 and AP 0.685687. Ranking by claim count gave AUROC 0.809816 and AP 0.399907. | [Results register:15](../ml-v2/RESULTS_REGISTER.md#L15) |
| The Task P pre-registration prose lists 45 features | The pinned manifest contains 46. The study recorded this interpretation before held-out exposure. | [Task P register](../ml-v2/RESULTS_REGISTER.md#L21), [Phase 2 decision log:16](../../.project-context/implementation/ML_PROGRESS.md#L16) |
| Generator release excludes sibling repository files | Source-only release preparation excludes the frozen inference dependencies. A byte-identical rebuild uses hash-pinned copies already in the Fabric checkout, with their provenance retained and any separate redistribution subject to owner approval. | [Release checklist](../../benchmarks/ml-v2/generator/RELEASE_CHECKLIST.md), [Frozen provenance](../../services/oracle-worker/frozen/provenance.json) |

## Findings

- **Signed evidence and fact semantics.** Go authenticates and binds the signed evidence envelope, then consumes the status asserted by the matching Oracle vector. The bounded semantic check reached automatic approval with a contradictory signed licence attestation at 174 distinct states, depth 12. Honest workers interpret the status before making their commitment. The retained S-B feed contained only active licence evidence. The finding is a conditional formal counterexample. The Go reproduction check was flagged by safety review and remains unverified. [Formal evidence](oracle-v3-formal-2026-12-01.md) · [Binding](../../chaincode/insurance-contract/src/oracle_v3_evidence.go#L246) · [Decision](../../chaincode/insurance-contract/src/oracle_v3.go#L120)
- **Payment corroboration.** Independent S-D evidence corroborates the payment predicate for the exact bound claim. Service duplication remains a separate question. The third paid Phase 3 run had different prior history from the frozen control. [Results register](../ml-v2/RESULTS_REGISTER.md)
- **Threshold and concurrent submissions.** Two measured cases hit the inclusive E4 threshold with OOD off. All 14 completed Oracle rounds recorded validation-code-11 attempts from concurrent worker submissions. The report retains those statuses separately from the 101 valid timing receipts. [Cohort and timing results](ml-phase4-latency-2026-12-01.md#observed-results)

## Owner-only work

Confirm the defence date. Choose the generator licence, publication venue and citation text. Write the thesis and journal narrative from the results register.
