# Defence memory plan

The host has 8 GB physical RAM. Use the LevelDB dev-lite network alone.
Before chaincode installation, organization approval, lifecycle commit or
readback, check at least 500 MB available. Check 700 MB before actor
registration and business writes, and 900 MB immediately before the
single-worker Chromium screenshot pass. The defence profile target is
at least 1,000 MB available after startup and warm-up.

## Sequence-4 startup measurements — 29 November 2026

Aim for at least **2,700 MiB** of available Windows RAM before starting and keep **2 GiB** free on C:. The pre-start RAM value is a planning target. The launcher's `MB` display uses values in MiB from Windows `FreePhysicalMemory / 1024`. Check current readiness again before writes and screenshots.

| Launch | Before start | First health | Warmed |
| --- | ---: | ---: | ---: |
| Read-only start with other desktop apps open | 1,929 MiB | 297 MiB | 423–425 MiB |
| Resumed read-only check with more headroom | 2,822 MiB | — | 1,523 MiB |
| Plain start for the cold payout | 2,069 MiB | 833 MiB | — |

The low-headroom read-only start reached service health below the write and peer readback floors. Host free memory fell by about 1,500 MiB between the pre-start and warmed readings in that attempt. These are spot readings of host headroom. See the [run log](../../ai-handoffs/ui-live-verification/03_RUN_LOG.md) and [owner boot guide](../../ai-handoffs/ui-live-verification/06_OWNER_BOOT_GUIDE.md).

## Earlier lifecycle measurements

The 25 November sequence-3 install and approvals succeeded with at least
848 MB at the pre-approval samples. The three-peer majority commit
attempt measured 648, 369, 463 and 733 MB. The final immediate pre-submit
check was 618 MB against the previous 700 MB floor, so it sent no commit.
The bounded revisit started with 1,971 MB free and stopped before
submission at 668 MB. These are historical lifecycle measurements.
The full defence-profile measurement requires the live R2 service and
remaining journeys and is separately tracked.

## Session A measurement, 26 November 2026

Chaincode 1.9.0 at sequence 3, LevelDB, shared ccaas and DEMO. The one-command launch reported HEALTHY with all five peers, three Oracle workers and six adapter listeners. Windows available memory was 698 MB at first status and 967 MB at the warmed sample. The WSL working set at the warmed sample was 1,230 MiB. The warmed sample stayed below the 1,000 MB operating target and was above the 700 MB business-write and 900 MB screenshot floors at that instant.

| Process or container | Warmed memory MiB |
| --- | ---: |
| Orderer | 23.77 |
| Insurer peer | 83.35 |
| Hospital peer | 80.02 |
| Auditor peer | 72.22 |
| Bank peer | 82.88 |
| Oracle peer | 84.04 |
| ccaas | 471.30 |
| Production web | 111.1 |
| Oracle 1, 2, 3 | 67.9, 67.8, 67.2 |
| Direct adapters and publisher | 47.7 |
| Mirror adapters | 53.3 |
| Event projection worker | 53.0 |

Containers use Docker's memory reading. Windows processes use working set. The WSL reading already contains the Linux processes, so these values cannot be summed as host usage. The full-profile result is a spot sample on one 8 GB host. Check fresh memory before writes or Chromium.

### Pre-freeze read-only samples, 26 November 2026

Three read-only starts sampled 1,950, 1,339 and 1,561 MB before startup and 676, 631 and 750 MB at first supervisor health. The first preflight sampled 746 MB. The successful second pass sampled 634 MB before peer data and 680 MB before final heads. These are separate spot samples with Oracle event consumption, publication writes and event projection disabled. The observed 967 MB warmed figure above is from Session A's full production profile. `HEALTHY` indicates service reachability. Use `BusinessMemoryReady` and a fresh memory reading before writes. [Audit readback](../results/r2-journeys-2026-11-26.md#pre-freeze-readback)

| Segment | Services to run |
| --- | --- |
| Package, Go, TLC, production Next build, offline Chromium | No Fabric containers |
| Install, approve or check one organization's definition | Orderer and one selected peer |
| Commit the chaincode definition | Orderer and exactly three lifecycle endorsers |
| Claim, episode or OCR private write | Orderer, Insurer, Hospital and Oracle, plus the selected runtime |
| Private panel preparation and votes | Orderer, Insurer and Auditor, plus the selected runtime |
| Premium or payout | Orderer, Insurer and Bank, plus the selected runtime |
| Read-only defence walkthrough | Production web app and required peers only. Add workers and signed-feed adapters for the live Oracle segment. |

Stop only task-started services between segments. Give gossip time to
converge after changing peer sets. Check the live peer clock and confirm
the profile's committed sequence. Stop the selected step if its floor is
not available. The `pre-r2` archive preserves the six ledgers and scoped
app state. Existing credentials stay in their original stores.

## Optional Low-Memory Demonstration Profile (600 MiB)

For demonstrations on an 8 GB host where screen recording, Docker containers, three Oracle workers, seven source adapters, and Playwright browser contexts run simultaneously, an opt-in `low-memory` (`LowMemory`) operational profile is available while keeping `standard` (`700 MiB`) as the default.

> **Experimental Operational Setting:** The `600 MiB` business-write floor is an optional operational adjustment for resource-constrained demonstrations and requires live validation with the active screen recorder. All historical thesis benchmark results and pre-existing measurements above were collected under the standard `700 MiB` threshold.

| Setting | Standard (default) | Low-memory (opt-in) |
| --- | ---: | ---: |
| Lifecycle / readback floor | `500 MiB` | `500 MiB` |
| Business-write floor | `700 MiB` | `600 MiB` |
| Screenshot readiness floor | `900 MiB` | `900 MiB` |
| Recommended warmed headroom | `1,000 MiB` | `1,000 MiB` |
| Recommended pre-start headroom | `2,700 MiB` | `2,700 MiB` |

The configuration allowlist permits only `standard` (`700 MiB`) and `low-memory` (`600 MiB`). Invalid profile names and arbitrary threshold overrides are rejected across the PowerShell supervisors, preflight script, Next.js Gateway, Oracle workers, signed-source publishers, history importer, and Playwright walkthrough runner.

### Activation, Status, History Top-Up & Walkthrough Commands

```powershell
# Preflight with explicit LowMemory expectation
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\dev-lite-preflight.ps1 -R2Demo -MemoryProfile LowMemory

# Start with onboarding (persists LowMemory for the run; survives post-onboarding restart & RestartWorker)
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\r2-demo.ps1 Start -Onboarding -MemoryProfile LowMemory
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\r2-demo.ps1 Status

# Reclaim CA memory while preserving the LowMemory profile
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\r2-demo.ps1 Stop
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\r2-demo.ps1 Start -MemoryProfile LowMemory

# Daily Hospital-2 history top-up with matching 600 MiB check
node benchmarks/ml-v2/demo-history/import.mjs --top-up --memory-profile low-memory

# Automated walkthrough (rehearsal or presentation) under low-memory profile
npm --prefix apps/web run demo:walkthrough -- --profile=rehearsal --pace=presentation --memory-profile=low-memory --mode=full
```
