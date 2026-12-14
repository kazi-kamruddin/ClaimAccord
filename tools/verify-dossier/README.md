# Verify a medical claim dossier

<!-- finisher-current -->
## Current sequence 6

The retained LevelDB channel is `insurance-dev-lite-190`, with `insurance-contract_1.11.0-ml` at lifecycle sequence 6. E4 uses `verify-before-pay-v3` and the 180-second independent payment window. Hospital 2 uses the frozen 186-episode history and its daily top-up. New requests pin the four signed public content checks.

The verifier handles both historical unversioned evidence and version-1 public content. The sequence-6 acceptance dossier passed comparison with independent insurer-peer readback.

[Results register](../../docs/ml-v2/RESULTS_REGISTER.md) · [Runbook](../../docs/ml-v2/PHASE3_RUNBOOK.md) · [Phase 4b evidence](../../docs/results/ml-phase4b-closeout-2026-12-01.md)

## Earlier material and supporting details

Run the verifier with an Insurer dossier export. It checks supported settled, authorized, approved, rejected and referred medical claims and reports missing sections. Historical dossiers can still verify the fields available in their schema.

```powershell
python -B tools/verify-dossier/verify_dossier.py <export.json>
```

For a version-8 dossier, the verifier recomputes the Oracle v2 manifest,
exact fact vector, routing decision, subject-bound commitments and
certificate fields. It checks the issuer's Ed25519 signatures over
anchored feed roots with the existing Node 24 runtime. Version-7 and older
dossiers retain their historical rules.

A local export reports **INTERNALLY CONSISTENT — NOT ANCHORED** if its checks pass. The optional `--expected-certificate-hash` compares only the certificate hash with a separately obtained digest.

For an anchored check, obtain a separate readback against the Insurer peer while the approved dev-lite stack is running. The command evaluates existing chaincode and QSCC queries. It writes its JSON under the ignored `data/dev-lite/dossier-readback/` directory and reports the path.

```powershell
node scripts/export-dossier-readback.mjs CLM-2026-000201
python -B tools/verify-dossier/verify_dossier.py <export.json> --readback <readback.json> --require-readback
```

The verifier checks the v1 result digests, previously revealed commitment digests, assigned-subject quorum, panel rounds and dissent, evidence inclusion, audit sampling and committed payout arithmetic. It checks explanation and reason receipts when supplied. A commitment with no valid reveal has no available opening and appears in the missing-section list. The certificate's decision timestamp and the commit transaction's issue timestamp are separate fields.

The anchor is a readback file supplied by the operator. Obtain it independently from a trusted peer and protect it alongside the original export. Verification establishes consistency with that peer's report and the included hashes. Fabric endorsement verification and the accuracy of the original clinical evidence lie outside this check.

Run the offline tests with `python -B -m pytest tools/verify-dossier -q`.

## Verification evidence used in the report

On 26 November 2026, the live journey supplied three exports and
operator-obtained readbacks from a separate Insurer peer. The mixed-panel
appeal and replacement-panel payout matched the readback at height 352.
The first replacement-panel comparison exposed a verifier assumption
about ordinary timing. The verifier was corrected and checked against
the original export. The E3 referral matched at height 400, including
the nonce-bound episode and two exact Oracle reveals. These cases ran
before the final sealing fix. The offline verifier suite recorded
30 passing test cases and 11 subtests on code unchanged at the freeze.

The earlier four-test result used synthetic dossiers and a caller-supplied
expected digest. It is preserved as a separate 20 November result.
[Live verification](../../docs/results/r2-journeys-2026-11-26.md) ·
[Freeze summary](../../docs/results/RUN-SUMMARY.md) ·
[20 November verifier result](../../docs/results/dossier-verifier-2026-11-20.md).
