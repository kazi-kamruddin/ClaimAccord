# Phase 1 pre-registration

Frozen on 30 November 2026 (Asia/Dhaka) before study model fitting. The environment smoke test uses a separate random toy dataset whose predictions are never used in the study.

## Frozen inputs

| Artifact | Identity |
| --- | --- |
| Task C, 50,040 synthetic targets | `data/research/ml-v2/task-c-52bf7de7600c/manifest.json`, SHA-256 `73342733f22adaa1cd1f0da0bc0737c2d8c74e6d4a621d3ea335775db6df8e1d` |
| Generator source identity | `67bc0d85c73df694bab6d8d76f5e900965f3f481194f40be689ed3003cccd132` |
| Task P, 5,410 weak-labelled providers | `data/research/ml-v2/task-p-767f590c9fec/manifest.json`, SHA-256 `3b3f926928e68eeeba45c53566453bef94adbfae57dec258e5c5746197c64cdc` |
| [Scenario specification](SCENARIOS.md) | `fa1ec03ae9d87d8dca90bbf77b9b23c5bd58ba780fb4552c7a7b01dfd9c70ee7` |
| [Frozen triage policy](../../services/oracle-worker/frozen/triage-policy.json) | `0cb01b4fd4d8a7acf352795a3ac35a3a462a862c42e5c1747ed6c7c78a8e542b` |

The Task C model matrix is exactly the 40 float32 values in the frozen manifest order, supplied by `evaluateV2` and the scorer's frozen Hawkes and OOD functions. Exclude labels, evidence availability, identifiers, family, strength, loss and raw source records. Task P uses the exact 45 manifest `features` in order, including the two explicit log-volume features. Exclude provider ID, label, overlap, size tercile and raw baseline columns. The code vocabulary, demographic definitions and training graph reference are fixed in the Task P manifest. Neither data task calibrates on test or sealed data. The sealed split remains closed until every fit, calibration and operating rule is frozen. Task P remains an offline weak-label comparison.

## Training and model selection

Use CPU with one compute thread and seed 20261130 (Python, NumPy, estimator and torch). For training-only selection use three deterministic folds, assigning hospitals in Task C and individual providers in Task P by `uint64be(SHA256("ml-v2-inner-v1:" + id)[0:8]) mod 3`. Fit every transform within each fit fold. Use mean fold AP from the quantised raw rank score, breaking ties by listed grid order. Refit the selected configuration once on the full training split. Use unresampled data. All other parameters use the pinned library defaults except where specified below. Only the three deployment candidates enter the winner rule.

| Family | Fixed budget and grid |
| --- | --- |
| Bernoulli NB | Training medians and binarisation by strict greater-than, `fit_prior=true`, alpha in {0.5, 1.0, 2.0}. Offline starter baseline. |
| XGBoost | Binary objective, histogram CPU training, 64 boosting rounds, maximum depth {2, 3}, learning rate {0.05, 0.10}, subsample 1, column subsample 1. |
| EBM | At most 1,000 boosting rounds, 64 main-effect bins, 16 bins per interaction axis, 4 outer bags, no inner bags, learning rate 0.03, pairwise interactions {0, 5}. |
| TabM | Numeric inputs only, `tabm-mini`, width 256, 16 heads, hidden blocks {2, 3}, ReLU, dropout 0, one output logit per head, no learned numeric embeddings. AdamW learning rate {0.0005, 0.001}, weight decay 0.0001, 12 epochs, batch size 256, seeded shuffle. Train BCE per head, average head margins for ranking. Standardise from fit mean and population SD, using 1 for a constant column, then clip to ±8. |

[InterpretML EBM parameters](https://interpret.ml/docs/python/api/ExplainableBoostingClassifier.html) · [TabM reference implementation](https://github.com/yandex-research/tabm)

## Calibration, conformal and OOD

Fit monotone isotonic calibration on the calibration split from the integer model's raw score to the positive label. Represent the fitted breakpoints in score units and probability values in billionths. Clamp outside the breakpoint interval. Use piecewise-linear interpolation with integer division and the rounding below. Use the integer probabilities as inputs to all evaluation metrics and conformal calculations.

On the separate conformal split, compute nonconformity as `p` for label 0 and `1−p` for label 1. For each label separately, fix the inclusive threshold as order statistic `ceil((n_y+1)*0.9)` (1-indexed). If that rank exceeds the available observations, admit that label for every case. Include labels whose integer nonconformity is at or below their class threshold. Empty and two-label sets are uncertain, and singleton sets indicate one class. Report empirical coverage per class and set sizes. Hospital clusters and the sealed shift limit exchangeability, so nominal coverage does not guarantee coverage there.

Fit pooled Mahalanobis OOD on training legitimate rows only. Standardise with their mean and population SD, with SD 1 for constant features. Estimate population covariance of the ±8-clipped z-scores. Add 0.05 to each diagonal before inversion. Threshold at the 99th nearest-rank percentile of **integer** squared distance on legitimate calibration cases only. Flag strictly greater distances. Use the same threshold without refitting in test and sealed. The existing frozen `ood_distance` input in Task C remains one of the 40 serving values. The added OOD flag is a distinct diagnostic.

## Integer artifact contract

Use deterministic nearest rounding with exact half ties away from zero. Every rescaling of a signed integer uses the same rounding on an exact signed quotient. Export signed decimal integer strings to canonical JSON and evaluate the arithmetic with BigInt in JS and unbounded Python int. Convert the frozen float32 serving input's exact binary value to the scaled integer once at the boundary. Use the same rule for Task P numeric inputs. All score operations following feature ingress use integer arithmetic.

| Component | Fixed scales and operations |
| --- | --- |
| Shared input | Feature units of 10⁻⁶. Clamp missing data as specified by the model after validating the input contract. Reject nonfinite feature inputs or export coefficients and invalid shapes. |
| XGBoost | Thresholds in feature units, strict less-than and explicit stored missing branch. Leaves and base margin in 10⁻⁶ margin units. Sum before calibration. |
| EBM | Numeric bin edges in feature units, half-open bins with explicit missing, underflow and overflow handling. Scale the intercept, lookup entries and pairwise tables to 10⁻⁶ margin units. Compute explanations from the exact table sum. |
| TabM | Scaled means and inverse SDs at 10⁶. Matrices, biases, BatchEnsemble factors, activations and final head logits at 2²⁰. Standardise via scaled integers, clip input to ±8 and use exact ReLU after each hidden affine. Accumulate affine products before one rounding per dot product, then add bias. Round elementwise multiplication once at each input/output factor. Sum all head logits before one rounded division by 16. Translate any learned affine ensemble scaling into these operations with preserved order. |
| Mahalanobis | Standardisation uses feature units and inverse SD at 10⁶. Round and clip z-scores to ±8 in units of 10⁻⁶. Inverse covariance coefficients at 10⁹. Use the full symmetric BigInt quadratic form and compare with the stored percentile at its exact 10²¹ scale. Clip tiny negative squared values to zero before thresholding. |
| NB and probability tables | Export NB class log-odds and per-feature contributions at 10⁶. For all four families use calibrated probabilities and conformal thresholds scaled by 10⁹, with exact integer interpolation and inclusive conformal comparisons. |

Phase 2 must check byte-for-byte integer prediction parity on every held-out row across Python and three independent Node processes. Official metrics use integer artifacts. A parity failure invalidates the affected result pending the amendment process.

## Evaluation and winner rule

Rank eligible held-out claims by calibrated integer risk descending, raw integer margin descending, then ASCII claim ID ascending. Apply mandatory integrity rules first and exclude hard blocks from the capacity denominator. Report actual selected count and hard-block count. At the cohort's natural prevalence, review the top `floor(budget*eligible_count)` using each capacity and report mandatory review separately if it consumes the budget. The winner point estimate pools Task C test and sealed and uses 20% capacity. Minimise per-eligible-claim expected cost `(10*FN + 1*FP + 0.25*(TP+FP))/N`. A cost tie is resolved by incumbent XGBoost, then EBM, then TabM. Report the paired 95% percentile interval for cost differences across 1,000 bootstrap draws with fixed seed 20261130. Resample hospitals with replacement within test and sealed, using the same draws for all models and recomputing the capacity selection; use draw order as the duplicate-ID tie-break. Also report a sensitivity interval clustering the connected hospital groups induced by shared patients.

For D8, at target prevalence π ∈ {1%, 5%, 12%} and review budget B ∈ {5%, 10%, 20%}, use the same frozen ranking. Scan the held-out score ordering to the boundary where `π*TPR+(1−π)*FPR` reaches B. Use fractional inclusion of the boundary rank for expected rates. Compute reweighted precision as `π*TPR/(π*TPR+(1−π)*FPR)` and expected cost from `10*π*(1−TPR)+(1−π)*FPR+0.25*B`. Report natural-prevalence metrics, AUROC, AP and the realised workload. The Task C headline is the fraction of injected fraud money caught, `sum(selected*lossMinor)/sum(lossMinor)`, allowing fractional inclusion only at the reweighted boundary. Report the fractions on test and sealed separately as well as pooled.

For D6 compare against total reimbursement and claim count on Task P, using the train-only size cut points 15 and 61. Report paired intervals and positive counts per tercile. A superiority claim requires beating both baselines within terciles. For cells with fewer than 10 positives report the sparse estimate and use a complementary deterministic size-matched comparison, pairing each positive to up to five negatives from its tercile by smallest absolute count difference then provider ID, with replacement. For D7 repeat evaluation over the frozen bottom-quartile overlap slice. Report how many providers have zero overlap and omit class-dependent metrics when a class is absent. For D9 report recall and caught loss separately for every family × strength cell, including the hard and both sealed families, under the frozen operating ranking. Report observed breakpoints and counts without tuning the generator.

## Evidence-or-review simulation

Trigger one S-D request for a dependent INSUFFICIENT fact or an uncertain conformal set, after hard integrity checks. Apply the trigger to the complete set, including the empty set. S-D must be independently verified. A matching response allows reevaluation of the dependent finding. Cases still lacking approval eligibility, including an uncertain conformal set that remains uncertain, go to PANEL_REVIEW. A response deadline of 48 hours from request creation ends the case's evidence window. Send absent, unverified or late responses to PANEL_REVIEW at the deadline. Separate the synthetic verified absence signal from failed retrieval and report both. OOD or singleton `{fraud}` bars automatic approval and leads to review. At review capacity defer overflow without approving it. Use arrival UTC date as the planning window and report holds separately.

Compare (1) evidence-or-review with those gates, (2) all-uncertain → panel without an evidence request and with the same gates, and (3) request-all-evidence with the same deadline, a coverage upper bound. In the offline simulation, available payment evidence arrives after 24 hours and verifies, with missing payment evidence closing at 48 hours. Assume an ideal panel on admission for this controlled simulation; report this assumption and report claims still held separately. Report wrong payouts, panel load and delayed legitimate claims.

Apply missed fraud cost 10, false escalation cost 1 and manual review cost 0.25 from the frozen policy. Charge `evidenceRequestCost=0.10` per emitted request for an automated independent lookup. Charge `legitimateDelayCost=0.10` per legitimate claim per 24 hours of evidence or capacity delay, prorated and counted once per elapsed interval, to model resolution time separately from review work. These are dimensionless simulation costs.

## Amendments

Record any post-freeze change here with its date, reason and preceding hash. Preserve the prior frozen body and append changed requirements in the entry. Recompute the checksum file to record the new artifact hash. Report any change that follows exposure to test or sealed results.

- **30 November 2026.** A second pass through the archived hybrid v1 pairs fixed the observed amount replacements, date shift and used-invoice counter in SCENARIOS.md. This amendment uses only the old hybrid archive. Task C and Task P identities, generator inputs and evaluation rules are unchanged. Preceding registration SHA-256: 36f7d1f4d9bcac8378c2727c0504471017f4af3f9cb838685946be45f24924cb. Amended scenario SHA-256: 7fdecade98d08758d8e88b1c1b621a6293b5a5b192e394be5d300eb7b1d3b3f8. The new registration SHA-256 is in PREREGISTRATION.sha256.

- **30 November 2026, Phase 2, pre-exposure.** Add two reporting-only comparisons. Score the frozen fabric-xgb-synthetic-v1 reference on Task C test and sealed using its own frozen scorer, calibration and conformal sets with the identical 40 feature inputs. Report the same Task C metrics and omit this reference for Task P. For the selected EBM configuration, measure mean absolute term contributions on each training-only inner validation fold. Report all three pairwise Spearman correlations over the union of term names (a term absent from a fit has zero contribution) and top-10 overlap counts, ordering equal contributions by term feature indices. Neither addition enters model selection or the winner rule. Preceding registration SHA-256: 9be9a835bd76001adee92f95281884e7269c643e26805db67ff34cb9ab460668.

- **30 November 2026, Phase 3, POST-EXPOSURE EXPLORATORY.** Evaluate policy v3 after the confirmatory Task C outcomes were opened. Set the EBM threshold using the Task C calibration split and the frozen 20% ranking boundary. Record the realised rate under the inclusive threshold. The rule checks required evidence, model risk, OOD and the fraud singleton before requiring independent payment. The simulation keeps the Phase 2 UTC windows, evidence delays, review and delay costs, and ideal panel. This addition changes no confirmatory metric, comparator, or winner. Preceding registration SHA-256: a60d78f3e9163025972f7744a538f7dac6c5c2c96000b79ce08f233f2e959e17. Replay with phase3_policy_replay.py.

- **30 November 2026, Phase 3, POST-EXPOSURE EXPLORATORY.** Replay the legacy v2 diagnostic decision without payment verification, first with the frozen Fabric XGBoost scores and their deployed threshold and then with the frozen EBM scores and the accepted Phase 3 threshold. Reuse the same Task C claims, case facts, UTC review budget, ideal panel, and cost assumptions. Hold counts describe unresolved claims at the common evaluation horizon. Prior registration SHA-256: e093f1f39eefc5c3b4bad8f0cd676f5bb1e847f00c92104591c70074118c44e8.
