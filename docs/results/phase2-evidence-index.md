# Phase 2 evidence index

The experiment used the isolated `insurance-phase2-20260926` channel with `insurance-contract` version `1.4.0-phase2` and one peer in each of five local organizations. All data and bank references are synthetic. The package and peer-state audit is in [phase2-package-audit.txt](phase2-package-audit.txt). The [manifest](phase2-manifest.json) records source and fixture hashes, local environment, and before/after ledger heads. The complete interpretation is in the [paper](../paper/phase2-study.md); every table is reproducible from [summary.json](phase2-summary/summary.json) and its hashed inputs.

| Evidence | Raw artifacts | How to reproduce |
| --- | --- | --- |
| Single-evaluator protocol timing, 30 × 1,000 operations per profile | [JSON](phase2-comparative/latest.json), [CSV](phase2-comparative/latest.csv) | `node benchmarks/comparative/run-experiment.mjs --repetitions=30 --operations=1000 --warmup=200` |
| Exhaustive threshold states and common-source counterexample | [protocol matrix](phase2-protocol/protocol-matrix.json) | `node benchmarks/oracle-faults/run-protocol-matrix.mjs` |
| Eight security cases and exact Go tests | [JSON](phase2-security/latest.json), [report](phase2-security/latest.md) | `node benchmarks/security-evaluation/run-evaluation.mjs --output=docs/results/phase2-security` |
| Fifteen live browser journeys | [trial index](phase2-faults.json), linked Playwright logs under `artifacts/20260926T170729871Z/` | `./benchmarks/oracle-faults/run-matrix.ps1 -Repetitions 3` with the Phase 2 channel configured |
| Ledger decision intervals | [filtered ledger export](phase2-live-ledger.json) | `bash benchmarks/oracle-faults/export-live-ledger.sh` in the Fabric CLI environment |
| Three Caliper load repetitions (phase-2 lineage, CouchDB, `SubmitInvoiceClaim`, ascending sweep) plus separate read and registry workloads | [run 1](phase2-caliper/run1.log), [run 2](phase2-caliper/run2.log), [run 3](phase2-caliper/run3.log); matching HTML reports, resource JSONL and per-worker latency JSON under `phase2-caliper/` | Set `$env:FABRIC_CHANNEL_NAME='insurance-phase2-20260926'`; run `./benchmarks/caliper/run.ps1 -RunId run1`, then `run2`, then `run3` |
| Preserved-ledger isolation | [before](phase2-preserved-ledgers-before.txt), [after](phase2-ledgers-after.txt) | `bash network/scripts/get-ledger-state.sh insurance-channel insurance-phase1-20260926 insurance-phase2-20260926` in the Fabric CLI environment |
| Exclusions and corrections | [record](phase2-exclusions.md) | Read alongside load results |

The Caliper fixture is one synthetic active policy and one finalized invoice. The offered-rate sweep is a local Gateway benchmark and is separate from full browser journeys. Logs include an invalid-invoice pilot and an interrupted corrected attempt, both excluded from the three complete repetitions as described in the exclusion record. The reference article's publisher abstract was available; its full text was unavailable, so mechanism-level novelty is unresolved.

## December 2026 ML evidence

These entries describe the ML follow-up on the retained LevelDB demonstration ledger and the offline bounded checks. September measurements above are historical.

| Evidence | Source |
| --- | --- |
| Phase 3 hospital history, live replay and dated OOD correction | [Close-out](ml-phase3-history-closeout-2026-11-30.md) |
| Phase 4 verification, test results and source corrections | [Close-out](ml-phase4-closeout-2026-12-01.md) |
| Bounded Oracle v3 baseline, mutant traces, semantic finding and unchanged formal regressions | [Formal report](oracle-v3-formal-2026-12-01.md), [JSON report](oracle-v3-formal-2026-12-01.json), [Source mapping](../../formal/oracle-v3/README.md) |
| Offline Go S1 verification times and input hashes | [Go report](ml-phase4-go-verification-2026-12-01.md) |
| Fresh LevelDB protocol and transaction timings | [Latency report](ml-phase4-latency-2026-12-01.md) |
| Claims and limitations for thesis writing | [Results register](../ml-v2/RESULTS_REGISTER.md) |
| Generator reproduction inputs and release candidate verification | [Manifest](../../benchmarks/ml-v2/generator/reproducibility-manifest.json), [Release checklist](../../benchmarks/ml-v2/generator/RELEASE_CHECKLIST.md) |
| Phase 4b versioned evidence content and deployment | [Close-out](ml-phase4b-closeout-2026-12-01.md), [TLC follow-up](oracle-v3-phase4b-formal-2026-12-01.md), [TLC JSON](oracle-v3-phase4b-formal-2026-12-01.json) |
| Sequence 6 finisher, current readback and operating readiness | [Health assessment](finisher-health-assessment.md), [Cold starts, browser claim and pool](finisher-demo-readiness.md), [Owner checklist](../defence-checklist.md) |
