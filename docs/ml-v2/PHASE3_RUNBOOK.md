# Phase 3 verify-before-pay candidate

The Phase 3 candidate is chaincode `1.10.0-ml` for sequence 5 on `insurance-dev-lite-190`. The scratch channel is `insurance-scratch-seq5` at sequence 1. E2 and E3 requests retain their pinned evaluators and the v2 feed and transcript formats. Newly created requests use v3 after the governed E4 release becomes active.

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

## Stack preparation after the owner gate

Keep the active profile at sequence 4 until all five peers read back the sequence-5 definition and package. The retained backup excludes server keys and credentials. Record the stopped-stack height, the backup manifest, the scratch results and each readback before proceeding.

Use the existing R2 supervisor with the sequence-5 profile after the readback. The A–C direct and mirror listeners serve both formats. The Bank listener on loopback port 3414 uses the separate `data/dev-lite/source-adapters-bank` directory. Provision the Bank-controlled `keys/S-D.pem` and unsigned public registry metadata for the approved S-D key version in that directory. Provide a distinct `ORACLE_PAYMENT_PUBLISHER_TOKEN` in the ignored app settings shared by the Bank listener and server-side web action. The Bank listener checks the ledger-approved public key before publishing. It does not generate replacement keys on startup. The vendor logistic shadow requires `ORACLE_PROVIDER_SHADOW_ENABLED=true` and its existing artifact, catalog and release settings.

Use `evidenceWindowSeconds=600` and a cap of two admissions per UTC window for the defence rehearsal. The recorded exploratory simulation used a 48-hour evidence deadline and 20% per-window panel capacity. Change the demonstration parameters only with the separate Insurer and Auditor governance steps.

## Defence walkthrough

1. Start processing a new low-risk diagnostic claim with a recorded Hospital invoice and private receipt. The Bank opens **Payouts**, selects **Confirm patient payment**, and enters the claim ID and version while the claim awaits independent evidence. Verify the second Oracle round, approval certificate and Bank settlement.
2. Leave payment unconfirmed on a separate phantom-service fixture. Close the evidence request after its deadline. Verify the panel prepares and decides the referred claim.
3. Submit an above-threshold diagnostic claim and verify direct panel routing with no payment request.
4. Fill the small UTC panel cap. Verify the next claim is **Held: panel capacity**, and use the explicit FIFO admit transaction in a later UTC window.
5. Submit a corrected appeal and verify the updated claim version runs through the pinned v3 Oracle evaluation and the required medical appeal panel.

Use new synthetic claims only. Verify one new payout dossier with separate peer readback and compare a historical sequence-4 claim and certificate before and after. Confirm all five peer heights agree, and record transaction IDs and timings.

## Recovery

Retain the verified sequence-4 package and the pre-sequence-5 stopped-stack backup. An after-commit rollback requires a new, separately authorized forward lifecycle sequence with the retained package and five-peer readback. Recovery from the backup requires a separately authorized restore. Neither operation uses a reset, prune, identity replacement, or the preserved main and historical workflow channels.
