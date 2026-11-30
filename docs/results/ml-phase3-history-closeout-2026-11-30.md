# Hospital-2 history close-out, 30 November 2026

The offline gate failed. Both ordinary cases cleared E4's risk and OOD checks after adding the proposed history. The preregistered near-duplicate returned `REQUEST_EVIDENCE` with all base facts assumed to pass. The expected decision was `PANEL_REVIEW`. Live execution stopped before the history import or any new claim.

## Prior live evidence, recorded on 30 November 2026

The earlier sequence-5 upgrade and governance are recorded in the ignored `ml-phase3/claude-defence-readback.log` and `ml-phase3/claude-governance.log`. The active release is `medical-ebm-e4-v1` and the governed policy revision is 1. It pins 180 seconds for payment evidence and the maximum panel cap of 9,007,199,254,740,991 per UTC day. The earlier deployment and cases are historical evidence for this close-out.

The pre-fix request for claim `medical-c8f6519e-36c3-428a-aa67-146d6c2d4fd2` timed out, and the insurer closed it to medical review. The E4 worker had compared the payable to the full bill with equality. Commit `2d5fafe` accepts payable amounts at or below the bill, preserves the use of the full bill for receipt and tariff predicates, and exposes E4 error codes. Its added regression covers a smaller payable and rejects a payable above the bill.

Three earlier requests reached exact quorum and panel review. The underlying claim IDs were `medical-e9a800fc-c278-4406-8cf6-32a202eb52aa`, `medical-4fa75c54-87cb-4d52-9eac-f78abc98e278`, and `medical-1c85cf49-4d5b-4cb5-8e82-2fb2035457c3`. The read-only OOD diagnostic for the last case, request `oracle-8f9956e4-b8e3-4471-b491-092579943ed4`, reproduced integer distance 170,411,438,962,262,917,428,445 against 75,581,657,268,350,910,439,946. The 30 November diagnostic had 24 priors. Its major standardised deviations included provider visit count over 30 days (−7.76), mean provider bill (−6.39), graph provider degree (−5.82), Hawkes intensity (+6.22), Hawkes excitation (+6.07), and provider concentration (+5.84). Source is the ignored `ml-phase3/claude-ood-diagnosis-j2.log`.

## Frozen inputs and method

The read-only snapshot at 23:19:49 Dhaka time captured defence height 786, head `da3868f81279c72f20e76aab285b659b4ce409cf2c725011f22181d39326a1dc`, and all 28 hospital-2 episodes. There were 27 revision dossier proofs. The unclaimed episode's billing date, 22 November, was recovered from its public index at block 652, transaction `523065a16e10f86f704aa8761ba0b8585b5a8d38d1c2de3d7191d795286d0fc4`. The replay takes its diagnosis as blank from the supplied baseline. The dossier proofs verified blank codes and billing dates equal to discharge dates for the other 27 episodes. No direct private-store access was needed.

The manifest was written at 23:25:49 Dhaka time before the gate measured any score. It records the first hospital with generator bands `BANDS[1]` in the calibration-site template, using the distinct seed `demo-history-hospital-2-v1` and the generator's original 834-day case stream. The initial import window spans 1 September–29 November 2026. Filtering only the originating benign families leaves 186 proposed episodes, 149 diagnostic and 37 inpatient. Existing episodes remain in the replay. New history is unlinked, with stable hospital-local patient references. The returning fixture models one earlier linked visit in both contexts, with that linkage applied to its selected history row only inside the replay. The near-duplicate uses a non-overlapping 13-day prior from the generator; it does not trigger the chaincode's overlapping-episode rule.

- Manifest SHA-256 `a5582f211e9d28ff7c3cd3ff37fbe718abad87b8fe2d449b863c2c540895e1e9`.
- Canonical history row SHA-256 `6d5264cc41e45f772d2b6a8c0d08ffebc8d42f7275b4c3b3efcdffa6d2335537`.
- Generator source SHA-256 `656bba9a730acfd49d9f622daff1653dcd1e00823b5173a6f7462e84056c1c70`.
- Frozen evaluator identity `51695fae7d7f026a3c096f35217c1037a041d368b126fd8181b060bc13f68e83`, EBM artifact `a4fe03bf8a32af3a65f8cc1bbebff5dba69b359d15467b39f624c422f08bea85`.
- Risk threshold `170731707`, OOD threshold `75581657268350910439946`.

## Offline measurement at 23:26:07 Dhaka time, height 786

The gate runs `inferE4` and `decideV3` with passing A–C facts and independent payment unavailable. The input rows and the resulting decisions are synthetic. There are no live request or source-feed IDs for the measurements. The case IDs are `first-visit-MLV2-DX-032-191-T-2026-11-30`, `returning-visit-MLV2-DX-032-183-T-2026-11-30`, and `near-duplicate-MLV2-DX-032-229-T-2026-11-30`.

| Frozen case | Context | Risk units | Conformal labels | OOD | Integer distance | Decision |
| --- | --- | ---: | --- | --- | ---: | --- |
| First visit | 28-episode baseline | 47,703,180 | legitimate, fraud | yes | 171,947,073,964,720,273,337,405 | `PANEL_REVIEW` |
| First visit | With proposed history | 28,965,517 | legitimate | no | 41,245,080,398,151,100,559,987 | `REQUEST_EVIDENCE` |
| Returning visit | 28-episode baseline | 245,762,712 | fraud | yes | 165,855,693,286,773,350,401,321 | `PANEL_REVIEW` |
| Returning visit | With proposed history | 142,857,143 | legitimate, fraud | no | 41,963,130,158,800,873,095,905 | `REQUEST_EVIDENCE` |
| Near-duplicate | 28-episode baseline | 222,222,222 | fraud | yes | 161,096,819,798,005,149,926,109 | `PANEL_REVIEW` |
| Near-duplicate | With proposed history | 126,666,667 | legitimate, fraud | no | 41,713,785,866,192,101,462,916 | `REQUEST_EVIDENCE` |

The table below ranks the ten largest signed contributions by absolute value in each seeded case. Units are the evaluator's integer squared distance. The diagnostic reconstruction was checked against the actual `inferE4` result and the signed terms sum to the exact reported distance.

| Rank | First visit | Returning visit | Near-duplicate |
| ---: | --- | --- | --- |
| 1 | `temporal_provider7` (+2.4555e+22) | `temporal_provider7` (+2.4588e+22) | `temporal_provider7` (+2.4111e+22) |
| 2 | `history_provider_mean_bill` (+8.7534e+21) | `history_provider_mean_bill` (+8.8521e+21) | `history_provider_mean_bill` (+8.6303e+21) |
| 3 | `graph_provider_degree` (+3.0215e+21) | `graph_provider_degree` (+2.9410e+21) | `graph_provider_degree` (+3.2838e+21) |
| 4 | `temporal_hawkes_excitation` (+2.4220e+21) | `history_provider30` (-2.4734e+21) | `temporal_hawkes_excitation` (+2.5944e+21) |
| 5 | `history_provider30` (-2.4050e+21) | `temporal_hawkes_excitation` (+2.4327e+21) | `history_provider30` (-2.2875e+21) |
| 6 | `temporal_hawkes_intensity` (+2.0056e+21) | `temporal_hawkes_intensity` (+2.0170e+21) | `temporal_hawkes_intensity` (+2.1766e+21) |
| 7 | `bill_to_expected_max` (+1.6129e+21) | `graph_patient_degree` (+1.1276e+21) | `graph_patient_degree` (+1.0789e+21) |
| 8 | `graph_patient_degree` (+1.4046e+21) | `graph_birank_provider` (+9.3054e+20) | `graph_birank_provider` (+9.3386e+20) |
| 9 | `graph_provider_hhi` (-2.7118e+20) | `history_similar` (+8.2356e+20) | `history_similar` (+8.4433e+20) |
| 10 | `graph_birank_patient` (+2.3740e+20) | `graph_edge_repeat_share` (+4.0658e+20) | `graph_provider_hhi` (-4.2152e+20) |

The next-day sweep tested zero through ten additional same-day diagnostic claims beyond the observed baseline and included the fixed top-up stream. Both ordinary cases remained in distribution and eligible to request evidence at every tested count. At ten additional claims, distances were 70,375,782,550,761,705,589,744 and 70,913,484,905,021,592,349,745. Ten is the highest tested count, with a two-case sample and one date. This is exploratory rehearsal guidance under the tested context, not a capacity setting or a maximum.

## Live execution and limitations

Zero history transactions were submitted. No journey, payout dossier, or new five-peer end-state check ran after the failed gate. The supervisor initially reported a partial stack with seven core containers and no healthy app, worker or adapter listeners. The tracked demo was stopped, and the supervisor confirmed `STOPPED`.

Imported history would be generator-derived synthetic intake with recorded past billing dates and actual import timestamps. The original 28 episodes are retained. Performance can shift if the input window is allowed to age or a burst of demo claims enters the next day's prior window. Phase 2 evaluation numbers remain results of the synthetic study. The near-duplicate result applies to this one frozen control. It does not measure a general fraud miss rate.

[History provenance manifest](../../benchmarks/ml-v2/demo-history/manifest.json) · [Phase 3 runbook](../ml-v2/PHASE3_RUNBOOK.md)

## Close-out verification

| Gate | Result |
| --- | --- |
| History importer offline tests | 5 passed, 0 failed |
| Worker and frozen ML tests | 94 passed, 0 failed |
| Worker syntax check | Passed |
| Web unit tests | 239 passed across 69 files, 0 failed |
| Web typecheck and lint | Passed |
| Preregistered history gate | Exit 2. The near-duplicate returned `REQUEST_EVIDENCE` instead of `PANEL_REVIEW` |

Test runs used one worker at a time for the memory-limited host. `apps/web/next-env.d.ts` was left as found.
