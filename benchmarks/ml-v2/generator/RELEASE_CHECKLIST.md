# Task C generator release checklist

## Candidate scope

- Generator, smoke test, instructions and reproducibility manifest under this directory.
- Optional generated Task C JSONL and generated manifest, limited to the six files listed in `taskC.outputs` with matching hashes.

The manifest's `inputs` also pins external reproduction requirements for this source-only release. Obtain those bytes from the pinned Fabric checkout or through an owner-approved source. The isolated local verification used the Fabric checkout's existing frozen Oracle dependencies and aggregate reference. The provenance identifies the origin of the frozen copies. Resolve their redistribution terms before any separate distribution. The reference JSON contains aggregate statistics and histograms, source column names and archive checksums.

The source release allowlist excludes the frozen Oracle dependencies, raw Medicare CSV files, the demo-history manifest, operational credentials and keys, Fabric ledger and volume files, platform-specific working files, and sibling checkouts. The optional Task C JSONL outputs describe generated claims and synthetic patient tokens.

## Local release candidate verification

On 1 December 2026, the isolated local verification directory used 22 allowlisted files, including 19 inputs pinned by SHA-256. Node.js 24.16.0 rebuilt Task C with seed `20261130` and a 256 MiB JavaScript heap limit. All five JSONL splits and the generated manifest matched the pinned archive byte for byte. The path and marker scan found no operational secrets, ledger files or files taken directly from a sibling checkout. The output schema and identifier scan covered 50,040 generated rows and found zero matches for operational record markers. The local evidence is `data/research/ml-v2/phase4-offline/generator-full-audit.log`. The nine generator smoke tests passed.

## Owner decisions before packaging

- Licence: **Owner decision pending.**
- Publication location: **Owner decision pending.**
- Citation text: **Owner decision pending.**

- [ ] Confirm the redistribution terms and notices for the generator, frozen inference assets, aggregate reference and optional generated outputs. Record the license decision and any attribution obligations.
- [ ] Decide whether to distribute the aggregate reference or give a checked procedure and owner-approved source for reconstructing it.
- [ ] Choose the publication destination and version identifier, and whether to include generated output files.
- [ ] Approve the canonical citation, version or DOI, authorship and acknowledgments, and the reference to the archived Medicare benchmark.
- [ ] Review the exact archive file list, scan the final archive and approve publication.
