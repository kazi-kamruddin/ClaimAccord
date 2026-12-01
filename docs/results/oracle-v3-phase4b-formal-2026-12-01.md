# Oracle V3 Phase 4b formal verification

1 December 2026, Asia/Dhaka. This run checks public predicate verification
for a claim version whose Oracle request pins predicate version 1. The
bounded model runs offline with three Oracle subjects and a 2-of-3 exact
quorum. The prior dated report retains the sequence-5 result and its
conditional signed licence finding. [Phase 4 formal evidence](oracle-v3-formal-2026-12-01.md)

## Checked behavior

The same request pin applies to the initial Oracle request and its Bank
evidence child. For version 1 a singly referenced public licence,
accreditation, tariff or payment body must be available, match its signed
hashes, and agree with the vector's status. These checks are separate from
the normal proof, lineage and risk rules. An exact quorum with a predicate
mismatch routes the claim to the panel path with `V3_PREDICATE_MISMATCH`.
The two exact reveals retain their original proposal and vector. An
invalid public body shape or an error reading the pinned private episode
prevents recording the reveal. Bank start verifies the public payment
proof and body, and adjudication checks the status, dates and exact amount.
[Source correspondence](../../formal/oracle-v3/README.md#source-correspondence)

The model represents these predicates as passed or failed comparisons.
It bounds each profile to one selected fault or policy boundary, uses one
claim version and one panel slot, and assumes weak fairness of deadline
transitions. The run evaluates the TLA+ model offline. Go verification and
ledger observations are separate evidence. [Model bounds](../../formal/oracle-v3/README.md#bounds-and-assumptions)

## Oracle V3 protocol baseline

The versioned baseline passed the nine existing safety invariants and both
liveness properties. TLC generated 161,057 states from 115 initial profiles
and found 126,415 distinct states at depth 18 with an empty queue. Wall time
was 22.099 seconds. The state space includes the distinct proposal verdicts
that can reach exact quorum on a well-formed vector with a predicate mismatch.

## Signed predicate checks

| Configuration | Generated | Distinct | Depth | Wall time (s) | Result |
| --- | ---: | ---: | ---: | ---: | --- |
| SemanticLicence | 7,909 | 6,140 | 15 | 9.521 | PASS |
| SemanticPredicates | 85,167 | 66,135 | 18 | 16.589 | PASS |
| LegacySemanticLicence | 247 | 174 | 12 | 9.080 | Expected historical counterexample |

The versioned licence regression passed all three invariants. The broader
versioned configuration passed all twelve safety invariants and both
liveness properties across 50 initial profiles. It checks the four signed
facts, availability, hash equality, Bank admission, inability to record
an invalid reveal, request version preservation, panel routing for
mismatch, and exact quorum. Under the unversioned pin, the original
stronger licence invariant still fails as expected at depth 12.

## Mutation checks

All nine existing mutants reached their intended invariants. The
payment-proof mutant now demonstrates the lineage requirement in the
child round, where signed predicate validation has already passed. The
four new mutants each omit one content comparison and keep the remaining
checks. TLC found an automatic-approval witness for each of them.

| Configuration | Violated invariant | Generated | Distinct | Depth | Wall time (s) |
| --- | --- | ---: | ---: | ---: | ---: |
| IgnoreLicenceContent | AutoApprovalRequiresAttestedLicence | 205 | 174 | 12 | 9.180 |
| IgnoreAccreditationContent | AutoApprovalRequiresAttestedAccreditation | 205 | 174 | 12 | 9.126 |
| IgnoreTariffContent | AutoApprovalRequiresAttestedTariff | 205 | 174 | 12 | 9.068 |
| IgnorePaymentContent | AutoApprovalRequiresAttestedPayment | 205 | 174 | 12 | 9.208 |

## Historical regression configurations

All four unchanged configurations passed and matched their previously
reported distinct-state counts. [Historical results](r2-formal-2026-11-25.md)

| Configuration | Generated | Distinct | Depth | Wall time (s) |
| --- | ---: | ---: | ---: | ---: |
| OracleV2 | 214,221 | 76,236 | 11 | 11.541 |
| MedicalCertificate | 1,110,263 | 173,318 | 22 | 32.771 |
| MedicalCertificateSealed | 3,824 | 2,334 | 12 | 9.105 |
| MedicalModelRelease | 404 | 153 | 10 | 9.152 |

## Reproduction

```powershell
node formal/oracle-v3/check-model.mjs
```

The runner used TLC2 2026.09.17.032053 (rev 142d0ba) and Java 17.0.21.1
with SerialGC, a 512 MB maximum heap and one TLC worker. The run used the
Phase 4b working tree based on `94158b115c02329202f6ff39e8f125b31b5cfe85`.
The JSON records the working-tree source, module and configuration hashes,
plus tool version, search counts, queue, depth, elapsed time and property
results for each case. Trace logs are retained locally under
`data/oracle-v3-formal/`. Mutant search counts stop at the targeted
violation. [Machine-readable results](oracle-v3-phase4b-formal-2026-12-01.json)
