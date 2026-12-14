# Task C synthetic claim generator

Task C evaluates detection of injected billing patterns on a reproducible synthetic cohort. The generator builds target claims and earlier synthetic visits, then runs the Fabric Oracle worker’s frozen feature extractor. Every JSONL target contains 40 ordered float32 features, the injected label and family, strength, assigned loss, and unsigned fixtures for source availability. Labels, scenario metadata, loss and source availability stay outside the model inputs.

## Cohort and splits

The frozen run uses the integer seed `20261130`, 834 daily targets per hospital and a split-scoped Mulberry32 stream. Hospital IDs and patient namespaces are disjoint across splits. Patients can recur or appear at multiple hospitals within one split. The features use strictly earlier visits within 90 days.

| Split | Hospitals | Targets | Injected positives | Role |
| --- | ---: | ---: | ---: | --- |
| Train | 30 | 25,020 | 3,000 | Fit models and select configurations |
| Calibration | 6 | 5,004 | 600 | Calibrate scores and pin operating thresholds |
| Conformal | 6 | 5,004 | 600 | Estimate prediction sets |
| Test | 12 | 10,008 | 1,200 | Evaluate the six familiar positive families |
| Sealed | 6 | 5,004 | 600 | Evaluate the two held-out positive families after the study rules are fixed |

Benign targets include routine care, high-cost care, follow-ups, referrals and chronic visits. They have strength 0. All positive families use strengths 1–5. The strength controls a family-specific change.

| Positive family | Split availability | Strength mechanism |
| --- | --- | --- |
| `upcoding` | Train, calibration, conformal, test | In-range amounts move towards the ceiling by increasing fractions of the remaining gap |
| `near-duplicate` | Train, calibration, conformal, test | A prior similar bill moves closer in time and amount |
| `unbundling` | Train, calibration, conformal, test | One to five earlier component bills |
| `ring` | Train, calibration, conformal, test | One to five prior visits at the other two hospitals in a synthetic ring, over a narrowing time window |
| `provider-drift` | Train, calibration, conformal, test | Within-cohort billing increases grow by stronger daily drift |
| `phantom` | Train, calibration, conformal, test | Ordinary-looking claim features with missing S-D payment evidence and assigned loss from 20% to 100% of the bill |
| `split-billing` | Sealed only | A component bill at an adjacent hospital takes a larger share and moves closer in time |
| `slow-drift` | Sealed only | Billing climbs within the tariff with a quadratic time trend and a stronger ceiling fraction |

The two tariff profiles alternate by hospital. Amounts are in poisha.

| Profile | `DIAGNOSTIC` | `INPATIENT` |
| --- | ---: | ---: |
| Dhaka-style | 300,000–4,500,000 | 4,000,000–15,000,000 |
| Chattogram-style | 250,000–4,000,000 | 3,500,000–13,000,000 |

The manifest includes descriptive Kolmogorov–Smirnov distances for benign Task C targets and archived aggregate Medicare benchmark histograms. The measures are within-source standardised log amounts, stay days and strictly prior 90-day visits. S-A provides an invoice, S-B licence, accreditation and tariff records, S-C a receipt derived from the invoice, and S-D independent simulated payment. The synthetic token key is a public test constant. The Fabric repository’s `docs/ml-v2/SCENARIOS.md` records the full definitions and strength values.

## Byte-identical regeneration

Use Node.js `24.16.0` from the repository root with the input paths and hashes in the reproducibility manifest. The generator uses Node built-ins and the included Oracle worker source and frozen assets. The scorer also reads the three local proof adapter sources by filename to compute its identity. The aggregate reference must be available at `data/research/ml-v2/dataset-facts.json` with its exact manifest hash. The Fabric repository’s `benchmarks/ml-v2/dataset_facts.py` can rebuild it with Python 3.11 or later when the four hash-checked input CSV files from `datasets/hybrid-v1/upstream-manifest.json` are available. The generator reads the aggregate reference, including for the smoke test. [Reproducibility manifest](reproducibility-manifest.json)

```sh
node --test benchmarks/ml-v2/generator/generator.test.mjs
node benchmarks/ml-v2/generator/generate.mjs --seed 20261130 --cases-per-hospital 834
```

The second command writes `data/research/ml-v2/task-c-52bf7de7600c/`. It generates all five splits in a temporary directory before promotion. If the target directory already exists, it regenerates the files and verifies them against the existing bytes. Use at least 150 MB of free space for each copy of the outputs. To regenerate independently with the existing reference input, supply a fresh output directory through the generator API.

```sh
node --input-type=module -e 'import { generate } from "./benchmarks/ml-v2/generator/generate.mjs"; const {dir,hash}=generate({seed:20261130,casesPerHospital:834,outputRoot:"data/research/ml-v2/reproduction"}); console.log(dir,hash);'
```

The manifest hash should be `73342733f22adaa1cd1f0da0bc0737c2d8c74e6d4a621d3ea335775db6df8e1d`. Compare the SHA-256 of every file with the reproducibility manifest. Preserve source bytes and line endings because generator source hashes form part of the dataset identity. The JSONL outputs use UTF-8 and LF.

## Hospital 2 demonstration history

The hospital-2 rehearsal history calls the same `buildSplit` function on the calibration layout with the string seed `demo-history-hospital-2-v1`. It uses the same length of 834 targets per hospital as Task C and a distinct random stream. The rehearsal selects benign originating records at synthetic site `HSP-MLV2-032`, rebases dates to 30 November 2026, keeps the prior 90 days and namespaces the patient references for hospital-2. Its canonical 186-row digest is recorded in the reproducibility manifest for provenance. The rehearsal plan lives at `benchmarks/ml-v2/demo-history/plan.mjs` in the Fabric repository. The Task C generator and its release inputs work independently of the rehearsal and Fabric.
