# Datasheet for the Fabric hybrid Medicare archive

## Motivation

Fabric retains this archive for weak-label provider audit prioritisation and reproducible protocol workloads. It combines a public Medicare-format benchmark with explicitly injected scenarios. Gebru et al., *Datasheets for Datasets* (2021), supplies the structure for this document.

## Composition and collection

The four original Kaggle CSVs contain 558,211 claims (40,474 inpatient and 517,737 outpatient), 5,410 providers (506 labelled `PotentialFraud=Yes`), 138,556 beneficiaries and 100,737 distinct physicians across the attending, operating and other physician fields. Claim starts range from 27 November 2008 to 31 December 2009, about 13 months. Reimbursements are in USD and the diagnosis and procedure columns use undotted ICD-9-compatible forms, with shorter numeric procedure values in the export. The 11 chronic-condition fields, Part A/B coverage months, coding and years are consistent with CMS DE-SynPUF. The Kaggle uploader does not document the source of the records or how `PotentialFraud` was assigned. Schema similarity supports a provenance inference with that qualification.

Source inventories, licence and file fingerprints are retained in [upstream-manifest.json](upstream-manifest.json). The [fact script](../../benchmarks/ml-v2/dataset_facts.py) recomputes the counts, date bounds, code syntax and rank statistics into `data/research/ml-v2/dataset-facts.json`.

## Preprocessing and confounds

The historical manifest records a 64/16/20 provider partition, train-derived thresholds, earlier-day-only history within partitions, and paired untouched and injected test copies. The 4,995-row runtime sample comes from training. The matched 5,000-row workload adds five synthetic presets, as identified in [comparison-manifest.json](comparison-manifest.json).

Ranking all labelled providers by total reimbursed, without fitting a model, gives ROC AUC **0.938**, average precision **0.686** and recall **0.852** at 20% capacity. Claim count alone gives AUC **0.810**, AP **0.400** and recall **0.593** at that capacity. Median claims per positive and negative provider are **155.5** and **27**, respectively. Across the raw data **91,653** beneficiaries use multiple providers. The historical train and test provider partitions share **41,627** beneficiaries, as reported by the upstream manifest. Omit beneficiary identifiers from model inputs and report the held-out beneficiary-overlap slice when evaluating Task P.

## Label ladder

| Label | Unit | Producer | Evidence it supports | Unsupported inference | Storage |
| --- | --- | --- | --- | --- | --- |
| Kaggle `PotentialFraud` | Provider | Kaggle uploader, method undocumented | Weak-label provider ranking comparison | Claim fraud, proven provider misconduct | `raw/Train-1542865627584.csv`, `PotentialFraud`; claim-level annotation `providerPotentialFraud` in the historical processed JSONL |
| Injected scenario flag | Synthetic or modified claim | Versioned dataset generation | Detection of a known simulated intervention under the specified design | Real-world fraud rate or clinical truth | `processed/{train,calibration,test-untouched,test-attacks}.jsonl`, `scenarioInjected`, `scenarioType` and `controlledAttackTruth`; Task C split JSONL `label`, `family` and `strength` |
| Auditor panel decision | Claim review round for a claim version | Assigned auditors under the ledger quorum | Governed approval or rejection for the reviewed version | Independent investigation finding | `claimReview` and `auditorDecision` chaincode assets, written by `recordAuditorDecision` in `chaincode/insurance-contract/src/adjudication.go` |
| Insurer investigation finding | Channel, chaincode, claim ID and version | Configured insurer investigator | Independently grounded SUBSTANTIATED, DISMISSED or INCONCLUSIVE finding with a basis digest | General population fraud rate or truth for uninvestigated claims | `MEDICAL_FINDINGS_ROOT/<sha256>.json`, kind `INSURER_INVESTIGATION_FINDING_V1`, in `apps/web/lib/fabric/research-finding-store.ts`; root read by `apps/web/app/api/medical/investigation/route.ts` |

## Amount units

| Input | Calculation | Output | Source |
| --- | --- | --- | --- |
| Historical benchmark reimbursement in USD | Divide by 10,000 USD per demo unit | `usd-demo-scale-v1` demo units | `upstream-manifest.json` → `amountNormalization` |
| Fabric demo amount in BDT minor units (poisha) | Divide by 10,000,000 minor units per model unit | Frozen adapter model units | `services/oracle-worker/src/xgboost.mjs` → `adapterContract.amountMinorPerModelUnit` |

Both divisions define research conventions. They provide no currency conversion. Live BDT risk scores do not represent fraud probabilities.

## Uses, distribution and maintenance

Use the archive for provider audit prioritisation under weak labels and for protocol workload comparisons. Do not claim real-world fraud accuracy, clinical truth or fraud probabilities for live BDT claims. The source licence recorded at acquisition is CC0 (public domain as displayed by Kaggle). The Fabric checkout keeps the raw, processed and runtime payloads in ignored local directories. Restore these from the retained Fabric archive and run the verifier in [README.md](README.md). Keep new analyses, regenerated workloads and their manifests separately versioned. Retain source and output fingerprints for each evaluation.
