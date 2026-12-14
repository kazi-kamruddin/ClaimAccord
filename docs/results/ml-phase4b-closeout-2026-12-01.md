# Phase 4b signed evidence content validation

1 December 2026, Asia/Dhaka. Fabric checkout `overhaul`, retained LevelDB ledger `insurance-dev-lite-190`. Phase 4's signed-licence result motivated content validation for four public source predicates.

## Source changes

- New E4 requests and their evidence children carry `predicateVersion: 1`. Historical requests and children retain their pinned envelope-only verification. E4 identity, model statistics, threshold, policy and exact 2-of-3 quorum remain pinned.
- The Go verifier checks the exact canonical public S-B and S-D payloads against their signed commitments. It evaluates licence validity, accreditation, tariff against the private episode bill, and Bank payment against the current claim amount and time window. Invoice and receipt bodies remain private. The publisher and workers disclose the four public record types only where the protocol uses them.
- An exact quorum over a mismatching public predicate closes to `PANEL_REVIEW` with `V3_PREDICATE_MISMATCH`. The effective request decision and the original committed verdicts remain available for audit. The dossier verifier accepts both versions and checks the signed bodies for new automatic approvals.

[Design and compatibility](../ml-v2/PHASE3_DESIGN.md) · [Worker and chaincode scope](../../formal/oracle-v3/README.md)

## Corrections to the brief

| Brief wording | Checked behavior | Source |
| --- | --- | --- |
| Tariff PASS implies the amount is in-band | A correctly derived out-of-band class remains a normal panel route. The worker's tariff fact PASS establishes a valid tariff source. The separate band gate controls automatic approval. | [Worker tariff facts](../../services/oracle-worker/src/v2/evidence-policy.mjs#L62), [Go routing](../../chaincode/insurance-contract/src/oracle_v3.go) |
| Licence validity window | The service date uses `validFrom <= serviceDate < validUntil`. Accreditation and tariff retain their existing regulator date selection too. | [Worker effective dates](../../services/oracle-worker/src/v2/evidence-policy.mjs#L8), [Go predicate checks](../../chaincode/insurance-contract/src/oracle_v3_predicate.go) |
| Any contradictory public payload routes to the panel | Admissible mismatches route to the panel after exact quorum. A body shaped like private or unknown content is rejected before reveal persistence. A temporarily unreadable private episode aborts endorsement. | [Go reveal and quorum](../../chaincode/insurance-contract/src/oracle_v2.go), [Public field allowlist](../../chaincode/insurance-contract/src/oracle_v3_predicate.go) |
| Defence sequence 6 and the next sequence on `insurance-scratch-seq5` | The scratch channel name retains `seq5` from its original rehearsal. Its measured starting sequence was 1, so the rehearsal target was sequence 2. The defence ledger started at 5. | Ignored `preflight-heads.json`, [defence profile](../../scripts/profiles/dev-lite-190.json) |
| The worker suite baseline is 94 | The baseline tests still pass alongside two additional tests. The full worker run passed 96 tests. | [E4 worker tests](../../services/oracle-worker/test/e4-worker.test.mjs), [Gateway tests](../../services/oracle-worker/test/guarded-gateway.test.mjs), ignored `worker-tests.log` |

## Verification and deployment evidence

The pinned Go suite recorded 117 top-level tests and 55 subtests across both packages, with gofmt and vet passing. The scoped signed-body tests passed alongside the five-repeat benchmark. Worker 96/96, adapters 13/13, dossier verifier 24/24, web 239/239 across 69 files, history 6/6, generator 9/9 and launcher 4/4 passed. Worker syntax, frozen XGBoost identity, web typecheck and web lint passed. The E4 runtime verified its archived inputs and returned identity `51695fae7d7f026a3c096f35217c1037a041d368b126fd8181b060bc13f68e83` and threshold 170,731,707.

TLC produced all 21 expected outcomes. The baseline passed over 126,415 distinct states, the strengthened signed-licence check passed over 6,140 states and all four semantic checks passed over 66,135 states. All 13 mutants hit their intended invariant. The historical unversioned licence case still produces its expected counterexample. Oracle V2 and the three existing certificate configurations passed unchanged. [Formal report](oracle-v3-phase4b-formal-2026-12-01.md) · [Machine-readable run](oracle-v3-phase4b-formal-2026-12-01.json)

### S1 verification cost

The in-memory Go benchmark ran on 1 December 2026 under Go 1.26.11 linux/amd64 in the WSL Docker runner on one Ryzen 5 5600H CPU quota with 512 MiB. Each case used five one-second repetitions. Paired rows use the same signed fixture and Merkle path sizes. Predicate version 1 additionally parses and hashes the public bodies, checks their content, and reads the episode once for regulator predicates.

| Case | Iterations | Median ns/op | Min–max ns/op | Median B/op | Median allocs/op |
| --- | ---: | ---: | ---: | ---: | ---: |
| Ed25519 envelope | 119,210 | 50,153 | 49,587–50,436 | 704 | 11 |
| Merkle, 31 leaves | 137,492 | 43,670 | 42,598–45,184 | 24,010 | 425 |
| Merkle, 834 leaves | 90,305 | 66,815 | 63,828–68,243 | 37,660 | 620 |
| Merkle, 10,000 leaves | 70,444 | 84,615 | 83,486–87,321 | 48,701 | 780 |
| Private invoice binding | 730,650 | 8,270 | 7,768–8,419 | 3,952 | 94 |
| Payment binding | 932,863 | 6,259 | 6,006–6,771 | 3,296 | 82 |
| Paired round 1, historical | 4,352 | 1,395,462 | 1,356,715–1,481,135 | 471,536 | 9,716 |
| Paired round 1, version 1 | 3,854 | 1,544,161 | 1,497,910–1,554,279 | 525,697 | 11,347 |
| Paired round 2, historical | 3,701 | 1,658,808 | 1,624,481–1,799,442 | 568,875 | 11,441 |
| Paired round 2, version 1 | 3,269 | 1,834,461 | 1,827,740–1,852,800 | 658,378 | 13,742 |

The median delta was **+148,699 ns/op (+10.66%)** for round 1 and **+175,653 ns/op (+10.59%)** for round 2. These are combined verifier costs over an in-memory test ledger. Fabric endorsement, ordering and waiting are outside the measured boundary. The ignored `ml-phase4b/go-bench.log` SHA-256 is `29c29ef5323dd12d8273c972185a9393e5ed65688113bc0fe37e4cae6b517164`. [Benchmark source](../../chaincode/insurance-contract/src/oracle_v3_benchmark_test.go)

### Package and live rehearsal

The CCaaS archive is `insurance-contract_1.11.0-ml`, SHA-256 `6cb6023082c2fe8532572b62bc7a241f5d97c4fb3ec357d1b6d5ccce93b3d570`. The binary SHA-256 is `1667935cccc9affb16830ffed741416c58b63aa4eecd9fae9479817c390133e3`.

- **Backup.** All five defence peers reported sequence 5, LevelDB height 1531 and head `3020f62bdfd48fcc14a7d9eef7733c486ea5408e19429557b0571de54a07d93f`. The stopped-stack backup in ignored `data/dev-lite/backups/20261201T114112Z-ml-phase4b-pre-seq6-h1531/` retained all six volumes and a separate app archive. All seven archive hashes verified.
- **Scratch.** All five peers installed and approved the same package on `insurance-scratch-seq5`. The sequence-2 commit was block 12, transaction `5470b1af5344583413c4691737b567fe3c994ec76a9784f3f8625e1243929902`. The new policy governance readback passed after blocks 13–14. The signed-content smoke submitted `phase4b-scratch-oracle-request` at block 68 and finalized at block 73 with predicate version 1, five bundles, three verified public predicates, and the fixture's normal `PANEL_REVIEW` decision. All five peers agreed at height 74, head `ACN5dFXj/bCzYkFauKno1RQI0ur64/wzSagsaqQouqE=` in the peer CLI's base64 representation. Sources are ignored `scratch-smoke-governance.log` and `scratch-final-inventory.log`.
- **Defence upgrade.** All five organisations approved the package at blocks 1531–1535. Sequence 6 committed at block 1536 in transaction `f13f094e837f2d8dd0b587111a65c96d72df47a489511c21b11698983509be44`. All five peers returned the active package above and agreed at height 1537, head `i+TrT5W0Vn8x/ljxxXxR5wkfjiK0OjXxe8vWJzlUbB8=` in base64. The former profile was copied to the ignored operations directory and checked against SHA-256 `b3c9684ead5c8fd319f9bad9870f145ab7d0e76b1adfcf25cf7e9e32f8d4f287` before the tracked profile selected sequence 6. Sources are ignored `defence-install-approve.log`, `defence-commit.log`, `defence-readback.log` and `defence-seq6-heads.log`.
- **History and compatibility.** The daily top-up ran before the first claim. Its readback found all 188 expected pinned episodes among 236 hospital-2 episodes, including two on 30 November. No new import transactions were needed. The history manifest SHA-256 was `a5582f211e9d28ff7c3cd3ff37fbe718abad87b8fe2d449b863c2c540895e1e9`. The sequence-4 claim `medical-c237a24a-849a-4470-9083-ffd91d7e9533` and sequence-5 claim `medical-fe4df5e6-3402-4146-a81f-7259f653f7fa` read back `SETTLED` with their original `ORACLE_AUTO` certificates, hashes `1878c2d3a387e963fec2c86cd1e38e410dde4c431c1b2f40cd62c81d9e88c2dc` and `5b84a7bbfabab5754e2cf809f7faf92bd08a589f06185bd72bb6c9c3cf35ce96`. Both original requests retain the unversioned path. Sources are ignored `history-top-up.log` and `live.ndjson`, read against the five-peer height-1537 head.

### Defence acceptance, 1 December 2026

Three synthetic hospital-2 visits ran on the same Dhaka day through the demo HTTP and Gateway paths under the retained E4 and DEMO timing settings. Each round-one vector was below 170,731,707 with OOD flag 0. The blocks were read from the insurer peer's request and claim histories and resolved by transaction ID. The paid child requests supplied the three public regulator bodies plus the public Bank predicate.

| Outcome | Claim and requests | E4 risk units, set code | Request → evidence | Bank starts child → auto approval → settlement |
| --- | --- | --- | --- | --- |
| Paid 1 | `medical-1fe7185a-2fe2-417c-a00e-ac82bef7b673` · `oracle-d8520470-09aa-469e-bdd4-9001283d3910` · `evidence-26b0e16b1064a0f3fb7810499ca44ff4e461dd48b506a7b2086ffc401803a148` | 28,965,517, 1 | 1549 → 1554 | 1556 → 1561 → 1563 |
| No payment | `medical-0700f4a3-0719-4cbd-97d1-2b0b4747d47f` · `oracle-a611e1e4-065b-4b16-b79b-854603272ef0` · `evidence-a6a5bc4197e76738191b0c428abf7a860e063ec99c5149b1d0740d40e14c3927` | 112,334,802, 3 | 1576 → 1581 | Panel admission at 1582 |
| Paid 2 | `medical-1cc852c6-5045-46d0-80ad-ecec06375ac3` · `oracle-e4be5ec2-94a8-408f-977c-e591d009392b` · `evidence-8ded8a9650727073b8ccb7acf489fd391538602f30e3413478e3b5bc9f6e9bc3` | 47,703,180, 3 | 1595 → 1600 | 1602 → 1607 → 1609 |

The unpaid window opened at 18:09:04.006 Dhaka time, expired at 18:12:04.006, and closed at 18:12:04.425 by the ledger transaction timestamp. The timeout left the claim `MEDICAL_REVIEW_REQUIRED`.

The second paid dossier passed `--require-readback` with `ANCHORED TO SUPPLIED PEER READBACK`, version-3 certificate hash `9b92b03fe56fc15a3fa38fb95dfe062c6f8d22417295155419175404ccb1fe56`, and insurer peer height 1610. Its completeness output records a receipt batch proof absent from the dossier and one unopened Oracle commitment from each round. Each round had the two matching openings required for quorum.

All five peers ended at height **1610**, head `4c7ecc3ec1751d1151eb2dd69a582a1b8fe8df14df594cda0b46b4e5026b05d9`. The supervisor reported `STOPPED`; the six volume names matched the pre-start inventory. Sources are ignored `live.ndjson`, `defence-live-resume.log`, `defence-status-final.txt`, and the payout readback in `data/dev-lite/dossier-readback/`.

## Findings

The four public content checks apply to the cited signed attestations. The worker still selects the applicable record from the full pinned feed, and the protocol retains its existing verification of private invoice and receipt content and model inference. The Phase 4b result supports a scoped claim about these four public gates under the deployment's issuer and feed assumptions.

The first live start stopped before any journey writes because the standalone web build predated the response types. The offline production rebuild passed. After the next healthy startup, an idle wrapper held up orchestration and was replaced by a runner attached to the already-running supervisor. The history compatibility checks and journeys ran once.

## Owner-only items

The defence date, generator licence and publication, citation approval, and thesis wording remain owner decisions.
