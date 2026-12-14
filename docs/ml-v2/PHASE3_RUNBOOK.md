# Phase 3 verify-before-pay rehearsal

Phase 3 deployed chaincode `1.10.0-ml` at sequence 5 on `insurance-dev-lite-190`. Phase 4b deployed `1.11.0-ml` at sequence 6 on the same ledger after rehearsing at sequence 2 on `insurance-scratch-seq5`. E2 and E3 requests retain their pinned evaluators and the v2 feed and transcript formats. The governed E4 release remains active.

## Offline reproduction

Run the Phase 3 replay and component gates from the Fabric checkout. The package script requires the cached toolchain and a stopped Fabric stack.

```powershell
.venv-ml/Scripts/python.exe -B benchmarks/ml-v2/phase3_policy_replay.py
wsl --exec bash chaincode/insurance-contract/scripts/test.sh
node --test services/oracle-worker/test/*.test.mjs services/oracle-worker/test/ml-v2/*.test.mjs
node --test services/integrations/source-adapters/test/*.test.mjs
python -B -m unittest discover -s tools/verify-dossier
npm --prefix apps/web run typecheck
npm --prefix apps/web run lint
npm --prefix apps/web run test
npm --prefix apps/web run build
wsl --exec bash network/scripts/package-dev-lite-ccaas.sh --ml-seq5
python -B .project-context/sync_context.py --check
```

The build writes `data/dev-lite/channel-artifacts/ml-seq5`. The original sequence-4 package and the separately verified `r2-seq4-retained` copy use their original package identity.

## Start a rehearsal

Use the retained sequence-6 profile on `insurance-dev-lite-190`. Start the supervised stack with `powershell -ExecutionPolicy Bypass -File scripts/r2-demo.ps1 Start` and check `Status`. Add `-Onboarding` to `Start` when the rehearsal includes approving a new customer. The A–C direct and mirror adapters serve both formats. The loopback Bank listener uses port 3414 and its separate ignored S-D directory and publisher credential. The supervised E4 demo keeps the exploratory vendor logistic shadow disabled.

Startup verifies the selected package and sequence against all five peers. New E4 requests pin `predicateVersion: 1`. The absence of the pin distinguishes historical requests, which retain the original evidence format. The insurer dossier carries the signed public predicate bodies for new approvals and continues to use the private revision proof to check the episode bill. [Phase 4b lifecycle evidence](../results/ml-phase4b-closeout-2026-12-01.md)

Policy revision 1 sets `evidenceWindowSeconds=180` and `panelAdmissionsPerWindow=9007199254740991`. The owner selected the maximum cap for repeated rehearsals. The demo auth profile bypasses email-code and OTP rate limits. Coverage, duplicate screening, grant counts and per-claim protocol rules still apply. The original 20% capacity and 48-hour evidence window describe the exploratory simulation. Overflow is covered by the tests and replay.

### Hospital-2 operating history

The 30 November gate passed both ordinary cases. The preregistered near-duplicate scored 126,666,667 and requested payment evidence. After seeing the results, the owner approved the exact frozen import because v3 still requires independent S-D payment within 180 seconds or sends the claim to panel review. The importer verifies the manifest, gate and owner-decision hashes. The 186 committed episodes passed readback, and both ordinary cases passed again against the ledger at height 849. [Offline gate and ledger evidence](../results/ml-phase3-history-closeout-2026-11-30.md)

The data preparation lives in `benchmarks/ml-v2/demo-history` beside the generator. It fixes a disjoint seed and a canonical hash for benign Hospital 2 visits in the completed 90-day window. The import uses the same `SaveMedicalEpisode` inputs as the Hospital workflow, with a stable episode ID and a fresh transient revision nonce.

For the initial import, the readback checks the committed intake dates and reruns only the ordinary cases. Run these two commands before opening any demonstration claims when setting up that frozen baseline. Keep the ignored gate receipt, snapshot, supplemental date proof and import journal. The readback verifies the exact Hospital 2 population against those inputs.

```powershell
node benchmarks/ml-v2/demo-history/import.mjs
node benchmarks/ml-v2/demo-history/recheck.mjs
```

Before each later rehearsal, start and check the stack, then run the top-up before opening new claims. The daily top-up adds only missing past dates from the same pinned stream. Import and top-up use the normal hospital2 Gateway identity and require at least `700 MiB` available in `standard` mode (or `600 MiB` when `--memory-profile low-memory` / `FABRIC_MEMORY_PROFILE=low-memory` is explicitly selected).

```powershell
node benchmarks/ml-v2/demo-history/import.mjs --top-up
# Optional low-memory mode:
# node benchmarks/ml-v2/demo-history/import.mjs --top-up --memory-profile low-memory
```

The offline next-day trial tested up to ten additional diagnostic claims at the observed baseline. Both ordinary cases stayed in distribution in that sweep. Treat ten as the tested upper count for that date and fixture set. Same-day episodes are excluded from each other's priors and enter the next day's history, so retest unusual bursts before relying on that guidance.

The finisher's ignored `.project-context/implementation/finisher/demo-customers.json` records synthetic customer emails, member IDs and active diagnostic policies. Use one of these customers for a prepared first visit. The Insurer must choose **Verify patient association** before the customer can select that episode. Keep subsequent claim dates non-overlapping for the same customer and service. See the [pre-demo checklist](../defence-checklist.md) and [four owner journeys](../scenario-cookbook.md).

### Worker restart

The detached child can inherit the original stdout pipe. Redirect the restart shell to ignored files instead of piping its output to a formatter. From the repository root, restart a selected worker and then check its health port.

```powershell
$logs = '.project-context/implementation/ml-phase3'
$worker = Start-Process powershell.exe -ArgumentList '-NoProfile','-ExecutionPolicy','Bypass','-File','scripts/r2-demo.ps1','RestartWorker','-Worker','2' -RedirectStandardOutput "$logs/restart-worker2.log" -RedirectStandardError "$logs/restart-worker2.err.log" -WindowStyle Hidden -PassThru
$worker.WaitForExit()
Invoke-RestMethod http://127.0.0.1:3312/health
```

## Defence walkthrough after the history gate

1. Use **Hospital → Intake** with a new episode reference, revision 0, the member ID, service and billing dates, the actual bill and a diagnosis code. A first visit needs **Insurer → Customers → Verify patient association** before the customer can see it.
2. In **Customer → Claims**, select the policy and episode, prepare the claim, then accept and submit it. Encrypt the receipt in **Documents** and store its reference before saving the private receipt summary with the same invoice number and bill.
3. From **Insurer → Claims**, send the claim to the three Oracle workers. On `REQUEST_EVIDENCE`, the Bank selects **Payouts → Confirm patient payment** within 180 seconds for the exact claim version. The Insurer and Bank then authorise and confirm settlement after approval.
4. For the phantom case, withhold Bank confirmation and close the expired request to the panel. For the high-risk case, verify a direct panel decision. Four auditors sit on the panel, with three approvals or two rejections.
5. To test correction, file an appeal against a rejected claim, wait for its corrected version, and verify v3 routing and the required medical panel. Include the existing timeout and other review-required claims in the panel and settlement checks.
6. Repeat the verified-payment and phantom journeys twice each using fresh customers, amounts and diagnoses. The duplicate rule flags overlap for the same customer, hospital and service. A second same-day episode for that combination can require panel review even if the Oracle agrees.

Record claim versions, request IDs and rounds, proof summaries, results, block heights, times and UI evidence. Compare an existing sequence-4 claim and certificate, verify one new payout dossier and compare all five peer heads at the end.

For this retained stack, the S-D publisher selects the dedicated `bankPaymentOfficer` enrollment under the ignored BankMSP user directory. Its Bank CA certificate carries `role=bankOfficer` and `subjectId=bank-demo`. Keep the original `bankOfficer` enrollment for the ordinary Bank workflows. When rehearsing around midnight in Dhaka, use a service date on or before the current UTC date because the publisher records the payment date in UTC. [Close-out evidence](../results/ml-phase3-history-closeout-2026-11-30.md)

## Recovery

Retain the verified sequence-4 package and the pre-sequence-5 stopped-stack backup. An after-commit rollback requires a new, separately authorized forward lifecycle sequence with the retained package and five-peer readback. Recovery from the backup requires a separately authorized restore. Neither operation uses a reset, prune, identity replacement, or the preserved main and historical workflow channels.
