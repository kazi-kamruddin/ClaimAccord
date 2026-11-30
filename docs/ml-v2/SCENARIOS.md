# Phase 1 scenario specification

ML is evaluated only on MODEL-class scenarios.

## Historical `blockinsure-scenario-v1`

The [upstream manifest](../../datasets/hybrid-v1/upstream-manifest.json) specifies 12% injection targets in training and calibration, zero in untouched test and 50% in the paired injection test. The parameters below describe observed changes in the retained aligned pair `processed/test-{untouched,attacks}.jsonl`. This checkout retains the outputs and manifest. The original injection source and its complete parameter distributions are unavailable.

References use PDF page numbers in `reference/papers`: Ismail and Zeadally (2021), *Block-HI*, Fig. 1, PDF pp. 2–3 (printed pp. 37–38). Islam et al. (2025), *Fraud Detection in Privacy Preserving Health Insurance System Using Blockchain Technology*, §2.3, PDF pp. 3–4. Zhou et al. (2023), *FraudAuditor*, PDF pp. 4–6 (printed pp. 2852–2854).

| Scenario | Type and literature mapping | Archived perturbation | Catcher |
| --- | --- | --- | --- |
| USED_INVOICE | Reuse, Islam §2.3 multiple and duplicate claims | Invoice and record set to USED; counter becomes max(previous count, 2), verified on all 6,785 paired cases | RULE |
| CANCELLED_RECORD | Invalidated documentation control, Block-HI Fig. 1 claim-content integrity is the broader motivation | Invoice and record set to CANCELLED | RULE |
| INFLATED_AMOUNT | Inflated billing, Islam §2.3 and Block-HI billing manipulation | Replaces the bill with 0.2400 demo units for 6,369 outpatient cases and 4.9709 for 510 inpatient cases, retaining the reference band. The paired replacement is not uniformly an increase. An above-band case can also hit a rule. | MODEL |
| DATE_MISMATCH | Misrepresented service timing, Block-HI pp. 2–3 service-time validation | Invoice date shifted forward 45 days for all 6,789 paired cases | RULE |
| BLACKLISTED_HOSPITAL | Licence eligibility control, Block-HI Fig. 1 provider-fraud category as broad motivation | Licence set to BLACKLISTED | RULE |
| NEAR_DUPLICATE | Re-billing with a changed identifier, Islam §2.3 duplicate billing | `nearDuplicateAdvisory=true` | MODEL |
| PROVIDER_COMPROMISE | Abnormal provider billing, Block-HI Fig. 1 and Kaur et al. (2026), Table 2, PDF p. 6 | `providerVelocityAnomaly=true`; `compromisedProvider=true` with latent probability 1 | MODEL |
| NOISY_RECORD | Data-quality control, Kaur et al. (2026), data preprocessing, PDF p. 7 | `isMissingOrNoisy=true`, quality NOISY, invoice SUSPICIOUS | Data quality |

## Generator v2, specified before implementation

Synthetic hospitals use the two DIAGNOSTIC and INPATIENT tariff profiles in `apps/web/e2e/demo-seed.spec.ts`. Their amounts are 300,000–4,500,000 and 4,000,000–15,000,000 poisha for the Dhaka-style profile, and 250,000–4,000,000 and 3,500,000–13,000,000 for the Chattogram-style profile. The two service enums and source shapes follow `services/integrations/source-adapters/fixtures/generate.mjs`. Each of 60 hospitals contributes 834 labelled targets over 834 days. Hospitals are allocated 30/6/6/12/6 across train/calibration/conformal/test/sealed. Assign 100 positive targets per hospital, uniformly without replacement. Cycle positive families and strength 1–5 independently using the positive ordinal and hospital offset. Sealed positives use the two sealed families exclusively. Cohort identities and patient pools are split-scoped. Hospital neighbours share patients within each split.

Use a seeded independent RNG. Baseline billing quantiles use a weighted blend of a case draw and a hospital-specific draw, with an independently sampled high-severity tail. Service mix is 85% diagnostic and 15% inpatient. Diagnostic stays are zero days. Inpatient stays are 1–12 days and correlate with billing quantile. Base amounts are always bounded by the active tariff. The same service and profile apply to matched same-hospital histories. Histories use strictly prior UTC days in the last 90 days. Supplemental visits are source context. Their dates and amounts are generated with the target, and they carry no target label into the extractor.

| MODEL family | Literature basis | Levels 1 through 5 |
| --- | --- | --- |
| In-range upcoding | Islam §2.3 upcoding, Block-HI Fig. 1 billing manipulation | Close 8/16/28/42/60% of the gap between base and tariff ceiling, scaled by 1.0 diagnostic and 0.7 inpatient. |
| Near-duplicate re-billing | Islam §2.3 multiple claims and duplicate billing | Same-hospital, same-service and same-diagnosis bill 13/9/6/3/1 days prior, with at most 18/12/8/4/1% amount jitter. Use a fresh invoice ID. |
| Unbundling and repeated itemisation | Islam §2.3 service unbundling | 1/2/3/4/5 prior same-hospital bills in the preceding 12 days. Components each charge 20–65% of the base target's amount, bounded by the tariff. |
| Cross-hospital patient-sharing ring | Zhou et al. PDF pp. 4–6 co-visits; Islam §2.3 provider/patient collusion | Ring of three adjacent hospitals with a pool of 20 shared patient tokens. Build 1/2/3/4/5 same-service prior visits at the two other hospitals over 18/14/10/6/5 days. |
| Gradual provider drift | Kaur et al. PDF p. 6, abnormal billing patterns, and Islam §2.3 inflated billing | Fill 10/20/32/45/65% of tariff headroom, multiplied by the within-cohort day fraction. Retain the normal intake and evidence process. |
| Phantom service with normal appearance | Islam §2.3 phantom billing | Use the same observable generation mixture as benign targets at every level. Levels change the designated loss weight to 20/40/60/80/100% of the submitted amount. S-A, S-B and S-C remain consistent. Omit independent S-D at all five levels. The claim-feature design intentionally provides near-zero direct signal. Verified S-D absence motivates REQUEST_EVIDENCE and does not establish fraud in a real workflow. |

### Sealed families

These instantiations were specified from literature ahead of model fitting and are exclusive to the sealed split.

| Family | Literature basis | Levels 1 through 5 |
| --- | --- | --- |
| Split billing across two hospitals | Islam §2.3 service unbundling and collusive duplicate billing. The two-hospital instantiation is a study design. | Shared patient and episode, with a component bill at the adjacent hospital 18/12/8/4/1 days earlier. That bill takes 15/25/35/45/50% of the base amount and the target takes the residual. Both bills stay within their respective tariffs. |
| Slow-drift upcoding below the ceiling | Islam §2.3 upcoding and Block-HI Fig. 1 billing manipulation | Close 3/5/8/12/17% of headroom using the squared within-cohort day fraction. |

### Benign comparators

Each hospital includes routine care, high-cost care, follow-ups, inter-hospital referrals and chronic frequent visitors in equal proportions up to rounding. High-cost care uses the upper 16% of the allowed tariff (Kaur et al., PDF p. 6, claim amount and codes as billing context). Follow-ups use one legitimate prior visit 3–14 days earlier with small billing variation. Referrals use a shared patient token and one distinct-service visit at the adjacent hospital 2–21 days earlier. Chronic frequent visitors have 3–6 prior visits spread across 42 days. Zhou et al., PDF pp. 4 and 11 discuss frequent or coincident legitimate visits and their effect on the detection problem. These controls are study constructions.

S-A supplies the invoice, S-B supplies active licence, accreditation and tariff, and S-C copies S-A with its declared lineage. S-D denotes independent simulated payment evidence and is withheld for the hard family. All source records are unsigned offline fixtures. Evidence availability, loss amounts, strengths and family metadata are excluded from the frozen feature vector.
