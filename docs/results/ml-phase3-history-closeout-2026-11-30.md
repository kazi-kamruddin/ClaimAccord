# Hospital-2 history close-out, 30 November 2026

The initial offline gate stopped live execution. Both ordinary cases cleared E4's risk and OOD checks after adding the proposed history. The preregistered near-duplicate returned `REQUEST_EVIDENCE` with all base facts assumed to pass. The expected decision was `PANEL_REVIEW`. The owner then approved the frozen import, and all 186 episodes passed ledger readback.

## Prior live evidence, recorded on 30 November 2026

The earlier sequence-5 upgrade and governance are recorded in the ignored `ml-phase3/claude-defence-readback.log` and `ml-phase3/claude-governance.log`. The active release is `medical-ebm-e4-v1` and the governed policy revision is 1. It pins 180 seconds for payment evidence and the maximum panel cap of 9,007,199,254,740,991 per UTC day. The earlier deployment and cases are historical evidence for this close-out.

The pre-fix request for claim `medical-c8f6519e-36c3-428a-aa67-146d6c2d4fd2` timed out, and the insurer closed it to medical review. The E4 worker had compared the payable to the full bill with equality. Commit `2d5fafe` accepts payable amounts at or below the bill, preserves the use of the full bill for receipt and tariff predicates, and exposes E4 error codes. Its added regression covers a smaller payable and rejects a payable above the bill.

**Correction, 1 December 2026.** The Phase 4 brief described the four pre-import attempts as four OOD flags. The retained ledger readback shows that 3/3 finalized E4 vectors flagged OOD across four pre-import attempts. The fourth timed out before scoring. Blocks 758, 772 and 785 contain the three flagged vectors. Block 745 records the timeout without an E4 vector or an OOD value. The source is the retained `ml-phase3/closeout-final-proof.json` peer readback.

Three earlier requests reached exact quorum and panel review. The underlying claim IDs were `medical-e9a800fc-c278-4406-8cf6-32a202eb52aa`, `medical-4fa75c54-87cb-4d52-9eac-f78abc98e278`, and `medical-1c85cf49-4d5b-4cb5-8e82-2fb2035457c3`. The read-only OOD diagnostic for the last case, request `oracle-8f9956e4-b8e3-4471-b491-092579943ed4`, reproduced integer distance 170,411,438,962,262,917,428,445 against 75,581,657,268,350,910,439,946. The 30 November diagnostic had 24 priors. Its major standardised deviations included provider visit count over 30 days (−7.76), mean provider bill (−6.39), graph provider degree (−5.82), Hawkes intensity (+6.22), Hawkes excitation (+6.07), and provider concentration (+5.84). Source is the ignored `ml-phase3/claude-ood-diagnosis-j2.log`.

## Owner decision after observing the gate, 30 November 2026

The owner accepted the frozen import on the two ordinary-case results. The preregistered near-duplicate remains at 126,666,667 risk units and `REQUEST_EVIDENCE` in the original gate. E4 alone did not send this case to the panel. This single fixture does not measure a miss rate. Phase 2 contains the cohort-level evaluation.

The owner accepted the ordinary-case objective because both fixtures were in distribution and scored below the threshold. Under v3, `REQUEST_EVIDENCE` still requires independent S-D payment in 180 seconds or the claim closes to panel review. The original gate result and history manifest remain sealed. The decision is recorded against both hashes in [owner-decision.json](../../benchmarks/ml-v2/demo-history/owner-decision.json).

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

## Initial stop at the offline gate

During the initial gate run, zero history transactions were submitted. No journey, payout dossier, or five-peer end-state check ran before the owner reviewed the gate. The supervisor initially reported a partial stack with seven core containers and no healthy app, worker or adapter listeners. The tracked demo was stopped, and the supervisor confirmed `STOPPED`.

Imported history would be generator-derived synthetic intake with recorded past billing dates and actual import timestamps. The original 28 episodes are retained. Performance can shift if the input window is allowed to age or a burst of demo claims enters the next day's prior window. Phase 2 evaluation numbers remain results of the synthetic study. The near-duplicate result applies to this one frozen control. It does not measure a general fraud miss rate.

[History provenance manifest](../../benchmarks/ml-v2/demo-history/manifest.json) · [Phase 3 runbook](../ml-v2/PHASE3_RUNBOOK.md)

## Initial offline verification, 30 November 2026

| Gate | Result |
| --- | --- |
| History importer offline tests | 5 passed, 0 failed |
| Worker and frozen ML tests | 94 passed, 0 failed |
| Worker syntax check | Passed |
| Web unit tests | 239 passed across 69 files, 0 failed |
| Web typecheck and lint | Passed |
| Preregistered history gate | Exit 2. The near-duplicate returned `REQUEST_EVIDENCE` instead of `PANEL_REVIEW` |

Test runs used one worker at a time for the memory-limited host. `apps/web/next-env.d.ts` was left as found.

## Live demonstration selection rule

The direct-panel demonstration takes the first injected-positive diagnostic target for generator site `HSP-MLV2-032` in generator-day order on or after day 180. Use its diagnosis code and a fixed synthetic bill of 5,000,000 poisha, 125% of the existing S-B diagnostic ceiling. The tariff breach supplies the high-risk signal under the existing rule. The rule selected `MLV2-DX-032-197-T` (provider drift, day 196, `R51.9`). Selection was fixed before scoring. The live result is a routing demonstration.

## Committed history, 30 November 2026

The retained sequence-5 supervisor reported `HEALTHY` with all five peers, three Oracle workers, seven adapter listeners and the web UI on port 3219. Available host memory was 762 MiB at status and rose before intake started. The system drive had over 19 GiB free.

The first import attempt committed eight episodes before the host write guard stopped it at 690 MiB. The importer waited for submitted transactions to finish. On resumption the host had 1,284 MiB, so the three Oracle workers stayed up. The importer skipped the eight committed IDs and wrote the remaining 178. All 186 commits were valid.

At 23:49:55 Dhaka time, the readback matched all 186 intake IDs, revision hashes and billing-date index keys with the frozen manifest, and matched all 28 retained episodes with the baseline. The 88 populated billing days accounted for 61 episodes in September, 69 in October and 56 in November. The per-day counts and the five peer responses are retained in the ignored `closeout-history-ledger-recheck.json`. All five peers agreed at height 849, head `4ec35304279724dabc6a4ef4682b0cfcafad56c4fcc3852e6b15d046d05059ef`.

| Ordinary fixture replayed on committed history | Risk units | Conformal labels | OOD | Integer distance | Decision |
| --- | ---: | --- | --- | ---: | --- |
| First visit | 28,965,517 | legitimate | no | 41,245,080,398,151,100,559,987 | `REQUEST_EVIDENCE` |
| Returning visit | 142,857,143 | legitimate, fraud | no | 41,963,130,158,800,873,095,905 | `REQUEST_EVIDENCE` |

Both scores were below 170,731,707 and both distances were below 75,581,657,268,350,910,439,946. The replay used the ledger-verified intake at the original billing date and confirmed the two ordinary gate outcomes.

## Browser rehearsal, 30 November to 1 December 2026

The first verified-payment attempt was claim version 1, `medical-515bad74-4134-4a28-97c4-11dc327776e4`. The Hospital billed 3,728,486 poisha and the statement showed payable 2,902,788 poisha. Request `oracle-44c64bdd-8ee7-4ffd-95d4-92cec5ed1265` finalized at 23:54:11.599 Dhaka on 30 November with `REQUEST_EVIDENCE`. Risk was 112,334,802, OOD was off and conformal set 3 included both labels. Invoice, licence, accreditation, tariff and receipt passed. Independent payment was unavailable.

The Bank action returned HTTP 409 at 23:54:15.928. A read-only Bank peer evaluation reproduced the precise refusal, `Bank is not authorized for this policy`. The policy lists `bank-demo`. The retained `bankOfficer` public signing certificate has the Bank officer role and lacks the `subjectId` attribute used by v3. The chaincode therefore compares the certificate identity against `bank-demo` and denies it before S-D publication. No payment was recorded or retried. At 00:00:28.791 Dhaka on 1 December, the insurer closed evidence request `evidence-5516dffe0bb80043b53a3c489cec0e9ade9661d42af4f5762d630db829922ad6` through the browser. Its 180-second window expired at 23:57:11.599 the previous day. The UI showed “Claim version 1 · MEDICAL_REVIEW_REQUIRED” and the ledger recorded `TIMEOUT`.

The first near-duplicate live attempt was claim version 1, `medical-9da9f106-a138-4876-b18b-931166420c6b`. The intake used `R51.9`, a bill of 2,079,326 poisha, and the specified 13-day earlier visit billed at 2,360,586 poisha. The synthetic customer also had a 29 November Hospital 2 claim. Round 1 `oracle-bd727c7a-b5ce-45be-9274-61e279ab4b9d` finalized at 23:58:05.063 Dhaka on 30 November with direct `PANEL_REVIEW`, risk 611,111,111, OOD off and conformal set 2. This is the live outcome on that customer's history. The frozen offline finding at 126,666,667 has not been re-evaluated.

The Insurer peer read back three distinct subject commitments for each request, with two revealed fact vectors per request that matched each other and the finalized vector byte for byte. The finalized result hashes were `564e53181f30bff453e21ae26ce7184f0bd6097bed1663670adc0df259366a80` and `d652421119398e62988f76cf0ddf12da7e4be382de1b440d6886e36273789b0a` respectively.

The sequence-4 cold-rehearsal claim `medical-c237a24a-849a-4470-9083-ffd91d7e9533` read back at sequence 5, height 889, as `SETTLED` version 1. Settlement `UIV-01a5fb71-SETTLEMENT` and certificate hash `1878c2d3a387e963fec2c86cd1e38e410dde4c431c1b2f40cd62c81d9e88c2dc` matched the original readback. [Sequence-4 evidence](ui-live-verification-2026-11-29.md)

### No-payment panel and corrected appeal, 1 December 2026

At 00:05:11.981 Dhaka, two sealed rejection votes finalized the four-auditor review `review-64182e76-6a13-4d18-aec6-986f9fcfcb57` on claim `medical-515bad74-4134-4a28-97c4-11dc327776e4` version 1. The UI showed “Claim version 1 · REJECTED”.

The Hospital corrected the bill to 3,600,000 poisha in episode revision 2. The customer filed `appeal-532b866d-2d73-47e6-bb85-4a86baa45dc1` with the corrected receipt and accepted a payable of 2,800,000 poisha. v3 request `oracle-90e26450-cea7-42de-84b0-7cdd30157801` finalized at 00:08:13.276 with `REQUEST_EVIDENCE`, risk 112,334,802 and OOD off. The corrected claim's new window expired at 00:11:13.276. The insurer closed it to the panel at 00:12:27.606. Three sealed approvals in review `review-b34b4c04-b6d8-448c-8f0f-aec2f9c77a9a` issued certificate `bd26d087535136c1a2a22fde035f88af5b079e3efc01e721387f35e68e1efdf5` at 00:14:44.270. The UI showed “Claim version 2 · APPROVED”.

The corrected appeal exercised the v3 evidence timeout on version 2. The Bank credential blocked the paid-round branch. The existing `requiresMedicalPanel` predicate includes both active appeals and corrections, and the certificate code refuses an Oracle-only approval for those cases.

The Insurer authorized the panel-approved payout, and the Bank confirmed the settlement at 00:15:14.815 Dhaka. The UI showed “Claim version 2 · SETTLED”. The exported dossier passed `tools/verify-dossier --require-readback` against an independent Insurer peer read at height 954. The verifier matched the version-3 certificate and reported four missing optional sections. Neither receipt was included in an evidence batch, and the third commitment in each Oracle round remained unopened after two matching reveals satisfied quorum.

### Direct-panel and no-payment demonstrations, 1 December 2026

The second near-duplicate rehearsal used a newly onboarded customer with active diagnostic coverage. The browser checked that this customer had no prior Hospital 2 claim or episode before saving the specified 13-day earlier visit. The first premium settled through the demo OTP flow. The exact live near-duplicate returned the same risk and routing as the frozen offline recording. Its independent payment window opened and no Bank confirmation was attempted.

| Demonstration, all claim version 1 and Oracle round 1 | Claim | Request | Dhaka finalization | Risk units | OOD | Decision |
| --- | --- | --- | --- | ---: | --- | --- |
| Preselected tariff breach, 5,000,000 poisha, `R51.9` | `medical-92277c7f-1fe7-4f1d-a0e2-3b908a068cb4` | `oracle-61328ff6-c822-4181-8ff0-bd1197bbfabc` | 00:24:07.319 | 222,222,222 | yes | `PANEL_REVIEW` |
| Fresh-customer near-duplicate, 2,079,326 poisha, `R51.9` | `medical-9a26c6cb-0ca7-47ae-a8a2-7813e9f1103a` | `oracle-89aef615-0793-4657-980e-7dab58307db3` | 00:26:03.213 | 126,666,667 | no | `REQUEST_EVIDENCE` |
| No-payment repeat, 3,500,000 poisha, `M54.5` | `medical-7ff4f0a8-4ddc-4b97-9294-e3364bfaeec2` | `oracle-65899449-c448-45c3-827e-dbed3c4cd805` | 00:21:30.903 | 112,334,802 | no | `REQUEST_EVIDENCE` |
| No-payment repeat, 2,631,334 poisha, `R10.9` | `medical-a0571da9-b75e-481a-999e-aae7a82ab79f` | `oracle-9365a9ae-35ef-4469-886c-a2deb68847b0` | 00:25:08.927 | 142,857,143 | no | `REQUEST_EVIDENCE` |

The tariff-breach case had a matching receipt and the `FAR_ABOVE` tariff band. All four requests recorded three commitments and two reveals. The two no-payment repeats used different customers, bills and diagnoses.

The browser closed the 3,500,000-poisha repeat at 00:27:27.418 Dhaka, after the evidence deadline of 00:24:30.903. It closed the exact near-duplicate at 00:31:57.398, after its deadline of 00:29:03.213, and the 2,631,334-poisha repeat at 00:33:02.060, after its deadline of 00:28:08.927. Each child request recorded `TIMEOUT`, and the UI showed “Claim version 1 · MEDICAL_REVIEW_REQUIRED”.

The exact near-duplicate received two rejection votes in `review-d473bafa-7b8c-48ac-84f0-6660f40e1555` at 00:40:20.728 Dhaka. The tariff-breach case received two rejection votes in `review-e2aeaf88-434a-4492-9942-00ff1d15eb24` at 00:41:28.807. Both UI cases showed “Claim version 1 · REJECTED”.

### Four retained claims, 1 December 2026

| Historical claim, version 1 | Panel | Final UI state | Dhaka ledger time |
| --- | --- | --- | --- |
| Pre-fix Oracle timeout `medical-c8f6519e-36c3-428a-aa67-146d6c2d4fd2` | `review-45cc1ce0-d496-45dc-8636-0150dca2e089` | `SETTLED`, three approvals | 00:31:53.222 |
| Same-day duplicate `medical-e9a800fc-c278-4406-8cf6-32a202eb52aa` | `review-691e694c-38ba-4b1d-9080-580e1c253cae` | `REJECTED`, two rejection votes | 00:35:10.289 |
| Pre-import OOD referral `medical-4fa75c54-87cb-4d52-9eac-f78abc98e278` | `review-0d8e95bd-dd61-4f94-aa69-6701d483cdd6` | `SETTLED`, three approvals | 00:36:30.011 |
| Pre-import OOD referral `medical-1c85cf49-4d5b-4cb5-8e82-2fb2035457c3` | `review-92f36332-7260-4c58-ab9b-017c1fd92ebd` | `REJECTED`, two rejection votes | 00:37:37.337 |

The previously used near-duplicate customer also received two rejection votes in `review-39a9614e-74f2-4476-9e12-98cbb3b4bd64` at 00:38:44.281 Dhaka. The first duplicate-sensitive attempt showed direct routing. The controlled live recreation used the fresh-customer history and demonstrated the independent evidence window.

### Final readback, 1 December 2026

Both no-payment repeats reached `REJECTED` with two sealed rejection votes after their evidence windows closed. The 3,500,000-poisha case closed in `review-db42c7d5-3395-4b09-99f3-73f4cb5aae49` at 00:42:36.938 Dhaka. The 2,631,334-poisha case closed in `review-78b91bca-749c-4fd0-ac67-25ab6b90354e` at 00:43:45.320. The browser recovered the interrupted reviews after their prior preparation or voting windows expired. The memory floor remained 700 MiB.

| Live case | Oracle round 1 final block | S-A / S-B / S-C feed versions | Evidence timeout block | Terminal claim block |
| --- | ---: | --- | ---: | ---: |
| Initial verified-payment attempt | 861 | 5 / 1 / 5 | 876 | Subsequent corrected version below |
| Previous-customer near-duplicate | 875 | 6 / 1 / 6 | — | 1165 |
| Corrected appeal, version 2 | 908 | 7 / 1 / 7 | 922 | 953 |
| Preselected tariff breach | 991 | 10 / 1 / 9 | — | 1209 |
| Fresh-customer near-duplicate | 1006 | 11 / 1 / 11 | 1067 | 1187 |
| 3,500,000-poisha repeat | 983 | 9 / 1 / 8 | 1007 | 1231 |
| 2,631,334-poisha repeat | 999 | 11 / 1 / 10 | 1073 | 1253 |

All seven new first-round decisions had three distinct subject commitments and two revealed vectors that matched byte for byte. All ten rehearsal claims reached terminal states, three settled and seven rejected. The four retained claims finished in blocks 1066, 1099, 1123 and 1144 in the table order above. The ignored `closeout-final-proof.json` ties request and claim states to transaction IDs, block numbers, source versions and final commit times.

At 00:44:25 Dhaka, all five peers agreed at height 1254 with head `6b1f1f32ef1f6eb457708abd2e7f358c4f7364cfef7dd440eb644b6a7a77f641`. The fresh sequence-4 browser dossier also passed independent readback at height 1254 against its original certificate hash. Its missing optional sections were the receipt batch proof and one unopened Oracle commitment.

The supervisor confirmed `STOPPED`, zero adapter listeners and no web or worker processes. All six retained orderer and peer volumes were present. The browser runs used one demo stack and the original chaincode, model, threshold and policy.

At this checkpoint, the paid S-D round, automatic approval and two verified-payment repetitions were blocked by the Bank certificate scope. The continuation below records the new enrollment and the later paid rehearsals. The exact near-duplicate timeout, direct tariff panel, and panel-settled version-2 appeal are separate live routing demonstrations from the Phase 2 synthetic evaluation.

### Final offline verification, 1 December 2026

The browser and ledger checks finished before the supervisor shut down the stack. Unit tests ran against the stopped stack to free memory.

| Check | Passed | Failed |
| --- | ---: | ---: |
| History importer | 6 | 0 |
| Oracle worker and frozen ML | 94 | 0 |
| Source adapters | 11 | 0 |
| Dossier verifier | 19 | 0 |
| Web unit tests, 69 files | 239 | 0 |

Worker syntax, web typecheck and web lint passed. The run left `apps/web/next-env.d.ts` clean.

## Paid S-D continuation, 1 December 2026

The retained Bank CA issued a separate `bankPaymentOfficer` certificate with `role=bankOfficer` and `subjectId=bank-demo`. Its public certificate verified against the retained Bank CA. The original Bank registrar, administrator and officer files matched their pre-enrollment fingerprints. The local S-D publisher now selects the dedicated enrollment. Ledger readback confirmed that it signed all three second-round starts and that the original Bank signer confirmed all three settlements.

The pinned history top-up added two benign episodes billed on 30 November. The browser rehearsals used three distinct eligible customers with 30 November service dates. The S-D publisher recorded payment on 30 November UTC while the journeys ran on 1 December Dhaka time. Initial attempts were interrupted by low memory and browser failures. Ledger checks showed that those attempts added no intake or claim. The successful runs used the original chaincode service and all five peers with the 700 MiB business write floor in effect.

| Claim, version 1 | Diagnosis / bill in poisha | E4 risk | Round 1 final block | S-D feed / round 2 start block | `AUTO_APPROVE` block and Dhaka time | Settlement block / poisha |
| --- | --- | ---: | ---: | --- | --- | --- |
| `medical-fe4df5e6-3402-4146-a81f-7259f653f7fa` | `M54.5` / 3,728,486 | 112,334,802 | 1278 | 1 / 1280 | 1285 at 01:30:09.469 | 1317 / 2,902,788 |
| `medical-91f9878e-1bc4-4147-ac97-19c2a70bf538` | `R10.9` / 2,631,334 | 142,857,143 | 1293 | 2 / 1295 | 1300 at 01:31:18.206 | 1319 / 2,025,067 |
| `medical-289824ff-29f5-441d-91e3-9dd36c16b4ba` | `R51.9` / 2,079,326 | 126,666,667 | 1308 | 3 / 1310 | 1315 at 01:32:06.101 | 1321 / 1,583,460 |

Each first round returned `REQUEST_EVIDENCE` with OOD off. The Bank UI started all three second rounds within six seconds of the respective evidence windows opening. In each second round, `paymentOccurred` passed against the signed S-D feed and the Oracle approved within 22 seconds of the window opening. Every round recorded three distinct subject commitments and two byte-identical revealed vectors. All three version-3 approval certificates use `ORACLE_AUTO`. The chaincode package, E4 artifact, 170,731,707 threshold and rules were retained.

All three browser dossiers passed `--require-readback` against independent Insurer peer reads. Each identified its receipt batch proof and one unopened commitment per round as missing optional sections. Ignored evidence includes `closeout-paid-proof.json`, the three browser exports and the separate peer readbacks. The five peers agreed at height 1322, head `74ef85292a118d65cf0476df1d23cb41c0e2454e617c3c0801b593131b46727e`. The supervisor reported `STOPPED` and all six ledger volumes were present. All 13 Gateway and source-adapter tests passed.
