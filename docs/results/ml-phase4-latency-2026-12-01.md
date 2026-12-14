# Oracle v3 LevelDB latency

1 December 2026, Asia/Dhaka. The retained `insurance-dev-lite-190` demonstration uses Fabric LevelDB, CCaaS chaincode `1.10.0-ml` at sequence 5, and the E4 evaluator `medical-ebm-e4-v1` with SHA-256 `51695fae7d7f026a3c096f35217c1037a041d368b126fd8181b060bc13f68e83`. The package SHA-256 is `ec8b643592768a4d64e266c5bed7b77d848aea2840911797b84681bdf9d2baa9`. The host is one Windows/WSL laptop with an AMD Ryzen 5 5600H and 8 GB installed RAM. The E4 threshold is 170,731,707 risk units. The deployment configuration and on-disk archive are documented in the retained profile. [Retained profile](../../scripts/profiles/dev-lite-190.json)

## Method

The fixed one-day cohort targets eight paid journeys and two timeouts, the authorized alternative within the 10-measurement-claim budget. The sequence uses the first ten benign diagnostic generator fixtures pinned in the Hospital 2 manifest. Cases 3 and 8 are assigned to the no-payment group before scoring. Each case uses a distinct synthetic account, cover in force, and one episode during that account's measurement period. Bills and diagnosis codes are taken from the manifest. The earlier hospital history is topped up from its original seed before claim activity. [History manifest](../../benchmarks/ml-v2/demo-history/manifest.json)

The harness uses the same HTTP signup, Bank linkage, premium, intake, encrypted receipt, Oracle and payment paths as the UI. Timeout and settlement calls use the same Gateway transactions and role identities as the UI. The worker, web and S-D publisher emit elapsed transaction times. The measurement harness also times Gateway calls directly where applicable. Commit receipts are correlated by transaction ID and checked against validation codes in the Insurer peer's blocks. Percentiles use nearest rank over valid observations. The chaincode verifies v3 evidence on each accepted reveal. The quorum-closing reveal also finalizes the request. The standalone [S1 Go benchmarks](ml-phase4-go-verification-2026-12-01.md) measure the verifier without Fabric or protocol waits.

Round 1 DEMO permits 15 seconds for commits and another 30 seconds for reveals. Round 2 sets its commit window to the lesser of 15 seconds and half the remaining evidence window. The reveal deadline stays at the end of the original 180-second evidence window. The all-three-committed guard and exact quorum can advance the protocol before a deadline. A deliberately withheld payment waits until the 180-second deadline. These policy intervals and journey wall times are separate from transaction and computation cost. [DEMO timing](../../chaincode/insurance-contract/src/medical_timing.go#L24) · [Round 2 deadlines](../../chaincode/insurance-contract/src/oracle_v3.go#L261)

## Observed results

The initial five-peer height was **1322**, head `74ef85292a118d65cf0476df1d23cb41c0e2454e617c3c0801b593131b46727e`. The pinned Hospital 2 top-up read back **188** expected episodes, including 2 on 2026-11-30, and committed 0 new episodes. Hospital 2 had 227 episodes in total at the pre-measurement readback. The final five peers agreed at height **1531**, head `3020f62bdfd48fcc14a7d9eef7733c486ea5408e19429557b0571de54a07d93f`.

The harness started **9** cases. Five received independent Bank confirmation, reached `AUTO_APPROVE` and settled. Two reached the panel after a payment timeout. Two went directly to the panel after scoring exactly 170,731,707. OOD was off for all nine. The two threshold referrals are outcomes in the original cohort.

Startup health reported 308 MiB available. Writes waited for recovery, and the ledger preflight ran at 939 MiB. During the cohort the write guard paused twice, at 695 MiB and 688 MiB. Both pauses cleared at the first 60-second recheck, at 741 MiB and 802 MiB. The reduced cohort stopped after achieving five paid journeys and two timeouts, leaving fixture 10 unused. The journey client recorded no HTTP or direct-Gateway write refusal.

| Case | Assigned route | Claim ID | Round 1 / round 2 request ID | E4 risk / OOD | Round 1 blocks | Round 2 blocks | Outcome / settlement block |
| ---: | --- | --- | --- | ---: | --- | --- | --- |
| 1 | paid | `medical-bf727a3a-b83d-4285-a8e0-70abe7d3d8da` | `oracle-14c7e47c-e54f-4b4e-9800-6b0a2a70e1e7` / `evidence-c7fc88093ecada7fcd88c9a5fe648ce680ef140ef56bfe4f013a33bdcc0c9611` | 28,965,517 / 0 | 1334 → 1339 | 1341 → 1346 | Settled / 1348 |
| 2 | paid | `medical-03d021c8-9030-45b2-87b4-e9aaec146cd2` | `oracle-728d683c-1968-40a3-97ca-1364358c387f` / `—` | 170,731,707 / 0 | 1361 → 1366 | — → — | Risk or OOD → panel / — |
| 3 | timeout | `medical-397d1d2f-d2ab-433b-b378-f4cfadf65581` | `oracle-e33965ea-e508-4acb-83fc-e1d36daae6a2` / `evidence-2ea45e871b338114ad55ac833720d6f3799651f9a817515f686ea7d050b9dbd5` | 112,334,802 / 0 | 1379 → 1384 | — → 1385 | Payment withheld → panel / — |
| 4 | paid | `medical-5349b952-93dd-44a8-934a-30027090ac06` | `oracle-44405024-3448-4513-946a-f17e01881415` / `evidence-5187051ce93919c925cefa357ef7c885922cab97bf4f429ebe3d639acf9d8354` | 47,703,180 / 0 | 1398 → 1403 | 1405 → 1410 | Settled / 1412 |
| 5 | paid | `medical-d9d527d7-6f49-4294-8b1a-a7c5d7a72172` | `oracle-cdc0cba8-f23d-48ac-83d3-d3dee7d41c31` / `evidence-b6897ef9a747fb651df1a3f110a52b4e46bc82922ca57bb0ceae341956ced8df` | 43,154,762 / 0 | 1425 → 1430 | 1432 → 1437 | Settled / 1439 |
| 6 | paid | `medical-f479596b-c631-42e5-b6b2-b840cf2a6e92` | `oracle-f21adada-4f6e-423e-a4b9-122aeb99ea98` / `evidence-26b8f0a7a43ecd127195cda19aa10544c90948dc49d6d51c6e0b3d05df2681f9` | 28,965,517 / 0 | 1452 → 1457 | 1459 → 1464 | Settled / 1466 |
| 7 | paid | `medical-6a265d40-9c81-40f9-998b-41932988fd3d` | `oracle-96d5bf37-f5fe-490c-9dbf-4f0592a46b95` / `—` | 170,731,707 / 0 | 1479 → 1484 | — → — | Risk or OOD → panel / — |
| 8 | timeout | `medical-9ec78cc4-41b4-4939-868b-179f926d76fa` | `oracle-379a97bc-14f7-4d4d-ba7d-e1ff46b028ec` / `evidence-2854ba06046081a4e0a647c90c8be96571f41e520186cdf2fe52d38803016e16` | 28,965,517 / 0 | 1497 → 1502 | — → 1503 | Payment withheld → panel / — |
| 9 | paid | `medical-5c64b3ec-ca87-475e-997f-5d49d8eb6ad0` | `oracle-506a4a05-6d49-4d19-ba10-beb201390c76` / `evidence-74d44b3cfaf7df91a474c160b89ee8c978bc503eae7350d1f099077edee9aac8` | 47,703,180 / 0 | 1516 → 1521 | 1523 → 1528 | Settled / 1530 |

## Transaction and journey timing

The transaction table uses 101 valid proposal-to-observed-commit receipts. Worker logs also recorded 84 Fabric validation-code-11 attempts attributed to these request IDs. Round 1 recorded 27 invalid commitments and 27 invalid reveals, and round 2 recorded 15 of each. These attempts remain in the raw NDJSON and are excluded from valid transaction percentiles. All timings are in milliseconds.

| Transaction or observed interval | n | Min | p50 | p95 | Max |
| --- | ---: | ---: | ---: | ---: | ---: |
| Round 1 commit | 27 | 2,086 | 2,128 | 2,154 | 2,163 |
| Round 1 non-final reveal | 9 | 2,186 | 2,212 | 2,281 | 2,281 |
| RequestPublishedMedicalOracleVerification | 9 | 2,226 | 2,267 | 2,365 | 2,365 |
| Round 1 final reveal (includes S1) | 9 | 2,211 | 2,237 | 2,286 | 2,286 |
| Request commit observed to REQUEST_EVIDENCE commit observed | 7 | 15,189 | 15,381 | 15,756 | 15,756 |
| Round 2 commit | 15 | 2,107 | 2,126 | 2,188 | 2,188 |
| Round 2 non-final reveal | 5 | 2,195 | 2,209 | 2,281 | 2,281 |
| StartMedicalEvidenceRound | 5 | 2,110 | 2,159 | 2,177 | 2,177 |
| Round 2 final reveal (includes S1) | 5 | 2,227 | 2,237 | 2,246 | 2,246 |
| S-D AnchorSourceFeed | 5 | 2,113 | 2,149 | 2,161 | 2,161 |
| Bank round start commit observed to AUTO_APPROVE commit observed | 5 | 15,150 | 15,257 | 15,741 | 15,741 |
| AuthorizeSettlement | 5 | 2,200 | 2,209 | 2,246 | 2,246 |
| ConfirmSettlement | 5 | 2,255 | 2,258 | 2,338 | 2,338 |
| FinalizeOracleTimeout | 2 | 2,222 | 2,222 | 2,230 | 2,230 |
| Evidence window open commit observed to timeout commit observed | 2 | 180,390 | 180,390 | 180,413 | 180,413 |
| Evidence deadline to timeout commit observed | 2 | 2,639 | 2,639 | 2,642 | 2,642 |

The request interval starts at observed request commit. The Bank interval starts at observed round-two start commit. The evidence-timeout interval starts at observed round-one finalization, and the deadline interval starts at the scheduled ledger deadline. The intervals contain scheduling and protocol waits. The proposal-to-commit samples use client monotonic clocks.

The supervisor reported `STOPPED` after the final five-peer readback. The same six ledger volumes were present before and after the run.

## Raw evidence

Local files under the ignored `.project-context/implementation/ml-phase4/` directory.

| File | SHA-256 |
| --- | --- |
| `cohort.json` | `2621723fc8a442d5e7d1aee41087bf6a10a154f80332e1a88932c3b4ae7b8655` |
| `history-top-up.log` | `fd249374e384996be6fe9cc73f6ae462965b07ded82e844ac68c6604e8a7854a` |
| `live.ndjson` | `00b13ca45c23afdf92f539cfce024005b003e3561b2820b2f71a951916b2febf` |
| `live-transactions.ndjson` | `08ed702d7c2b52fbf1670581e7fbd9d29bdca815146fc64c64ae5fee106905a7` |
| `live-evidence.json` | `4ea1e5dd31a6f1cdbfc9dffedfad0629c7ecd5902cb125ab281b5aa78f93887a` |
| `status-final.txt` | `4b273136cbdc15a6a4a9456cf6f8a0c0970cc173d885228062e3bca516ec0eac` |
| `volumes-final.txt` | `147ff9e1a842adfaed6c7984c9d7e727c2b51d7708b662146180af1f7ba7c73c` |

The raw transaction journal carries commit status or refusal for each observed worker attempt and valid block numbers for matched receipts. Synthetic enrollment values and document passphrases are excluded from the timing artifacts.
