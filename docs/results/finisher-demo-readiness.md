# Sequence 6 finisher demo readiness

1 December 2026, Asia/Dhaka. Retained `insurance-dev-lite-190`, package `6cb60230…`, LevelDB. Both trials started from STOPPED with a current standalone build and used the production supervisor with `-Onboarding`. The second instance remained up for live acceptance. A missing or stale build still needs an offline rebuild before starting Fabric.

| Trial | Start to healthy check return | Peak Windows physical memory in use | Lowest available sample |
| --- | ---: | ---: | ---: |
| 1 | 39.855 s | 7,158 MiB | 360 MiB |
| 2 | 39.901 s | 6,959 MiB | 559 MiB |

Windows memory was sampled once per second across the startup interval. Peak usage is Windows-visible physical memory minus the lowest available sample. Each start began from `STOPPED` and returned without manual intervention. A fresh status verified five peers, CCaaS, three workers, seven adapters and the production web app at port 3219. The S-D adapter independently responded on port 3414. No business transaction ran in either cold-start interval. Source is the ignored `finisher/cold.ndjson` and associated status logs.

The previous standalone server predated its UI source and the supervisor detected it only after bringing up Fabric. The common build check now runs before startup. Windows PowerShell 5.1 also evaluated the default-profile expression before setting the script directory. Moving the expression into the script body fixed the owner command. The earlier nested PowerShell stream-capture path could keep the caller waiting after the supervisor exited. The validated launcher isolates the supervisor behind native file output and waits for that process. The launcher also keeps the exit-code process handle open.

## Browser smoke

The top-up and insurer readback found all 188 expected history episodes among 239 Hospital 2 episodes at height 1610. It required no intake writes. I applied the ten-claim ceiling to new claims in this rehearsal, which added one. A cumulative interpretation across runs was already exceeded: the Phase 4 and 4b journals show nine and three submitted journeys, respectively, on the same Dhaka day. The readback found 15 earlier claims with that service date, which is a different count from submissions on the Dhaka day. The smoke measures one browser workflow. It supplies no fresh low-volume cohort result. [Phase 4 cohort](ml-phase4-latency-2026-12-01.md#observed-results) · [Phase 4b cohort](ml-phase4b-closeout-2026-12-01.md#defence-acceptance-1-december-2026)

| Stage | Readback |
| --- | --- |
| Claim | `medical-bd290905-94ce-4925-b565-84267b8685dc`, version 1 |
| Round 1 | `oracle-03aa3907-ab44-4171-8a57-b00342b1fb8f`, request block 1622 and `REQUEST_EVIDENCE` at 1627 |
| Payment and approval | `evidence-ee58cc811f7797b22dc1fc27452d3d3494dab4095b01cbea52905f33bf3f881f`, Bank start block 1629, `AUTO_APPROVE` at 1634 |
| Settlement | `SETTLED` at block 1636, certificate SHA-256 `7321f7f476e70e095607a278375cff6374d4dabddfa94bba57158746bc5ee11d` |

Playwright used the actual Hospital, customer, Insurer and Bank pages. It checked the displayed payment deadline, selected the Bank's version-scoped confirmation, and executed the authorised payout. An independent Gateway readback verified predicate version 1 on both rounds, payment PASS and all four public payload types. The risk was 28,965,517 score units, OOD flag zero. All five peers agreed at height 1637 immediately after settlement. Sources are the ignored `live-preflight.json`, browser journal and `smoke-ledger.json`.

The first browser attempt waited below 700 MiB before clicking intake. A retry under a single-process browser terminated before it could confirm submission. Both readbacks found the same intake absent. The successful retry used the same invoice reference, normal Chromium processes and the temporarily paused onboarding CA. No second claim or repeated committed intake was recorded.

## Customer pool and stop

Eight further synthetic customers completed the normal signup, Insurer approval, Bank linking, published Diagnostics Care policy and demo OTP first premium flow. The pool contains only the synthetic email, member ID and policy ID. Insurer-peer readback confirmed all eight policies were active, currently paid, and each member had no Hospital 2 claim or episode. The browser smoke customer is separate.

All five peers agreed at final height **1669**, head `6c56d3b83c6c3bcdeebb0c78a8401a500f91f477c77a6f5a279f613a798ee0f8`. The supervisor reported `STOPPED`; the six volume names matched the live inventory and Docker showed no running container. Sources are the ignored `pool-readback.json`, `final-status.log` and `final-volumes.txt`.

Use [current operator instructions](../defence-checklist.md) and the [v3 journey cookbook](../scenario-cookbook.md).
