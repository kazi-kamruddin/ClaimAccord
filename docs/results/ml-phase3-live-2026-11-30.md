# ML Phase 3 live stop evidence, 30 November 2026

The first live attempt stopped at the scratch sequence-1 commit check, which exited with code 1 before transaction submission. After a lifecycle-script fix, the scratch rehearsal completed: the commit is VALID and all five peers read back sequence 1 (see the resumed section below). The defence channel is unchanged at 1.9.0 sequence 4. The backup and both requested offline comparisons verified.

## Ledger checkpoints

At 21:01–21:02 Dhaka time, the five peers each read defence height 717 and version 1.9.0 at sequence 4. That matched the previous recorded height. The stopped-stack backup was written to `data/dev-lite/backups/2026-11-30-ml-phase3-pre-seq5-h717` and all seven archives passed SHA-256 verification.

The scratch channel was created on the retained orderer. All five peers joined its genesis at height 1. All five scratch approvals returned VALID after package installation. The last successful approval was Oracle at 21:06:01 Dhaka time, transaction `57c880cd9b6d4b38006041a7d1782b0c17a269f7b52cd703969dc86285074e2f`.

At about 21:06:41 Dhaka time, `r5-lifecycle.ps1 -Mode commit -Peer 0,2,4` reported `commit failed for 0,2,4 (exit 1)`. The last host sample was 1,866 MiB. The shell exited before the final memory check and issued no commit transaction ID. The wrapper did not identify which pre-submit check returned 1.

| Peers | Defence `insurance-dev-lite-190` | Scratch `insurance-scratch-seq5` |
| --- | --- | --- |
| Insurer, Hospital, Auditor, Bank, Oracle | Version 1.9.0, sequence 4, height 717 on each peer | Height 6 and no committed definition on each peer |

Every peer subsequently reported all five scratch approvals ready. The commit wrapper's failure log did not identify the specific pre-submit check that exited. The active profile remains at version 1.9.0, sequence 4. The stack is stopped. There was no transaction retry, profile switch, or backup restore.

The five defence journeys, historical claim and certificate comparison, and payout dossier are pending. Chaincode inspection confirmed that legacy v2 requests do not consume v3 UTC-day panel slots. No live HELD or admission timestamps were produced.

The five peers agreed on the defence head `Oq8Way34sDPrwAHCERFdAHuJxyhZkOsZArVUta2/XWE=` and scratch head `58SCjot0OfCnwF6P5j3DFor+xBDV7bqRe/J9YwcZ6gI=`. Raw logs are in the ignored `.project-context/implementation/ml-phase3` directory under `approved-pre-backup-inventory.log`, `approved-backup.log`, `approved-scratch-join.log`, `approved-scratch-install-approve.log`, `approved-scratch-commit.log` and `approved-after-stop-inventory.log`.

## Resumed scratch rehearsal, 21:21–21:22 Dhaka time

The first commit log cannot show which pre-submit check failed. The wrapper discarded peer CLI stderr, and `set -e` left no message when a check returned 1. The source supports a timing explanation. Install and approval ran one peer at a time with the other peers stopped, so the Insurer peer stopped at scratch height 2. The commit wrapper waited a fixed five seconds before asking that peer for five-organisation readiness. Before that peer caught up or began serving, readiness would fail with exit 1. This explanation remains unconfirmed.

The ignored lifecycle script was changed before the rerun:

- it now sends stderr to the captured log and names the failing line through an ERR trap;
- `committed()` now fails when its query fails, so a failed query cannot read as "nothing committed" on the scratch channel;
- before commit, all three selected peers must report equal height and five `true` approvals, polled every 5 seconds for up to 120 seconds;
- readback polls each peer for the committed definition with the same bound.

The definition, package, endorsement policy and collections configuration did not change.

Commit with Insurer, Auditor and Oracle started at 21:21:12. Each of the three peers already reported scratch height 6 and five `true` approvals on the first probe, so the new wait loop did not take effect. Transaction `d940b07844f0940f747ce0f0517ea90701a0ec8cecf314353cab31e97e9dd85f` committed VALID on all three peers. The lowest free-memory sample was 804 MiB.

The readback started each of the five peers in turn from 21:21:42 to 21:22:25. Every peer reported `Version: 1.10.0-ml, Sequence: 1`, the installed package `insurance-contract_1.10.0-ml:ec8b6435…2baa9` and its own approval of that package. No readback retry was needed, and the stack stopped afterwards.

No transaction was submitted to `insurance-dev-lite-190`, and its height was not re-read in this resumption. The defence upgrade, governance, journeys and E4 activation remain pending. Raw logs are `claude-scratch-commit.log` and `claude-scratch-readback.log` in the ignored `ml-phase3` directory.

[Post-exposure replay and cohort results](../ml-v2/RESULTS.md)
