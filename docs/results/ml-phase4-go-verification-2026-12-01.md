# Oracle v3 Go evidence verification benchmark

Measured on 1 December 2026 on an AMD Ryzen 5 5600H with Radeon Graphics. The repository runner used Go 1.26.11 on `linux/amd64` in Docker through WSL, with a one-CPU quota, `GOMAXPROCS=1` and a 512 MiB container memory limit. Each row has five samples with `-benchtime=1s`. The range spans the five reported `ns/op` values. Iterations are summed over the five samples.

| Operation | Samples | Iterations | Median ns/op | Min–max ns/op | Median B/op | Median allocs/op |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| S1 Ed25519 envelope signature | 5 | 113,899 | 52,081 | 49,677–55,944 | 704 | 11 |
| Merkle proof, 31 leaves, depth 5 | 5 | 146,057 | 40,515 | 40,112–42,018 | 24,010 | 425 |
| Merkle proof, 834 leaves, depth 10 | 5 | 82,168 | 71,264 | 62,152–95,212 | 37,660 | 620 |
| Merkle proof, 10,000 leaves, depth 14 | 5 | 74,007 | 80,917 | 80,175–81,850 | 48,701 | 780 |
| Invoice binding with private-data hash read | 5 | 775,564 | 7,699 | 7,281–9,426 | 3,952 | 94 |
| Payment binding | 5 | 956,912 | 5,660 | 5,580–7,939 | 3,296 | 82 |
| Round 1 evidence verification, five bundles | 5 | 4,495 | 1,312,051 | 1,287,258–1,550,623 | 470,326 | 9,716 |
| Round 2 evidence verification, six bundles | 5 | 3,802 | 1,544,552 | 1,532,255–1,742,097 | 567,650 | 11,441 |

The signature case times the production key and signature decoding and Ed25519 verification against a precomputed canonical envelope digest. The proof cases use the production `verifyOracleV3Proof` over a signed invoice leaf and deterministic paths for small, site-scale and publisher-limit feeds. The binding cases call `verifyOracleV3Binding` directly.

The round cases time canonical vector parsing plus `deriveOracleV3Decision`. They use production source-proof authentication, issuer and feed lookups, fact binding, lineage and independence checks. The portable fixture supplies the signed envelopes, realistic five- and six-bundle sets, and synthetic private invoice and receipt data. Deterministic filler leaf hashes expand the regulator feed to 180 leaves and the other source feeds to 834 each. The benchmark seeds the verifier’s state with these roots before timing and checks for `REQUEST_EVIDENCE` in round 1 and `AUTO_APPROVE` in round 2 on every iteration. Fabric state comes from the Go test stub. The timing excludes feed publication, anchor creation, scoring, reveal commitment checks, endorsement, ordering and network latency.

## Reproduction and provenance

From the repository root in WSL with Docker available:

```sh
bash chaincode/insurance-contract/scripts/test.sh
bash chaincode/insurance-contract/scripts/test.sh -bench OracleV3Verification -benchmem -count=5 -benchtime=1s
```

The separate full Go gate completed on the measured benchmark source and passed global gofmt verification, `go vet ./...` and `go test ./...` in both packages. Fabric services stayed stopped.

The supplemental `go test -json ./...` count also passed both packages. It recorded 113 top-level tests and 41 subtests passed, with zero failures or skips. This count used the same pinned image with networking disabled, two CPU slots, and an 896 MiB container limit. The benchmark's one-CPU, 512 MiB limits apply to the timing rows above. The count log is `.project-context/implementation/ml-phase4/go-test-count-final.ndjson`, SHA-256 `c2a25dacd6427b05fc570d5daf076d4aa5bcf80ad5475e6d343314934fb1e2a6`.

The source checkout baseline was `e885fa37049610cca17d9041e88a2b47fc9ccdba`, with the benchmark and runner changes in the working tree. The image was `golang:1.26.11@sha256:4165ee6bf3b7811fd7b40373290405c83d0167dcb87ee5f29c427cdcef45ff8f`.

These measurements use in-memory fixture state, so there is no benchmark ledger height. The retained demonstration's package SHA-256 is `ec8b643592768a4d64e266c5bed7b77d848aea2840911797b84681bdf9d2baa9`. The LevelDB report records live ledger heights and transaction timing for that package separately. [LevelDB report](ml-phase4-latency-2026-12-01.md)

| Source or local run artifact | SHA-256 |
| --- | --- |
| `chaincode/insurance-contract/src/oracle_v3_benchmark_test.go` | `f79afb0f7f6b0d6ee06b2262705a4052f113b5d3b6fdf9cc972141d4846ed69a` |
| `chaincode/insurance-contract/src/oracle_v3_evidence.go` | `7a49b4d0850f7a8cd1e691073e6d027eeeda71dcb18d902b53dc7cb3256c5aa1` |
| `chaincode/insurance-contract/src/oracle_v3.go` | `b5c375f37c93ee3824577460ea780720becf7664d3d6d4706e0d330fc39b3fce` |
| `chaincode/insurance-contract/src/oracle_v2_canonical.go` | `42e7723371a055f308a8cf47aee0cba3b27fd7ca8c756707013b819144222d46` |
| `chaincode/insurance-contract/src/testdata/oracle-v3-portable.json` | `3e33956179be283c6e5d406a08dcd8bfb7cf05bde10c27d0f1dca0d47aaa5e1a` |
| `chaincode/insurance-contract/scripts/test.sh` | `56bab1bafb73ef3da98d58e6d0d34e5945a6206a13f342dd6dcad9498c39e53c` |
| `data/research/ml-v2/phase4-offline/go-test-final.log` | `89a3f012a9020e53dda43d3cf49a76c443bb0a2e332c481f30202ba271eb07d9` |
| `data/research/ml-v2/phase4-offline/go-bench-final.log` | `c9f501b76aa44178bf7d4fb5ddb9e5921f64eec98bc61fc400c0d24c6d5b569f` |
