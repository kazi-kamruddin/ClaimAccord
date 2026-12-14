# EBM Task C release candidate

## Use and model identity

This offline candidate is for claim-risk advice in the Fabric synthetic medical demo.
Task C contains constructed BDT episodes and injected scenarios. The candidate was
trained only on the synthetic train split. The calibrated score is a demo risk
score. It is unsuitable as a real-world fraud probability, as clinical evidence
or as a sole authorisation for payment or denial.

- Artifact SHA-256: \`a4fe03bf8a32af3a65f8cc1bbebff5dba69b359d15467b39f624c422f08bea85\`
- Evaluator identity: \`51695fae7d7f026a3c096f35217c1037a041d368b126fd8181b060bc13f68e83\`
- Locked run: \`20261130-a60d78f3\`
- Input: 40 frozen serving features in the manifest order
- Output probability scale: 1,000,000,000 integer units per unit score

## Offline evidence

On pooled Task C test and sealed, cost at 20% review capacity was
0.8013 per eligible claim. AUROC was 0.7170,
AP was 0.3911 and review caught 53.4%
of injected loss. See the capacity, prevalence grid, scenario and uncertainty
tables in the [Phase 2 results](../../../../../docs/ml-v2/RESULTS.md).

Python and three fresh Node processes returned identical canonical outputs across
all Phase 2 rows, including 15,012 Task C held-out rows. In the Task C-only Node run the
candidate's held-out per-claim scoring latency was 0.020 ms p50 and
0.041 ms p95. Process peak RSS was 208.1 MiB
while all four study scorers were loaded. This excludes live Gateway, data
extraction and ledger time. Twenty stored feature vectors replay in the offline
release test.

## Limits

The hard phantom family can resemble routine care. The sealed cases deliberately
shift the scenario mix. Conformal coverage is empirical, and OOD is a simulated
distribution signal. This artifact requires separately governed activation and
evidence verification before use as part of any live adjudication workflow.
