<div align="center">

# ClaimAccord

### A Phased Blockchain Architecture for Transparent and Oracle-Driven Insurance Settlements

[![Ledger](https://img.shields.io/badge/Ledger-Hyperledger_Fabric-155E75?style=for-the-badge)](network/)
[![Chaincode](https://img.shields.io/badge/Chaincode-Go-007D9C?style=for-the-badge&logo=go&logoColor=white)](chaincode/insurance-contract/)
[![Web](https://img.shields.io/badge/Web-Next.js_16-171717?style=for-the-badge&logo=nextdotjs&logoColor=white)](apps/web/)

[![Oracles](https://img.shields.io/badge/Oracles-Node.js_24-357237?style=for-the-badge&logo=nodedotjs&logoColor=white)](services/oracle-worker/)
[![Risk model](https://img.shields.io/badge/Risk_model-EBM-80530A?style=for-the-badge&logo=python&logoColor=white)](docs/ml-v2/RESULTS.md)
[![Formal methods](https://img.shields.io/badge/Verification-TLA%2B_%2F_TLC-51458C?style=for-the-badge)](formal/oracle-v3/)

[![Quality](https://github.com/kazi-kamruddin/ClaimAccord/actions/workflows/quality.yml/badge.svg?branch=main&event=push)](https://github.com/kazi-kamruddin/ClaimAccord/actions/workflows/quality.yml)

[**Overview**](#overview) · [**Workspaces**](#workspaces) · [**Architecture**](#architecture) · [**Results**](#results) · [**Getting started**](#getting-started) · [**Live demo**](#live-demo) · [**Verification**](#verification)

</div>

---

## Overview

**ClaimAccord** is a health insurance research prototype that follows a claim from a hospital bill to a bank transfer. It gives the people involved a shared record of who supplied the evidence, why a claim went to review and which decision authorised the payment.

Consider a hospital that issues an invoice and a receipt generated from that invoice. Both documents can have valid signatures and still repeat the same mistake. **How much did the patient actually pay?** ClaimAccord traces both records to their origin. When a diagnostic claim otherwise qualifies for automatic approval, the system requests separate confirmation from the bank. If the evidence is missing or conflicts, an auditor panel can investigate.

The project began as an Ethereum prototype under the working title *Block-Insure*. This repository contains the standalone Hyperledger Fabric implementation. Five organisations use their own identities and access rules, so an auditor can check a disputed charge without receiving the hospital's entire record.

> **Research scope** — The demonstration runs on one host with synthetic patients, simulated regulator records and simulated payments in Bangladeshi taka (BDT). It tests evidence and workflow controls. A verified payment alone cannot establish that care took place.

[Follow a claim](docs/scenario-cookbook.md) · [Read the research contribution](docs/paper/contribution.md) · [Inspect the results register](docs/ml-v2/RESULTS_REGISTER.md)

## Workspaces

Five human roles use the web application. The Oracle organisation runs background workers. A policyholder uses the insurer's service without operating a Fabric peer.

| Workspace | What the user does | What the next participant can check |
| :--- | :--- | :--- |
| **Hospital** | Record the episode, service date, diagnosis and bill. Correct errors through a revision. | Which version of the bill supports the claim. |
| **Policyholder** | Select a covered episode, calculate reimbursement, encrypt a receipt and submit a claim or appeal. | Which evidence the claimant supplied and who has access. |
| **Insurer** | Verify patient association, start evidence checks, inspect referral reasons and authorise settlement. | The claim version, approved amount and supporting decision. |
| **Auditor** | Acknowledge disclosed facts, inspect granted evidence and cast a sealed vote. | The panel decision and the votes revealed for that round. |
| **Bank** | Confirm the patient's payment to the hospital, then execute an authorised reimbursement separately. | The original payment evidence and the later payout reference. |

The [scenario cookbook](docs/scenario-cookbook.md) walks through four cases including a missing bank confirmation and a corrected appeal. The [policy lifecycle guide](docs/policy-premium-benefit-lifecycles.md) covers enrolment, premiums, reconciliation and benefits.

---

## Architecture

```mermaid
flowchart TD
    UI["Role-based web workspaces"] -->|Signed session| GW["Next.js server and Fabric Gateway"]
    GW -->|Submit or query| CC["Go chaincode on Hyperledger Fabric"]
    CC -->|Verification request| OR["Three Oracle workers"]
    SRC["Hospital, regulator and bank sources"] -->|Signed records| OR
    OR -->|Commit and reveal| CC
    CC -->|Exceptions| PANEL["Four assigned auditors"]
    PANEL -->|Sealed votes| CC
    CC -->|Approved claim version| PAY["Insurer authorisation and bank payout"]
    PAY -->|Settlement record| CC
    CC -->|Peer readback| VERIFY["Independent dossier verifier"]
    GW -->|Exported dossier| VERIFY
```

### How a claim reaches settlement

1. **Bind the claim to a bill.** The insurer checks patient association. Chaincode checks coverage, the episode revision and the amount payable. A corrected appeal creates a new claim version.
2. **Check the sources.** Workers verify signatures, follow derivation links and compare records with anchored Merkle roots. A mirror can keep a source available, but it adds no independent evidence.
3. **Agree on the facts.** Each worker commits a digest before revealing its result. Two of three must agree exactly on the facts and routing decision. The first accepted reveal closes commitments. Chaincode also checks the signed licence, accreditation, tariff and bank payment contents under the rules pinned to the request.
4. **Route uncertainty to people.** An eligible claim can wait up to 180 seconds for independent payment evidence in the demo. Missing evidence, failed agreement or a material risk flag can trigger review. Four assigned auditors vote in two stages. Three approvals accept the claim and two rejections reject it.
5. **Settle and verify.** The bank checks the current approval certificate and insurer authorisation before executing the simulated transfer. A reviewer can compare a disclosed dossier against a separate peer's ledger record.

### Data and trust boundaries

| Boundary | Enforcement |
| :--- | :--- |
| Browser and server | The browser holds a signed HTTP-only session. Enrolled Fabric signing keys stay on the server. Go chaincode enforces permissions and ledger transitions. |
| Medical evidence | Encrypted documents stay off-ledger. Private collections hold restricted facts. Shared hashes let authorised reviewers check a disclosure against the original. |
| Banking | The Bank and Insurer both endorse private banking writes. The signer that confirms a patient's payment has a separate role from the one that executes settlement. |
| Risk scoring | Workers run an integer Explainable Boosting Machine (EBM). Its score guides routing. It cannot authorise a transfer. |
| Independence | The three workers share one Oracle organisation and one host in the demo. Matching outputs demonstrate reproducibility under that setup. They do not establish operational independence. |

[Evidence security](docs/evidence-security.md) · [Private banking and Merkle proofs](docs/evidence-merkle-and-private-banking.md) · [Oracle protocol](docs/oracle-consensus.md) · [Formal model](formal/oracle-v3/)

### Technology stack

| Layer | Technologies | Source |
| :--- | :--- | :--- |
| Web application | Next.js 16, React 19, TypeScript, Tailwind CSS 4, Zod, Tesseract.js | [Web](apps/web/) |
| Ledger access | Fabric Gateway, gRPC, server-side identities, event projections | [Application services](apps/web/lib/) |
| Network | Hyperledger Fabric, five business peers, Raft ordering, LevelDB, Docker | [Network](network/) |
| Smart contracts | Go 1.26.12, chaincode as a service, private data collections | [Contract](chaincode/insurance-contract/src/) |
| Evidence and consensus | Node.js 24, Ed25519, Merkle proofs, commit–reveal voting | [Workers](services/oracle-worker/) · [Adapters](services/integrations/source-adapters/) |
| Model development | Python, EBM, XGBoost, TabM, integer inference in Node.js | [Benchmarks](benchmarks/ml-v2/) |
| Verification | TLA+, TLC, Python dossier verifier, Vitest, Playwright, Go tests | [Models](formal/) · [Verifier](tools/verify-dossier/) · [CI](.github/workflows/quality.yml) |

---

## Results

**Stronger evidence checks reduced incorrect approvals and increased the workload for auditors.** In a replay of 288 synthetic cases, we fixed the model advice at automatic approval and varied the evidence policy. The panel could review 144 cases.

| Evidence policy | Incorrect automatic approvals | Cases requiring review | Unresolved |
| :--- | ---: | ---: | ---: |
| Shared snapshot | 180 | 8 | 0 |
| Multiple sources | 72 | 128 | 0 |
| Multiple sources with origin checks | 24 | 176 | 32 |

The remaining errors involved a hospital and a claimant agreeing on a false amount. This experiment motivated the separate bank check in the current workflow. [Inspect all 12 scenarios and assumptions](docs/results/oracle-v2-phase3-2026-11-25.md).

### What the risk model learned

- **Claim risk.** At a 20% review budget across 15,012 held-out synthetic claims, the EBM selected 53.4% of injected loss, compared with 51.8% for trained XGBoost and 46.2% for TabM. The 95% interval for the paired cost difference against trained XGBoost included zero. The cost advantage remains uncertain.
- **Unfamiliar hospitals.** EBM ranking performance fell from 0.8005 AUROC on test hospitals to 0.5488 on the sealed hospital group. Reproducing a score exactly does not guarantee that it transfers to new billing patterns.
- **Provider ranking.** A separate offline study used 558,211 Medicare claims across 5,410 providers to examine the effect of billing volume. Provider labels and scores stay out of the live claim decision.

[Study design](docs/ml-v2/PREREGISTRATION.md) · [Model comparisons](docs/ml-v2/RESULTS.md) · [Dataset guide](datasets/hybrid-v1/README.md) · [Sequence 6 verification](docs/results/ml-phase4b-closeout-2026-12-01.md)

---

## Getting started

### Explore a fresh clone

Use Git and Node.js 24 for the quickest local check. The workflow explorer runs without Docker, a ledger, credentials or the earlier Ethereum repository.

```bash
git clone https://github.com/kazi-kamruddin/ClaimAccord.git
cd ClaimAccord
node formal/insurance-workflow/check-model.mjs --no-write
```

The [workflow explorer](formal/insurance-workflow/) checks seven invariants across 544 reachable states in a bounded model. To inspect the payment-specific model, follow the [Oracle V3 instructions](formal/oracle-v3/) for Java 17 and the TLC tools.

### Work on the web application

From the repository root, install the locked dependencies and run the web checks.

```bash
npm --prefix apps/web ci
npm --prefix apps/web run typecheck
npm --prefix apps/web test
```

For local development, copy [`apps/web/.env.example`](apps/web/.env.example) to `apps/web/.env.local`, generate a private `AUTH_SECRET` of at least 32 characters and configure the gateway for your development network. Start the development server with `npm --prefix apps/web run dev`. Ledger-backed actions require a running network and enrolled identities. See the [web guide](apps/web/) for configuration.

## Live demo

**Use this path only on a provisioned demonstration host.** A public clone omits the retained ledger volumes, enrolled identities, private credentials and local operating history. Keep the original material under `data/dev-lite/` and `network/organizations/` private. If preflight reports missing material, stop and recover the original inputs. Regenerating identities breaks continuity with the retained ledger.

| Component | Retained configuration |
| :--- | :--- |
| Channel | `insurance-dev-lite-190` · LevelDB · five business organisations |
| Chaincode | `insurance-contract_1.11.0-ml` · lifecycle sequence 6 · shared Go service |
| Decision policy | `verify-before-pay-v3` · E4 integer EBM · predicate version 1 |
| Services | Three Oracle workers and seven signed-source adapters, including the bank listener on port 3414 |
| Web | [Workspace](http://127.0.0.1:3219/workspace) · [Presenter board](http://127.0.0.1:3219/showcase) |

Use Windows PowerShell, Ubuntu on WSL and Docker Desktop. Prepare the standalone web build with `npm --prefix apps/web run build` while Fabric is stopped. Run the following from the repository root, proceeding only after preflight passes.

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\dev-lite-preflight.ps1 -R2Demo
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\r2-demo.ps1 Start
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\r2-demo.ps1 Status
```

Check for **HEALTHY**, sequence 6, five peers, three workers and seven adapters. Before submitting a claim, refresh the synthetic Hospital 2 history.

```powershell
node benchmarks/ml-v2/demo-history/import.mjs --top-up
```

Open the [workspace](http://127.0.0.1:3219/workspace) and follow the [scenario cookbook](docs/scenario-cookbook.md). Use `Start -Onboarding` for new customer enrolment. For inspection only, use `Start -ReadOnly` instead of `Start` and skip the history update. This leaves event consumption and source publishing off.

Stop the supervised services while retaining the ledger volumes.

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\r2-demo.ps1 Stop
```

[Preflight checklist](docs/defence-checklist.md) · [Operations runbook](docs/ml-v2/PHASE3_RUNBOOK.md) · [Deployment provenance](docs/provenance.md)

---

## Verification

Run these checks from the repository root after installing the web dependencies. Use Python 3.12 with pytest for the verifier tests. The Go script uses the pinned toolchain inside WSL. Run resource-intensive builds and model checks with the demonstration stack stopped.

```powershell
# Web quality and production build
npm --prefix apps/web run lint
npm --prefix apps/web run check:worker
npm --prefix apps/web run build

# Oracle protocol, model inference and signed sources
npm --prefix services/oracle-worker run check
npm --prefix services/oracle-worker run check:xgboost
npm --prefix services/oracle-worker test
node --test services/oracle-worker/test/ml-v2/*.test.mjs
node --test services/integrations/source-adapters/test/*.test.mjs

# Chaincode and independent dossier checks
wsl --exec bash chaincode/insurance-contract/scripts/test.sh
python -B -m pytest tools/verify-dossier -q -p no:cacheprovider
```

To verify an exported claim, use the [dossier guide](tools/verify-dossier/) to obtain a disclosure and a separate peer readback. Substitute your local file paths below.

```powershell
python -B tools/verify-dossier/verify_dossier.py .\dossier.json --readback .\readback.json --require-readback
```

[GitHub Actions](.github/workflows/quality.yml) runs code checks on pushes and pull requests. Live browser and settlement tests run locally because they depend on enrolled identities and a provisioned network.

## Repository map

```text
ClaimAccord/
├── apps/web/                       Role workspaces, Gateway and browser tests
├── chaincode/insurance-contract/    Go contract, collection rules and tests
├── network/                        Fabric configuration and lifecycle scripts
├── services/
│   ├── oracle-worker/               Evidence checks, inference and consensus
│   └── integrations/source-adapters/ Signed source services and mirrors
├── benchmarks/                     Model studies and workflow experiments
├── formal/                         TLA+ specifications and model checkers
├── tools/verify-dossier/           Independent verification of exported claims
├── scripts/                        Demo supervision, preflight and verification
└── docs/                           Runbooks, design records and experiment logs
```

<details>
<summary><strong>Further reading and historical deployments</strong></summary>

- **Business rules** · [Partner agreements and hospital invoices](docs/partner-agreements-and-hospital-invoices.md) · [Adjudication and appeals](docs/distributed-adjudication.md)
- **Operations** · [Event processing](docs/event-driven-operations-and-research.md) · [Dev-lite deployment](docs/dev-lite-medical.md) · [Privacy and benchmarking](docs/privacy-formal-benchmarking.md)
- **Research history** · [Earlier ML evidence](docs/paper/ml-evidence.md) · [Sequence 4 record](docs/results/session-c-2026-11-26.md) · [Phase 1 baseline](docs/results/phase1-baseline-2026-09-26.md)
- **Earlier environments** · [November candidate](docs/candidate-demonstration.md) · [Legacy CouchDB demonstration](docs/local-demonstration.md) · [Archive](docs/archive/README.md)

The [legacy network guide](network/README.md) and [Phase 1 verification script](scripts/verify-phase1.ps1) cover earlier deployments. These profiles use different channels, deployment scripts and credentials. Keep them separate from the retained sequence 6 network.

</details>
