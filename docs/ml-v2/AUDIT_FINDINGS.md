# Offline review of the Phase 1 audit findings

## A. Corrected appeal timeout

**REPRODUCED at the submission/retry boundary.** The recorded version-2 request committed in block 474 and timed out with zero commitments and zero reveals. The three workers reported progress through that block. The retained transaction list, appeal journey and height-476 peer readback establish the ledger outcome. The subsequent version-3 panel settlement establishes completion of the fallback.

The corresponding launcher logs are `data/dev-lite/logs/20261129-122635-1324-oracle{1,2,3}.out.log`, lines 2–6 in each file. For request `oracle-b1a4104a-6edb-43cc-8102-c00ae8a58ea8` they contain 15 refusals in total, five per worker, all for `SubmitOracleCommitmentV2` with `MEMORY_GUARD`. In `services/oracle-worker/src/gateway.mjs`, `submitGuardedOracleTransaction` checks the 700 MiB available-memory floor before endorsement and again before submission. The refusals show that assignment, dispatch and assessment got as far as the commitment submission path. The retained logs do not establish the exact free memory or which of the two guard checks refused each call.

`services/oracle-worker/src/index.mjs` consumes `OracleVerificationRequested` by request ID and compares assignment, deadline, version and current request ID before dispatch. `processE3Request` wraps commit submission in bounded retries. `OrderedEvents` advances the durable cursor after completed processing. The recorded worker cursor alone did not establish submission. The request-scoped refusals identify the proximate cause.

The opt-in `services/oracle-worker/test/corrected-appeal-memory.regression.mjs` exercises the existing guard and retry with a virtual clock and stub Gateway. A synthetic five-refusal window ends before its request deadline, but no worker reaches quorum. The test expects recovery and fails on current source. Run it explicitly with `node --test services/oracle-worker/test/corrected-appeal-memory.regression.mjs`. Its recovery time is a test scenario. The retained logs supply refusal times but do not measure when the host recovered.

Historical record: `.project-context/16_FINDINGS_AND_LIMITATIONS.md`, `docs/results/ui-live-verification-2026-11-29.md`, and `ai-handoffs/ui-live-verification/05_T3_PROPOSALS.md` with its retained appeal journey, block-474 and height-476 readback.

## B. Oracle revocation authority

**SOURCE-CONFIRMED for roster subjects.** In `chaincode/insurance-contract/src/oracle_roster.go`, `RevokeOracleSubject` authorizes via `medicalModelReleaseActor`. That predicate admits an Oracle worker role. The revocation function lacks the distinct approval workflow present in the roster lifecycle. Revocation authority over a source issuer follows a different predicate. `RevokeSourceIssuer` requires Insurer or Auditor authority. A defensive Go regression checks that an Oracle worker is refused at that boundary.

The Phase 3 acceptance requirement is independent governance of Oracle roster revocation. Preserve key-version scope and existing request semantics when implementing it.

## C. S1 on-chain verification

**SOURCE-CONFIRMED.** `RevealOracleResultV2` in `oracle_v2.go` checks request bindings, canonical facts and the submitter's commitment. `oracleV2Decision` in `oracle_v2_canonical.go` derives the disposition from reported fact statuses and classifications. The reveal path does not independently validate signatures, anchored inclusion, origin independence or the private payload digest for each approval-gating fact. This is the residual trust boundary identified in [Oracle v2 SPEC §16–17](../oracle-v2/SPEC.md).

The Phase 3 release gate is that automatic approval requires independently verified evidence for every gating fact. Include defensive verification coverage for signature, anchor, independent lineage and private hash in that implementation. The requested failing exploit reproductions for B and C were not created.
