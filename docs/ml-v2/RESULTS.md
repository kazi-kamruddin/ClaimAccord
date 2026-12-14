# Phase 2 offline study results

## Winner at 20% review capacity

**EBM** has the lowest pooled Task C expected cost among the three deployment candidates.

| Model | Cost per eligible claim | Reviewed | Missed | False escalation | Loss caught | Δ cost vs XGBoost, hospital CI | Δ cost vs XGBoost, connected CI |
| --- | --- | --- | --- | --- | --- | --- | --- |
| XGBoost | 0.8049 | 3002 | 921 | 2123 | 51.8% | [0.0000, 0.0000] | [0.0000, 0.0000] |
| EBM | 0.8013 | 3002 | 916 | 2118 | 53.4% | [-0.0212, 0.0161] | [-0.0110, 0.0044] |
| TabM | 0.8430 | 3002 | 973 | 2175 | 46.2% | [0.0183, 0.0616] | [0.0183, 0.0564] |
| Bernoulli NB | 1.1119 | 3002 | 1340 | 2542 | 21.2% | [0.2865, 0.3312] | [0.2982, 0.3151] |
| Frozen XGBoost | 1.2131 | 3002 | 1478 | 2680 | 16.9% | [0.3825, 0.4411] | [0.4037, 0.4213] |

Paired intervals use 1,000 draws within test and sealed. The connected-hospital sensitivity groups hospitals that share a synthetic patient token. NB and frozen XGBoost are reporting references.

## Task C test

10008 claims, including 1200 injected positives. 0 hard-blocked (0 injected) and 10008 eligible for capacity.

| Model | AUROC | AP | Coverage (legit) | Coverage (injected) | Empty | Singleton | Both | OOD |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| XGBoost | 0.8000 | 0.4831 | 95.6% | 91.5% | 0 | 4191 | 5817 | 0.9% |
| EBM | 0.8005 | 0.4973 | 93.7% | 93.6% | 0 | 3648 | 6360 | 0.9% |
| TabM | 0.7975 | 0.4843 | 91.1% | 92.9% | 0 | 4426 | 5582 | 0.9% |
| Bernoulli NB | 0.5737 | 0.2124 | 97.9% | 97.8% | 0 | 541 | 9467 | 0.9% |
| Frozen XGBoost | 0.4664 | 0.1167 | 60.6% | 88.1% | 0 | 4785 | 5223 | 0.0% |

### Natural prevalence

| Model | Budget | Reviewed | Mandatory reviewed | Mandatory held | TP | FP | FN | Precision | Recall | Loss caught | Cost/claim |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| XGBoost | 10% | 1000 | 0 | 0 | 495 | 505 | 705 | 49.5% | 41.2% | 44.0% | 0.7799 |
| XGBoost | 20% | 2001 | 0 | 0 | 703 | 1298 | 497 | 35.1% | 58.6% | 60.1% | 0.6763 |
| XGBoost | 5% | 500 | 0 | 0 | 358 | 142 | 842 | 71.6% | 29.8% | 30.7% | 0.8680 |
| EBM | 10% | 1000 | 0 | 0 | 494 | 506 | 706 | 49.4% | 41.2% | 43.5% | 0.7810 |
| EBM | 20% | 2001 | 0 | 0 | 704 | 1297 | 496 | 35.2% | 58.7% | 61.0% | 0.6752 |
| EBM | 5% | 500 | 0 | 0 | 352 | 148 | 848 | 70.4% | 29.3% | 28.8% | 0.8746 |
| TabM | 10% | 1000 | 0 | 0 | 487 | 513 | 713 | 48.7% | 40.6% | 38.2% | 0.7887 |
| TabM | 20% | 2001 | 0 | 0 | 687 | 1314 | 513 | 34.3% | 57.2% | 55.3% | 0.6939 |
| TabM | 5% | 500 | 0 | 0 | 361 | 139 | 839 | 72.2% | 30.1% | 27.6% | 0.8647 |
| Bernoulli NB | 10% | 1000 | 0 | 0 | 262 | 738 | 938 | 26.2% | 21.8% | 16.6% | 1.0360 |
| Bernoulli NB | 20% | 2001 | 0 | 0 | 376 | 1625 | 824 | 18.8% | 31.3% | 26.6% | 1.0357 |
| Bernoulli NB | 5% | 500 | 0 | 0 | 178 | 322 | 1022 | 35.6% | 14.8% | 12.5% | 1.0658 |
| Frozen XGBoost | 10% | 1000 | 0 | 0 | 148 | 852 | 1052 | 14.8% | 12.3% | 11.3% | 1.1613 |
| Frozen XGBoost | 20% | 2001 | 0 | 0 | 223 | 1778 | 977 | 11.1% | 18.6% | 17.2% | 1.2039 |
| Frozen XGBoost | 5% | 500 | 0 | 0 | 50 | 450 | 1150 | 10.0% | 4.2% | 4.1% | 1.2065 |

### D8 · Injected loss caught by review budget

| Model | Prevalence % | Budget % | Loss caught | Caught poisha | Precision | Recall | FPR | Expected cost |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| XGBoost | 1 | 5 | 42.3% | 1507124434.0 | 7.8% | 39.2% | 4.7% | 0.1194 |
| XGBoost | 1 | 10 | 51.5% | 1834348206.0 | 5.0% | 50.3% | 9.6% | 0.1696 |
| XGBoost | 1 | 20 | 65.6% | 2338377901.0 | 3.2% | 63.9% | 19.6% | 0.2797 |
| XGBoost | 5 | 5 | 39.0% | 1389464196.0 | 35.3% | 35.3% | 3.4% | 0.3682 |
| XGBoost | 5 | 10 | 49.0% | 1744500761.3 | 23.5% | 47.1% | 8.0% | 0.3662 |
| XGBoost | 5 | 20 | 63.1% | 2248627546.0 | 15.4% | 61.6% | 17.8% | 0.4113 |
| XGBoost | 12 | 5 | 30.7% | 1094831468.0 | 71.6% | 29.8% | 1.6% | 0.8687 |
| XGBoost | 12 | 10 | 44.0% | 1568401730.7 | 49.5% | 41.3% | 5.7% | 0.7800 |
| XGBoost | 12 | 20 | 60.1% | 2142307158.0 | 35.1% | 58.6% | 14.7% | 0.6767 |
| EBM | 1 | 5 | 39.4% | 1403701232.0 | 7.6% | 38.2% | 4.7% | 0.1204 |
| EBM | 1 | 10 | 51.8% | 1845403780.0 | 5.0% | 50.0% | 9.6% | 0.1700 |
| EBM | 1 | 20 | 65.0% | 2315733612.0 | 3.2% | 64.1% | 19.6% | 0.2795 |
| EBM | 5 | 5 | 35.5% | 1266013980.0 | 35.2% | 35.2% | 3.4% | 0.3691 |
| EBM | 5 | 10 | 48.3% | 1720534899.0 | 23.0% | 46.1% | 8.1% | 0.3715 |
| EBM | 5 | 20 | 63.5% | 2264544752.0 | 15.4% | 61.8% | 17.8% | 0.4104 |
| EBM | 12 | 5 | 28.8% | 1027654458.0 | 70.4% | 29.3% | 1.7% | 0.8752 |
| EBM | 12 | 10 | 43.5% | 1550903973.0 | 49.4% | 41.2% | 5.8% | 0.7816 |
| EBM | 12 | 20 | 61.0% | 2174964771.0 | 35.2% | 58.7% | 14.7% | 0.6756 |
| TabM | 1 | 5 | 34.8% | 1239777162.0 | 7.5% | 37.3% | 4.7% | 0.1214 |
| TabM | 1 | 10 | 46.2% | 1646523909.0 | 4.9% | 48.8% | 9.6% | 0.1713 |
| TabM | 1 | 20 | 62.6% | 2230459259.0 | 3.2% | 63.2% | 19.6% | 0.2804 |
| TabM | 5 | 5 | 32.3% | 1150930127.8 | 34.9% | 34.9% | 3.4% | 0.3708 |
| TabM | 5 | 10 | 43.7% | 1556255274.0 | 22.9% | 45.8% | 8.1% | 0.3729 |
| TabM | 5 | 20 | 59.2% | 2110001770.0 | 15.1% | 60.6% | 17.9% | 0.4168 |
| TabM | 12 | 5 | 27.6% | 985015147.4 | 72.2% | 30.1% | 1.6% | 0.8653 |
| TabM | 12 | 10 | 38.2% | 1362658451.1 | 48.7% | 40.6% | 5.8% | 0.7888 |
| TabM | 12 | 20 | 55.3% | 1971454550.0 | 34.3% | 57.2% | 14.9% | 0.6943 |
| Bernoulli NB | 1 | 5 | 13.1% | 468130682.0 | 3.1% | 15.6% | 4.9% | 0.1454 |
| Bernoulli NB | 1 | 10 | 17.6% | 628467248.0 | 2.3% | 23.2% | 9.9% | 0.1994 |
| Bernoulli NB | 1 | 20 | 27.9% | 993467765.0 | 1.6% | 32.8% | 19.9% | 0.3140 |
| Bernoulli NB | 5 | 5 | 12.7% | 453321969.0 | 15.2% | 15.2% | 4.5% | 0.4791 |
| Bernoulli NB | 5 | 10 | 17.0% | 607268999.0 | 11.3% | 22.6% | 9.3% | 0.5008 |
| Bernoulli NB | 5 | 20 | 27.1% | 967078536.0 | 8.0% | 32.0% | 19.4% | 0.5740 |
| Bernoulli NB | 12 | 5 | 12.5% | 446481405.0 | 35.6% | 14.8% | 3.7% | 1.0667 |
| Bernoulli NB | 12 | 10 | 16.6% | 591382283.0 | 26.2% | 21.8% | 8.4% | 1.0368 |
| Bernoulli NB | 12 | 20 | 26.6% | 948149833.0 | 18.8% | 31.3% | 18.5% | 1.0364 |
| Frozen XGBoost | 1 | 5 | 3.9% | 139451313.0 | 0.8% | 4.0% | 5.0% | 0.1581 |
| Frozen XGBoost | 1 | 10 | 11.4% | 406899494.0 | 1.2% | 12.5% | 10.0% | 0.2113 |
| Frozen XGBoost | 1 | 20 | 17.2% | 612348141.0 | 0.9% | 18.5% | 20.0% | 0.3296 |
| Frozen XGBoost | 5 | 5 | 4.0% | 142443252.0 | 4.1% | 4.1% | 5.0% | 0.5400 |
| Frozen XGBoost | 5 | 10 | 11.4% | 405721335.0 | 6.2% | 12.4% | 9.9% | 0.5567 |
| Frozen XGBoost | 5 | 20 | 17.2% | 612348141.0 | 4.6% | 18.5% | 20.1% | 0.6482 |
| Frozen XGBoost | 12 | 5 | 4.1% | 145071780.0 | 10.0% | 4.2% | 5.1% | 1.2075 |
| Frozen XGBoost | 12 | 10 | 11.3% | 402268759.0 | 14.8% | 12.3% | 9.7% | 1.1622 |
| Frozen XGBoost | 12 | 20 | 17.2% | 613842222.0 | 11.2% | 18.6% | 20.2% | 1.2047 |

### D9 · Strength sweep

Each cell shows recall / fraction of injected loss caught at 20% review capacity.

| Family | Strength | Positives | XGBoost | EBM | TabM | Bernoulli NB | Frozen XGBoost |
| --- | --- | --- | --- | --- | --- | --- | --- |
| near-duplicate | 1 | 40 | 22.5% / 18.4% | 22.5% / 19.4% | 35.0% / 29.9% | 2.5% / 0.5% | 37.5% / 45.9% |
| near-duplicate | 2 | 42 | 21.4% / 27.3% | 23.8% / 27.6% | 28.6% / 26.7% | 2.4% / 1.4% | 33.3% / 38.4% |
| near-duplicate | 3 | 41 | 24.4% / 27.5% | 36.6% / 31.9% | 70.7% / 77.5% | 2.4% / 0.9% | 24.4% / 31.1% |
| near-duplicate | 4 | 39 | 28.2% / 32.0% | 35.9% / 39.8% | 79.5% / 71.3% | 2.6% / 1.3% | 23.1% / 23.1% |
| near-duplicate | 5 | 38 | 31.6% / 36.2% | 42.1% / 36.0% | 73.7% / 62.6% | 2.6% / 0.9% | 26.3% / 20.1% |
| phantom | 1 | 41 | 12.2% / 9.6% | 14.6% / 13.3% | 22.0% / 21.2% | 26.8% / 29.0% | 19.5% / 21.9% |
| phantom | 2 | 41 | 14.6% / 12.0% | 19.5% / 16.2% | 14.6% / 10.6% | 14.6% / 6.6% | 12.2% / 8.5% |
| phantom | 3 | 39 | 15.4% / 8.7% | 12.8% / 7.0% | 12.8% / 11.2% | 15.4% / 8.4% | 12.8% / 13.2% |
| phantom | 4 | 39 | 15.4% / 15.6% | 17.9% / 16.7% | 12.8% / 15.6% | 23.1% / 21.6% | 25.6% / 19.8% |
| phantom | 5 | 40 | 20.0% / 15.6% | 17.5% / 20.1% | 12.5% / 13.0% | 17.5% / 9.1% | 17.5% / 12.4% |
| provider-drift | 1 | 41 | 48.8% / 48.6% | 48.8% / 45.5% | 43.9% / 43.0% | 2.4% / 0.9% | 9.8% / 15.4% |
| provider-drift | 2 | 40 | 65.0% / 62.2% | 67.5% / 67.2% | 47.5% / 48.3% | 0.0% / 0.0% | 5.0% / 2.9% |
| provider-drift | 3 | 39 | 71.8% / 75.2% | 74.4% / 83.4% | 46.2% / 38.0% | 2.6% / 1.2% | 2.6% / 1.1% |
| provider-drift | 4 | 40 | 77.5% / 55.9% | 65.0% / 49.7% | 52.5% / 47.8% | 5.0% / 2.3% | 10.0% / 7.8% |
| provider-drift | 5 | 40 | 85.0% / 80.4% | 80.0% / 77.5% | 65.0% / 54.1% | 0.0% / 0.0% | 2.5% / 1.5% |
| ring | 1 | 40 | 42.5% / 44.9% | 47.5% / 49.7% | 42.5% / 44.9% | 52.5% / 54.3% | 5.0% / 6.3% |
| ring | 2 | 40 | 100.0% / 100.0% | 100.0% / 100.0% | 100.0% / 100.0% | 100.0% / 100.0% | 57.5% / 56.0% |
| ring | 3 | 40 | 100.0% / 100.0% | 100.0% / 100.0% | 100.0% / 100.0% | 100.0% / 100.0% | 52.5% / 52.2% |
| ring | 4 | 40 | 100.0% / 100.0% | 100.0% / 100.0% | 100.0% / 100.0% | 100.0% / 100.0% | 47.5% / 52.9% |
| ring | 5 | 40 | 100.0% / 100.0% | 100.0% / 100.0% | 100.0% / 100.0% | 100.0% / 100.0% | 7.5% / 6.0% |
| unbundling | 1 | 39 | 38.5% / 33.4% | 28.2% / 24.1% | 23.1% / 21.5% | 7.7% / 3.0% | 33.3% / 22.3% |
| unbundling | 2 | 41 | 58.5% / 57.2% | 61.0% / 58.2% | 75.6% / 73.6% | 73.2% / 63.2% | 22.0% / 17.2% |
| unbundling | 3 | 41 | 95.1% / 94.8% | 95.1% / 94.3% | 85.4% / 75.5% | 85.4% / 85.7% | 14.6% / 14.4% |
| unbundling | 4 | 40 | 100.0% / 100.0% | 97.5% / 96.1% | 92.5% / 91.8% | 90.0% / 83.5% | 15.0% / 26.9% |
| unbundling | 5 | 39 | 100.0% / 100.0% | 100.0% / 100.0% | 100.0% / 100.0% | 89.7% / 83.8% | 0.0% / 0.0% |
| upcoding | 1 | 41 | 68.3% / 66.0% | 51.2% / 55.3% | 39.0% / 31.3% | 7.3% / 4.8% | 7.3% / 6.9% |
| upcoding | 2 | 42 | 69.0% / 63.5% | 66.7% / 69.3% | 47.6% / 42.3% | 7.1% / 3.4% | 7.1% / 8.6% |
| upcoding | 3 | 40 | 75.0% / 58.2% | 77.5% / 70.7% | 65.0% / 55.2% | 5.0% / 2.7% | 15.0% / 11.3% |
| upcoding | 4 | 38 | 84.2% / 86.5% | 84.2% / 86.2% | 68.4% / 54.5% | 0.0% / 0.0% | 2.6% / 6.3% |
| upcoding | 5 | 39 | 74.4% / 73.6% | 74.4% / 73.6% | 64.1% / 64.8% | 0.0% / 0.0% | 7.7% / 6.2% |

The descriptive breakpoint is the first observed strength with recall of at least 50%. It does not imply a monotone response.

| Family | XGBoost | EBM | TabM | Bernoulli NB | Frozen XGBoost |
| --- | --- | --- | --- | --- | --- |
| near-duplicate | — | — | 3 | — | — |
| phantom | — | — | — | — | — |
| provider-drift | 2 | 2 | 4 | — | — |
| ring | 2 | 2 | 2 | 1 | 2 |
| unbundling | 2 | 2 | 2 | 2 | — |
| upcoding | 1 | 1 | 3 | — | — |

## Task C sealed

5004 claims, including 600 injected positives. 0 hard-blocked (0 injected) and 5004 eligible for capacity.

| Model | AUROC | AP | Coverage (legit) | Coverage (injected) | Empty | Singleton | Both | OOD |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| XGBoost | 0.5199 | 0.1596 | 93.9% | 62.3% | 0 | 1935 | 3069 | 0.9% |
| EBM | 0.5488 | 0.1657 | 91.5% | 71.2% | 0 | 1863 | 3141 | 0.9% |
| TabM | 0.4629 | 0.1327 | 87.0% | 60.8% | 0 | 2166 | 2838 | 0.9% |
| Bernoulli NB | 0.4772 | 0.1167 | 98.8% | 100.0% | 0 | 181 | 4823 | 0.9% |
| Frozen XGBoost | 0.4594 | 0.1129 | 59.9% | 90.0% | 0 | 2403 | 2601 | 0.0% |

### Natural prevalence

| Model | Budget | Reviewed | Mandatory reviewed | Mandatory held | TP | FP | FN | Precision | Recall | Loss caught | Cost/claim |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| XGBoost | 10% | 500 | 0 | 0 | 132 | 368 | 468 | 26.4% | 22.0% | 28.1% | 1.0338 |
| XGBoost | 20% | 1000 | 0 | 0 | 182 | 818 | 418 | 18.2% | 30.3% | 34.4% | 1.0488 |
| XGBoost | 5% | 250 | 0 | 0 | 61 | 189 | 539 | 24.4% | 10.2% | 17.7% | 1.1274 |
| EBM | 10% | 500 | 0 | 0 | 121 | 379 | 479 | 24.2% | 20.2% | 25.2% | 1.0580 |
| EBM | 20% | 1000 | 0 | 0 | 180 | 820 | 420 | 18.0% | 30.0% | 35.9% | 1.0532 |
| EBM | 5% | 250 | 0 | 0 | 70 | 180 | 530 | 28.0% | 11.7% | 16.2% | 1.1076 |
| TabM | 10% | 500 | 0 | 0 | 94 | 406 | 506 | 18.8% | 15.7% | 17.8% | 1.1173 |
| TabM | 20% | 1000 | 0 | 0 | 139 | 861 | 461 | 13.9% | 23.2% | 25.1% | 1.1433 |
| TabM | 5% | 250 | 0 | 0 | 58 | 192 | 542 | 23.2% | 9.7% | 9.6% | 1.1340 |
| Bernoulli NB | 10% | 500 | 0 | 0 | 18 | 482 | 582 | 3.6% | 3.0% | 2.3% | 1.2844 |
| Bernoulli NB | 20% | 1000 | 0 | 0 | 85 | 915 | 515 | 8.5% | 14.2% | 7.5% | 1.2620 |
| Bernoulli NB | 5% | 250 | 0 | 0 | 17 | 233 | 583 | 6.8% | 2.8% | 2.2% | 1.2241 |
| Frozen XGBoost | 10% | 500 | 0 | 0 | 58 | 442 | 542 | 11.6% | 9.7% | 8.5% | 1.1964 |
| Frozen XGBoost | 20% | 1000 | 0 | 0 | 106 | 894 | 494 | 10.6% | 17.7% | 15.5% | 1.2158 |
| Frozen XGBoost | 5% | 250 | 0 | 0 | 30 | 220 | 570 | 12.0% | 5.0% | 4.3% | 1.1955 |

### D8 · Injected loss caught by review budget

| Model | Prevalence % | Budget % | Loss caught | Caught poisha | Precision | Recall | FPR | Expected cost |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| XGBoost | 1 | 5 | 19.3% | 300383319.0 | 2.4% | 11.8% | 4.9% | 0.1495 |
| XGBoost | 1 | 10 | 30.2% | 469638659.0 | 2.5% | 25.2% | 9.8% | 0.1973 |
| XGBoost | 1 | 20 | 35.1% | 546301997.0 | 1.6% | 31.7% | 19.9% | 0.3152 |
| XGBoost | 5 | 5 | 18.8% | 292075568.0 | 11.3% | 11.3% | 4.7% | 0.5002 |
| XGBoost | 5 | 10 | 29.4% | 456343200.0 | 11.8% | 23.7% | 9.3% | 0.4948 |
| XGBoost | 5 | 20 | 34.6% | 538288629.0 | 7.7% | 30.8% | 19.4% | 0.5804 |
| XGBoost | 12 | 5 | 17.7% | 274473703.0 | 24.4% | 10.2% | 4.3% | 1.1283 |
| XGBoost | 12 | 10 | 28.1% | 437353550.0 | 26.4% | 22.0% | 8.4% | 1.0346 |
| XGBoost | 12 | 20 | 34.4% | 534166992.0 | 18.2% | 30.3% | 18.6% | 1.0496 |
| EBM | 1 | 5 | 17.5% | 272264744.0 | 2.5% | 12.7% | 4.9% | 0.1486 |
| EBM | 1 | 10 | 27.0% | 419901263.0 | 2.2% | 21.7% | 9.9% | 0.2012 |
| EBM | 1 | 20 | 37.1% | 577540236.0 | 1.5% | 30.8% | 19.9% | 0.3161 |
| EBM | 5 | 5 | 16.6% | 258704639.0 | 12.2% | 12.2% | 4.6% | 0.4956 |
| EBM | 5 | 10 | 25.9% | 403265805.0 | 10.5% | 21.0% | 9.4% | 0.5095 |
| EBM | 5 | 20 | 36.0% | 559463028.0 | 7.5% | 30.2% | 19.5% | 0.5841 |
| EBM | 12 | 5 | 16.2% | 252285407.6 | 28.1% | 11.7% | 4.1% | 1.1081 |
| EBM | 12 | 10 | 25.2% | 392460876.0 | 24.2% | 20.2% | 8.6% | 1.0588 |
| EBM | 12 | 20 | 35.9% | 558051458.0 | 18.0% | 30.0% | 18.6% | 1.0540 |
| TabM | 1 | 5 | 11.1% | 172010315.0 | 2.2% | 10.8% | 4.9% | 0.1506 |
| TabM | 1 | 10 | 18.5% | 287647672.0 | 1.7% | 16.5% | 9.9% | 0.2069 |
| TabM | 1 | 20 | 25.5% | 396075576.0 | 1.2% | 23.7% | 20.0% | 0.3240 |
| TabM | 5 | 5 | 10.5% | 163924490.0 | 10.3% | 10.3% | 4.7% | 0.5057 |
| TabM | 5 | 10 | 18.5% | 287647672.0 | 8.2% | 16.5% | 9.7% | 0.5343 |
| TabM | 5 | 20 | 25.4% | 394548550.0 | 5.9% | 23.5% | 19.8% | 0.6208 |
| TabM | 12 | 5 | 9.6% | 148633256.0 | 23.2% | 9.7% | 4.4% | 1.1349 |
| TabM | 12 | 10 | 17.9% | 278737726.9 | 18.9% | 15.7% | 9.2% | 1.1174 |
| TabM | 12 | 20 | 25.1% | 390219350.0 | 13.9% | 23.2% | 19.6% | 1.1442 |
| Bernoulli NB | 1 | 5 | 2.2% | 34729195.0 | 0.6% | 2.8% | 5.0% | 0.1594 |
| Bernoulli NB | 1 | 10 | 2.3% | 36225602.0 | 0.3% | 3.0% | 10.1% | 0.2217 |
| Bernoulli NB | 1 | 20 | 7.3% | 113574508.0 | 0.7% | 13.8% | 20.1% | 0.3348 |
| Bernoulli NB | 5 | 5 | 2.2% | 34729195.0 | 2.8% | 2.8% | 5.1% | 0.5469 |
| Bernoulli NB | 5 | 10 | 2.3% | 36225602.0 | 1.5% | 3.0% | 10.4% | 0.6085 |
| Bernoulli NB | 5 | 20 | 7.3% | 113574508.0 | 3.5% | 13.8% | 20.3% | 0.6739 |
| Bernoulli NB | 12 | 5 | 2.2% | 34729195.0 | 6.8% | 2.8% | 5.3% | 1.2251 |
| Bernoulli NB | 12 | 10 | 2.3% | 36225602.0 | 3.6% | 3.0% | 11.0% | 1.2854 |
| Bernoulli NB | 12 | 20 | 7.5% | 116696705.0 | 8.5% | 14.2% | 20.8% | 1.2630 |
| Frozen XGBoost | 1 | 5 | 4.3% | 67072833.0 | 1.0% | 5.0% | 5.0% | 0.1570 |
| Frozen XGBoost | 1 | 10 | 8.5% | 132424256.0 | 1.0% | 9.7% | 10.0% | 0.2144 |
| Frozen XGBoost | 1 | 20 | 15.5% | 241716761.0 | 0.9% | 17.7% | 20.0% | 0.3306 |
| Frozen XGBoost | 5 | 5 | 4.3% | 67072833.0 | 5.0% | 5.0% | 5.0% | 0.5350 |
| Frozen XGBoost | 5 | 10 | 8.5% | 132424256.0 | 4.8% | 9.7% | 10.0% | 0.5718 |
| Frozen XGBoost | 5 | 20 | 15.5% | 241716761.0 | 4.4% | 17.7% | 20.1% | 0.6528 |
| Frozen XGBoost | 12 | 5 | 4.3% | 67072833.0 | 12.0% | 5.0% | 5.0% | 1.1965 |
| Frozen XGBoost | 12 | 10 | 8.6% | 133678987.2 | 11.7% | 9.7% | 10.0% | 1.1965 |
| Frozen XGBoost | 12 | 20 | 15.5% | 241716761.0 | 10.6% | 17.7% | 20.3% | 1.2168 |

### D9 · Strength sweep

Each cell shows recall / fraction of injected loss caught at 20% review capacity.

| Family | Strength | Positives | XGBoost | EBM | TabM | Bernoulli NB | Frozen XGBoost |
| --- | --- | --- | --- | --- | --- | --- | --- |
| slow-drift | 1 | 60 | 55.0% / 48.0% | 56.7% / 58.3% | 48.3% / 48.2% | 10.0% / 4.7% | 6.7% / 9.8% |
| slow-drift | 2 | 60 | 56.7% / 53.5% | 53.3% / 51.3% | 46.7% / 43.4% | 6.7% / 3.3% | 6.7% / 7.8% |
| slow-drift | 3 | 60 | 65.0% / 64.0% | 58.3% / 60.4% | 51.7% / 45.2% | 5.0% / 2.1% | 5.0% / 6.9% |
| slow-drift | 4 | 60 | 61.7% / 52.8% | 55.0% / 44.4% | 45.0% / 35.0% | 11.7% / 4.9% | 11.7% / 14.1% |
| slow-drift | 5 | 60 | 61.7% / 63.1% | 66.7% / 72.1% | 40.0% / 39.2% | 10.0% / 4.2% | 10.0% / 6.5% |
| split-billing | 1 | 60 | 0.0% / 0.0% | 10.0% / 13.2% | 0.0% / 0.0% | 13.3% / 7.9% | 6.7% / 3.2% |
| split-billing | 2 | 60 | 0.0% / 0.0% | 0.0% / 0.0% | 0.0% / 0.0% | 16.7% / 8.9% | 25.0% / 30.6% |
| split-billing | 3 | 60 | 0.0% / 0.0% | 0.0% / 0.0% | 0.0% / 0.0% | 11.7% / 17.0% | 36.7% / 29.1% |
| split-billing | 4 | 60 | 3.3% / 8.4% | 0.0% / 0.0% | 0.0% / 0.0% | 28.3% / 16.1% | 35.0% / 31.0% |
| split-billing | 5 | 60 | 0.0% / 0.0% | 0.0% / 0.0% | 0.0% / 0.0% | 28.3% / 19.5% | 33.3% / 46.1% |

The descriptive breakpoint is the first observed strength with recall of at least 50%. It does not imply a monotone response.

| Family | XGBoost | EBM | TabM | Bernoulli NB | Frozen XGBoost |
| --- | --- | --- | --- | --- | --- |
| slow-drift | 1 | 1 | 3 | — | — |
| split-billing | — | — | — | — | — |

## Task C pooled

15012 claims, including 1800 injected positives. 0 hard-blocked (0 injected) and 15012 eligible for capacity.

| Model | AUROC | AP | Coverage (legit) | Coverage (injected) | Empty | Singleton | Both | OOD |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| XGBoost | 0.7083 | 0.3768 | 95.0% | 81.8% | 0 | 6126 | 8886 | 0.9% |
| EBM | 0.7170 | 0.3911 | 92.9% | 86.1% | 0 | 5511 | 9501 | 0.9% |
| TabM | 0.6875 | 0.3668 | 89.8% | 82.2% | 0 | 6592 | 8420 | 0.9% |
| Bernoulli NB | 0.5410 | 0.1729 | 98.2% | 98.5% | 0 | 722 | 14290 | 0.9% |
| Frozen XGBoost | 0.4639 | 0.1143 | 60.4% | 88.7% | 0 | 7188 | 7824 | 0.0% |

### Natural prevalence

| Model | Budget | Reviewed | Mandatory reviewed | Mandatory held | TP | FP | FN | Precision | Recall | Loss caught | Cost/claim |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| XGBoost | 10% | 1501 | 0 | 0 | 631 | 870 | 1169 | 42.0% | 35.1% | 39.3% | 0.8617 |
| XGBoost | 20% | 3002 | 0 | 0 | 879 | 2123 | 921 | 29.3% | 48.8% | 51.8% | 0.8049 |
| XGBoost | 5% | 750 | 0 | 0 | 421 | 329 | 1379 | 56.1% | 23.4% | 26.8% | 0.9530 |
| EBM | 10% | 1501 | 0 | 0 | 618 | 883 | 1182 | 41.2% | 34.3% | 38.0% | 0.8712 |
| EBM | 20% | 3002 | 0 | 0 | 884 | 2118 | 916 | 29.4% | 49.1% | 53.4% | 0.8013 |
| EBM | 5% | 750 | 0 | 0 | 422 | 328 | 1378 | 56.3% | 23.4% | 25.1% | 0.9523 |
| TabM | 10% | 1501 | 0 | 0 | 583 | 918 | 1217 | 38.8% | 32.4% | 32.1% | 0.8968 |
| TabM | 20% | 3002 | 0 | 0 | 827 | 2175 | 973 | 27.5% | 45.9% | 46.2% | 0.8430 |
| TabM | 5% | 750 | 0 | 0 | 416 | 334 | 1384 | 55.5% | 23.1% | 22.0% | 0.9567 |
| Bernoulli NB | 10% | 1501 | 0 | 0 | 290 | 1211 | 1510 | 19.3% | 16.1% | 12.6% | 1.1115 |
| Bernoulli NB | 20% | 3002 | 0 | 0 | 460 | 2542 | 1340 | 15.3% | 25.6% | 21.2% | 1.1119 |
| Bernoulli NB | 5% | 750 | 0 | 0 | 194 | 556 | 1606 | 25.9% | 10.8% | 9.2% | 1.1193 |
| Frozen XGBoost | 10% | 1501 | 0 | 0 | 202 | 1299 | 1598 | 13.5% | 11.2% | 10.4% | 1.1760 |
| Frozen XGBoost | 20% | 3002 | 0 | 0 | 322 | 2680 | 1478 | 10.7% | 17.9% | 16.9% | 1.2131 |
| Frozen XGBoost | 5% | 750 | 0 | 0 | 76 | 674 | 1724 | 10.1% | 4.2% | 4.0% | 1.2058 |

### D8 · Injected loss caught by review budget

| Model | Prevalence % | Budget % | Loss caught | Caught poisha | Precision | Recall | FPR | Expected cost |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| XGBoost | 1 | 5 | 35.4% | 1813532772.0 | 6.1% | 30.3% | 4.7% | 0.1291 |
| XGBoost | 1 | 10 | 44.7% | 2289316872.0 | 4.2% | 41.7% | 9.7% | 0.1792 |
| XGBoost | 1 | 20 | 55.8% | 2857095968.0 | 2.6% | 52.3% | 19.7% | 0.2925 |
| XGBoost | 5 | 5 | 33.0% | 1689161246.0 | 27.5% | 27.5% | 3.8% | 0.4113 |
| XGBoost | 5 | 10 | 42.4% | 2168504144.0 | 19.6% | 39.2% | 8.5% | 0.4093 |
| XGBoost | 5 | 20 | 54.0% | 2765217071.0 | 12.8% | 51.1% | 18.4% | 0.4692 |
| XGBoost | 12 | 5 | 26.8% | 1373141324.0 | 56.1% | 23.4% | 2.5% | 0.9538 |
| XGBoost | 12 | 10 | 39.3% | 2010241692.0 | 42.1% | 35.1% | 6.6% | 0.8623 |
| XGBoost | 12 | 20 | 51.8% | 2651898226.0 | 29.3% | 48.8% | 16.1% | 0.8054 |
| EBM | 1 | 5 | 32.0% | 1635403591.0 | 5.9% | 29.4% | 4.8% | 0.1301 |
| EBM | 1 | 10 | 43.7% | 2235108297.0 | 4.0% | 39.9% | 9.7% | 0.1811 |
| EBM | 1 | 20 | 56.8% | 2906988338.0 | 2.7% | 53.2% | 19.7% | 0.2915 |
| EBM | 5 | 5 | 29.7% | 1522599742.0 | 27.4% | 27.4% | 3.8% | 0.4116 |
| EBM | 5 | 10 | 41.7% | 2131791318.0 | 18.9% | 37.7% | 8.5% | 0.4175 |
| EBM | 5 | 20 | 55.9% | 2862353366.0 | 12.9% | 51.7% | 18.3% | 0.4658 |
| EBM | 12 | 5 | 25.1% | 1282795582.0 | 56.3% | 23.4% | 2.5% | 0.9530 |
| EBM | 12 | 10 | 38.0% | 1945228409.0 | 41.2% | 34.3% | 6.7% | 0.8718 |
| EBM | 12 | 20 | 53.4% | 2734201121.0 | 29.5% | 49.1% | 16.0% | 0.8017 |
| TabM | 1 | 5 | 26.9% | 1375684546.0 | 5.6% | 27.9% | 4.8% | 0.1318 |
| TabM | 1 | 10 | 37.0% | 1894057225.9 | 3.7% | 37.1% | 9.7% | 0.1842 |
| TabM | 1 | 20 | 49.5% | 2534329099.0 | 2.4% | 48.9% | 19.7% | 0.2962 |
| TabM | 5 | 5 | 25.2% | 1288799896.0 | 26.3% | 26.3% | 3.9% | 0.4177 |
| TabM | 5 | 10 | 35.4% | 1809417221.0 | 17.7% | 35.4% | 8.7% | 0.4301 |
| TabM | 5 | 20 | 48.3% | 2474392724.0 | 12.0% | 47.8% | 18.5% | 0.4869 |
| TabM | 12 | 5 | 22.0% | 1125378185.0 | 55.5% | 23.1% | 2.5% | 0.9574 |
| TabM | 12 | 10 | 32.1% | 1642351195.0 | 38.9% | 32.4% | 6.9% | 0.8975 |
| TabM | 12 | 20 | 46.2% | 2365209179.0 | 27.6% | 45.9% | 16.5% | 0.8435 |
| Bernoulli NB | 1 | 5 | 9.7% | 497567738.0 | 2.2% | 11.2% | 4.9% | 0.1502 |
| Bernoulli NB | 1 | 10 | 13.0% | 666037079.0 | 1.7% | 16.6% | 9.9% | 0.2067 |
| Bernoulli NB | 1 | 20 | 21.5% | 1100393540.0 | 1.3% | 26.3% | 19.9% | 0.3211 |
| Bernoulli NB | 5 | 5 | 9.5% | 488029082.0 | 11.1% | 11.1% | 4.7% | 0.5014 |
| Bernoulli NB | 5 | 10 | 13.0% | 663196443.0 | 8.2% | 16.4% | 9.7% | 0.5346 |
| Bernoulli NB | 5 | 20 | 21.3% | 1091942299.0 | 6.5% | 25.8% | 19.7% | 0.6079 |
| Bernoulli NB | 12 | 5 | 9.2% | 472386235.9 | 25.9% | 10.8% | 4.2% | 1.1199 |
| Bernoulli NB | 12 | 10 | 12.6% | 645080139.0 | 19.3% | 16.1% | 9.2% | 1.1123 |
| Bernoulli NB | 12 | 20 | 21.2% | 1084532407.0 | 15.3% | 25.6% | 19.2% | 1.1127 |
| Frozen XGBoost | 1 | 5 | 3.6% | 184124911.0 | 0.8% | 4.0% | 5.0% | 0.1581 |
| Frozen XGBoost | 1 | 10 | 10.4% | 532609132.0 | 1.1% | 11.3% | 10.0% | 0.2126 |
| Frozen XGBoost | 1 | 20 | 16.8% | 857501333.0 | 0.9% | 17.8% | 20.0% | 0.3304 |
| Frozen XGBoost | 5 | 5 | 3.9% | 199134106.0 | 4.1% | 4.1% | 5.0% | 0.5399 |
| Frozen XGBoost | 5 | 10 | 10.4% | 532609132.0 | 5.6% | 11.3% | 9.9% | 0.5630 |
| Frozen XGBoost | 5 | 20 | 16.9% | 867122620.0 | 4.5% | 17.9% | 20.1% | 0.6516 |
| Frozen XGBoost | 12 | 5 | 4.0% | 203077966.0 | 10.1% | 4.2% | 5.1% | 1.2068 |
| Frozen XGBoost | 12 | 10 | 10.4% | 531297779.0 | 13.5% | 11.2% | 9.8% | 1.1769 |
| Frozen XGBoost | 12 | 20 | 16.9% | 867122620.0 | 10.7% | 17.9% | 20.3% | 1.2139 |

### D9 · Strength sweep

Each cell shows recall / fraction of injected loss caught at 20% review capacity.

| Family | Strength | Positives | XGBoost | EBM | TabM | Bernoulli NB | Frozen XGBoost |
| --- | --- | --- | --- | --- | --- | --- | --- |
| near-duplicate | 1 | 40 | 20.0% / 15.8% | 22.5% / 19.4% | 32.5% / 29.2% | 2.5% / 0.5% | 55.0% / 65.8% |
| near-duplicate | 2 | 42 | 21.4% / 27.3% | 23.8% / 27.6% | 28.6% / 26.7% | 2.4% / 1.4% | 47.6% / 48.0% |
| near-duplicate | 3 | 41 | 22.0% / 24.9% | 36.6% / 31.9% | 70.7% / 77.5% | 2.4% / 0.9% | 36.6% / 51.3% |
| near-duplicate | 4 | 39 | 25.6% / 29.2% | 35.9% / 39.8% | 79.5% / 71.3% | 2.6% / 1.3% | 30.8% / 30.9% |
| near-duplicate | 5 | 38 | 28.9% / 26.9% | 42.1% / 36.0% | 73.7% / 62.6% | 2.6% / 0.9% | 36.8% / 31.7% |
| phantom | 1 | 41 | 12.2% / 9.6% | 14.6% / 13.3% | 22.0% / 21.2% | 26.8% / 29.0% | 26.8% / 30.6% |
| phantom | 2 | 41 | 14.6% / 12.0% | 19.5% / 16.2% | 14.6% / 10.6% | 17.1% / 7.0% | 19.5% / 12.4% |
| phantom | 3 | 39 | 15.4% / 8.7% | 12.8% / 7.0% | 12.8% / 11.2% | 15.4% / 8.4% | 20.5% / 20.9% |
| phantom | 4 | 39 | 15.4% / 15.6% | 17.9% / 16.7% | 12.8% / 15.6% | 23.1% / 21.6% | 25.6% / 19.8% |
| phantom | 5 | 40 | 20.0% / 15.6% | 17.5% / 20.1% | 12.5% / 13.0% | 17.5% / 9.1% | 25.0% / 16.3% |
| provider-drift | 1 | 41 | 48.8% / 48.6% | 48.8% / 45.5% | 43.9% / 43.0% | 2.4% / 0.9% | 9.8% / 15.4% |
| provider-drift | 2 | 40 | 65.0% / 62.2% | 67.5% / 67.2% | 47.5% / 48.3% | 2.5% / 1.6% | 5.0% / 2.9% |
| provider-drift | 3 | 39 | 71.8% / 75.2% | 74.4% / 83.4% | 46.2% / 38.0% | 5.1% / 2.5% | 2.6% / 1.1% |
| provider-drift | 4 | 40 | 77.5% / 55.9% | 65.0% / 49.7% | 52.5% / 47.8% | 5.0% / 2.3% | 12.5% / 8.8% |
| provider-drift | 5 | 40 | 85.0% / 80.4% | 80.0% / 77.5% | 65.0% / 54.1% | 0.0% / 0.0% | 5.0% / 3.3% |
| ring | 1 | 40 | 42.5% / 44.9% | 47.5% / 49.7% | 42.5% / 44.9% | 52.5% / 54.3% | 5.0% / 6.3% |
| ring | 2 | 40 | 100.0% / 100.0% | 100.0% / 100.0% | 100.0% / 100.0% | 100.0% / 100.0% | 57.5% / 56.0% |
| ring | 3 | 40 | 100.0% / 100.0% | 100.0% / 100.0% | 100.0% / 100.0% | 100.0% / 100.0% | 52.5% / 52.2% |
| ring | 4 | 40 | 100.0% / 100.0% | 100.0% / 100.0% | 100.0% / 100.0% | 100.0% / 100.0% | 47.5% / 52.9% |
| ring | 5 | 40 | 100.0% / 100.0% | 100.0% / 100.0% | 100.0% / 100.0% | 100.0% / 100.0% | 7.5% / 6.0% |
| slow-drift | 1 | 60 | 55.0% / 48.0% | 56.7% / 58.3% | 48.3% / 48.2% | 6.7% / 3.0% | 6.7% / 9.8% |
| slow-drift | 2 | 60 | 56.7% / 53.5% | 53.3% / 51.3% | 46.7% / 43.4% | 1.7% / 0.8% | 5.0% / 2.5% |
| slow-drift | 3 | 60 | 65.0% / 64.0% | 58.3% / 60.4% | 53.3% / 46.0% | 3.3% / 1.4% | 3.3% / 2.0% |
| slow-drift | 4 | 60 | 61.7% / 52.8% | 55.0% / 44.4% | 46.7% / 36.5% | 8.3% / 3.3% | 10.0% / 12.5% |
| slow-drift | 5 | 60 | 61.7% / 63.1% | 65.0% / 71.5% | 40.0% / 39.2% | 6.7% / 3.0% | 8.3% / 6.1% |
| split-billing | 1 | 60 | 0.0% / 0.0% | 10.0% / 13.2% | 0.0% / 0.0% | 11.7% / 7.1% | 6.7% / 3.2% |
| split-billing | 2 | 60 | 0.0% / 0.0% | 0.0% / 0.0% | 0.0% / 0.0% | 15.0% / 7.7% | 3.3% / 6.0% |
| split-billing | 3 | 60 | 0.0% / 0.0% | 0.0% / 0.0% | 0.0% / 0.0% | 11.7% / 17.0% | 10.0% / 6.4% |
| split-billing | 4 | 60 | 3.3% / 8.4% | 0.0% / 0.0% | 0.0% / 0.0% | 25.0% / 14.4% | 8.3% / 5.8% |
| split-billing | 5 | 60 | 0.0% / 0.0% | 0.0% / 0.0% | 0.0% / 0.0% | 25.0% / 16.2% | 5.0% / 8.2% |
| unbundling | 1 | 39 | 35.9% / 31.0% | 28.2% / 24.1% | 23.1% / 21.5% | 7.7% / 3.0% | 51.3% / 41.1% |
| unbundling | 2 | 41 | 58.5% / 57.2% | 61.0% / 58.2% | 75.6% / 73.6% | 78.0% / 67.4% | 34.1% / 29.9% |
| unbundling | 3 | 41 | 95.1% / 94.8% | 95.1% / 94.3% | 85.4% / 75.5% | 97.6% / 97.8% | 24.4% / 22.4% |
| unbundling | 4 | 40 | 100.0% / 100.0% | 97.5% / 96.1% | 92.5% / 91.8% | 95.0% / 90.1% | 20.0% / 32.8% |
| unbundling | 5 | 39 | 100.0% / 100.0% | 100.0% / 100.0% | 100.0% / 100.0% | 94.9% / 89.3% | 0.0% / 0.0% |
| upcoding | 1 | 41 | 65.9% / 64.7% | 51.2% / 55.3% | 39.0% / 31.3% | 7.3% / 4.8% | 9.8% / 8.8% |
| upcoding | 2 | 42 | 69.0% / 63.5% | 66.7% / 69.3% | 47.6% / 42.3% | 9.5% / 4.6% | 9.5% / 9.9% |
| upcoding | 3 | 40 | 75.0% / 58.2% | 80.0% / 72.5% | 65.0% / 55.2% | 5.0% / 2.7% | 15.0% / 11.3% |
| upcoding | 4 | 38 | 84.2% / 86.5% | 84.2% / 86.2% | 68.4% / 54.5% | 0.0% / 0.0% | 2.6% / 6.3% |
| upcoding | 5 | 39 | 74.4% / 73.6% | 74.4% / 73.6% | 64.1% / 64.8% | 0.0% / 0.0% | 7.7% / 6.2% |

The descriptive breakpoint is the first observed strength with recall of at least 50%. It does not imply a monotone response.

| Family | XGBoost | EBM | TabM | Bernoulli NB | Frozen XGBoost |
| --- | --- | --- | --- | --- | --- |
| near-duplicate | — | — | 3 | — | 1 |
| phantom | — | — | — | — | — |
| provider-drift | 2 | 2 | 4 | — | — |
| ring | 2 | 2 | 2 | 1 | 2 |
| slow-drift | 1 | 1 | 3 | — | — |
| split-billing | — | — | — | — | — |
| unbundling | 2 | 2 | 2 | 2 | 1 |
| upcoding | 1 | 1 | 3 | — | — |

## Task P provider prioritisation

### Overall

1106 providers, including 104 weak positives.

| Model or ranking | AUROC | AP |
| --- | --- | --- |
| Claim count | 0.7841 | 0.3702 |
| EBM | 0.9323 | 0.6407 |
| Bernoulli NB | 0.8500 | 0.4348 |
| TabM | 0.9257 | 0.5712 |
| Reimbursement | 0.9153 | 0.6026 |
| XGBoost | 0.9331 | 0.6334 |

### Bottom-quartile overlap

278 providers, including 25 weak positives. Frozen maximum overlap 67.6%.

| Model or ranking | AUROC | AP |
| --- | --- | --- |
| Claim count | 0.8615 | 0.5066 |
| EBM | 0.9257 | 0.6218 |
| Bernoulli NB | 0.8069 | 0.3155 |
| TabM | 0.9152 | 0.5566 |
| Reimbursement | 0.9262 | 0.5882 |
| XGBoost | 0.9289 | 0.5789 |

### Zero overlap

16 providers, including 0 weak positives.

| Model or ranking | AUROC | AP |
| --- | --- | --- |
| Claim count | — | — |
| EBM | — | — |
| Bernoulli NB | — | — |
| TabM | — | — |
| Reimbursement | — | — |
| XGBoost | — | — |

### Within-tercile comparisons

Cut points are 15 and 61 claims. Superiority requires larger point estimates for both AP and AUROC against both baselines in all terciles. Size matching is a complementary comparison for thin strata. Paired intervals resample providers within each label.

| Model | small | medium | large | All terciles |
| --- | --- | --- | --- | --- |
| XGBoost | yes | yes | yes | yes |
| EBM | yes | yes | yes | yes |
| TabM | yes | yes | no | no |
| Bernoulli NB | no | no | no | no |

#### Small

365 providers, including 8 weak positives.

| Model or ranking | AUROC | AP |
| --- | --- | --- |
| Claim count | 0.6352 | 0.0367 |
| EBM | 0.8976 | 0.2515 |
| Bernoulli NB | 0.7602 | 0.0632 |
| TabM | 0.8535 | 0.2457 |
| Reimbursement | 0.8498 | 0.2404 |
| XGBoost | 0.9119 | 0.3150 |

| Model | Baseline | Δ AUROC | 95% CI | Δ AP | 95% CI |
| --- | --- | --- | --- | --- | --- |
| EBM | Claim count | 0.2624 | [0.1743, 0.3577] | 0.2148 | [0.0902, 0.5302] |
| EBM | Reimbursement | 0.0478 | [-0.0060, 0.1259] | 0.0111 | [-0.2310, 0.2781] |
| Bernoulli NB | Claim count | 0.1250 | [-0.0326, 0.2703] | 0.0265 | [-0.0109, 0.0592] |
| Bernoulli NB | Reimbursement | -0.0896 | [-0.2374, 0.0387] | -0.1772 | [-0.4701, -0.0689] |
| TabM | Claim count | 0.2183 | [0.0656, 0.3682] | 0.2090 | [0.0662, 0.5491] |
| TabM | Reimbursement | 0.0037 | [-0.1460, 0.1262] | 0.0053 | [-0.2069, 0.2910] |
| XGBoost | Claim count | 0.2768 | [0.1908, 0.3680] | 0.2783 | [0.1445, 0.6267] |
| XGBoost | Reimbursement | 0.0621 | [0.0058, 0.1436] | 0.0746 | [-0.1749, 0.3630] |

Thin stratum. Size-matched comparison uses 8 positive provider(s) and 40 negative matches, including 30 distinct negatives.

| Model or ranking | AUROC | AP |
| --- | --- | --- |
| Claim count | 0.5000 | 0.1667 |
| EBM | 0.8531 | 0.4599 |
| Bernoulli NB | 0.7750 | 0.3878 |
| TabM | 0.8125 | 0.4625 |
| Reimbursement | 0.8187 | 0.6742 |
| XGBoost | 0.8547 | 0.4696 |

| Model | Baseline | Δ AUROC | 95% CI | Δ AP | 95% CI |
| --- | --- | --- | --- | --- | --- |
| EBM | Claim count | 0.3531 | [0.2296, 0.4484] | 0.2933 | [0.1926, 0.5462] |
| EBM | Reimbursement | 0.0344 | [-0.0594, 0.1047] | -0.2143 | [-0.3590, 0.1007] |
| Bernoulli NB | Claim count | 0.2750 | [0.1172, 0.3878] | 0.2212 | [0.0705, 0.3667] |
| Bernoulli NB | Reimbursement | -0.0437 | [-0.1954, 0.0688] | -0.2864 | [-0.4534, -0.0819] |
| TabM | Claim count | 0.3125 | [0.1530, 0.4345] | 0.2958 | [0.1548, 0.6077] |
| TabM | Reimbursement | -0.0062 | [-0.1453, 0.0938] | -0.2117 | [-0.3460, 0.1129] |
| XGBoost | Claim count | 0.3547 | [0.2438, 0.4579] | 0.3029 | [0.1829, 0.5990] |
| XGBoost | Reimbursement | 0.0359 | [-0.0641, 0.1109] | -0.2046 | [-0.3336, 0.0743] |

#### Medium

373 providers, including 25 weak positives.

| Model or ranking | AUROC | AP |
| --- | --- | --- |
| Claim count | 0.6102 | 0.0990 |
| EBM | 0.9102 | 0.5796 |
| Bernoulli NB | 0.8657 | 0.3170 |
| TabM | 0.9134 | 0.5395 |
| Reimbursement | 0.9000 | 0.4461 |
| XGBoost | 0.9035 | 0.5469 |

| Model | Baseline | Δ AUROC | 95% CI | Δ AP | 95% CI |
| --- | --- | --- | --- | --- | --- |
| EBM | Claim count | 0.3001 | [0.1815, 0.4279] | 0.4806 | [0.2986, 0.6667] |
| EBM | Reimbursement | 0.0102 | [-0.0246, 0.0478] | 0.1335 | [-0.0458, 0.2915] |
| Bernoulli NB | Claim count | 0.2555 | [0.1544, 0.3648] | 0.2180 | [0.1072, 0.3736] |
| Bernoulli NB | Reimbursement | -0.0343 | [-0.0674, -0.0037] | -0.1291 | [-0.2694, 0.0198] |
| TabM | Claim count | 0.3032 | [0.1873, 0.4270] | 0.4405 | [0.2707, 0.6041] |
| TabM | Reimbursement | 0.0134 | [-0.0177, 0.0478] | 0.0934 | [-0.0518, 0.2122] |
| XGBoost | Claim count | 0.2933 | [0.1746, 0.4197] | 0.4479 | [0.2780, 0.6139] |
| XGBoost | Reimbursement | 0.0035 | [-0.0303, 0.0383] | 0.1008 | [-0.0367, 0.2197] |

#### Large

368 providers, including 71 weak positives.

| Model or ranking | AUROC | AP |
| --- | --- | --- |
| Claim count | 0.7400 | 0.4710 |
| EBM | 0.9124 | 0.7049 |
| Bernoulli NB | 0.7843 | 0.5168 |
| TabM | 0.8991 | 0.6291 |
| Reimbursement | 0.8815 | 0.6874 |
| XGBoost | 0.9106 | 0.7010 |

| Model | Baseline | Δ AUROC | 95% CI | Δ AP | 95% CI |
| --- | --- | --- | --- | --- | --- |
| EBM | Claim count | 0.1724 | [0.1112, 0.2359] | 0.2339 | [0.1298, 0.3351] |
| EBM | Reimbursement | 0.0308 | [0.0109, 0.0512] | 0.0175 | [-0.0384, 0.0740] |
| Bernoulli NB | Claim count | 0.0442 | [-0.0515, 0.1351] | 0.0459 | [-0.1160, 0.1890] |
| Bernoulli NB | Reimbursement | -0.0973 | [-0.1417, -0.0572] | -0.1706 | [-0.2423, -0.0998] |
| TabM | Claim count | 0.1591 | [0.0949, 0.2224] | 0.1581 | [0.0353, 0.2709] |
| TabM | Reimbursement | 0.0176 | [-0.0027, 0.0369] | -0.0583 | [-0.1107, -0.0056] |
| XGBoost | Claim count | 0.1706 | [0.1054, 0.2362] | 0.2301 | [0.1064, 0.3301] |
| XGBoost | Reimbursement | 0.0290 | [0.0131, 0.0475] | 0.0136 | [-0.0317, 0.0605] |

## EBM explanation stability

| Task | Training-fold comparison |
| --- | --- |
| C | `{"folds": [0, 1], "spearman": 0.8150517147523134, "top10Overlap": 7}` |
| C | `{"folds": [0, 2], "spearman": 0.7107877927608234, "top10Overlap": 7}` |
| C | `{"folds": [1, 2], "spearman": 0.8117855198693522, "top10Overlap": 8}` |
| P | `{"folds": [0, 1], "spearman": 0.5419056429232193, "top10Overlap": 9}` |
| P | `{"folds": [0, 2], "spearman": 0.6346592661116249, "top10Overlap": 7}` |
| P | `{"folds": [1, 2], "spearman": 0.4894850447116867, "top10Overlap": 7}` |

## Evidence-or-review simulation

The simulation assumes ideal adjudication at panel admission. A verified payment arrives at 24 hours. Verified absence and failed retrieval close at 48 hours. Each UTC arrival date supplies slots for 20% of that day's eligible claims, rounded down. The queue admits the earliest ready cases first and applies the frozen ranking to ties. Pending cases at last arrival plus 48 hours are reported as held.

### Primary · EBM

| Policy | Wrong payouts | Loss (poisha) | Panel | Held at horizon | Legit delayed | Legit delay hours | S-D requests | Payment verified | Absence verified | Failed retrieval | Total cost |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| All-uncertain → panel | 250 | 540805996 | 2502 | 8600 | 9550 | 74939784 | 0 | 0 | 0 | 0 | 317519.6000 |
| Evidence-or-review | 250 | 540805996 | 2502 | 8600 | 9550 | 74946840 | 9501 | 9375 | 126 | 0 | 318499.1000 |
| Request-all-evidence | 188 | 384497723 | 2499 | 8665 | 13212 | 75203448 | 15012 | 14812 | 200 | 0 | 319483.6500 |

#### Phantom family

| Policy | Wrong payouts | Loss (poisha) | Panel | Held at horizon | Legit delayed | Legit delay hours | S-D requests | Payment verified | Absence verified | Failed retrieval | Total cost |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| All-uncertain → panel | 62 | 156308273 | 31 | 107 | 0 | 0 | 0 | 0 | 0 | 0 | 627.7500 |
| Evidence-or-review | 62 | 156308273 | 31 | 107 | 0 | 0 | 126 | 0 | 126 | 0 | 640.3500 |
| Request-all-evidence | 0 | 0 | 46 | 154 | 0 | 0 | 200 | 0 | 200 | 0 | 31.5000 |

### Sensitivity · XGBoost

| Policy | Wrong payouts | Loss (poisha) | Panel | Held at horizon | Legit delayed | Legit delay hours | S-D requests | Payment verified | Absence verified | Failed retrieval | Total cost |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| All-uncertain → panel | 326 | 715203397 | 2502 | 7612 | 8638 | 66141240 | 0 | 0 | 0 | 0 | 281609.0000 |
| Evidence-or-review | 326 | 715203397 | 2502 | 7612 | 8635 | 66146544 | 8886 | 8757 | 129 | 0 | 282519.7000 |
| Request-all-evidence | 260 | 572875232 | 2499 | 7681 | 13212 | 66397776 | 15012 | 14812 | 200 | 0 | 283504.3500 |

#### Phantom family

| Policy | Wrong payouts | Loss (poisha) | Panel | Held at horizon | Legit delayed | Legit delay hours | S-D requests | Payment verified | Absence verified | Failed retrieval | Total cost |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| All-uncertain → panel | 66 | 142328165 | 36 | 98 | 0 | 0 | 0 | 0 | 0 | 0 | 669.0000 |
| Evidence-or-review | 66 | 142328165 | 35 | 99 | 0 | 0 | 129 | 0 | 129 | 0 | 681.6500 |
| Request-all-evidence | 0 | 0 | 48 | 152 | 0 | 0 | 200 | 0 | 200 | 0 | 32.0000 |

### Sensitivity · TabM

| Policy | Wrong payouts | Loss (poisha) | Panel | Held at horizon | Legit delayed | Legit delay hours | S-D requests | Payment verified | Absence verified | Failed retrieval | Total cost |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| All-uncertain → panel | 320 | 646680092 | 2502 | 8003 | 9022 | 69072648 | 0 | 0 | 0 | 0 | 293770.2000 |
| Evidence-or-review | 320 | 646680092 | 2502 | 8003 | 9022 | 69079056 | 8420 | 8300 | 120 | 0 | 294638.9000 |
| Request-all-evidence | 257 | 538875098 | 2499 | 8069 | 13212 | 69353136 | 15012 | 14812 | 200 | 0 | 295797.3500 |

#### Phantom family

| Policy | Wrong payouts | Loss (poisha) | Panel | Held at horizon | Legit delayed | Legit delay hours | S-D requests | Payment verified | Absence verified | Failed retrieval | Total cost |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| All-uncertain → panel | 63 | 107804994 | 33 | 104 | 0 | 0 | 0 | 0 | 0 | 0 | 638.2500 |
| Evidence-or-review | 63 | 107804994 | 33 | 104 | 0 | 0 | 120 | 0 | 120 | 0 | 650.2500 |
| Request-all-evidence | 0 | 0 | 46 | 154 | 0 | 0 | 200 | 0 | 200 | 0 | 31.5000 |

## What this does and does not show

Task C measures detection of injected scenarios on synthetic claims. Caught loss is the share of constructed loss assigned to selected cases. The scores have no interpretation as real-world fraud probabilities.

Task P uses weak provider labels from the Medicare-derived archive. Reimbursements and claim counts are strong volume baselines, and patient overlap remains possible across providers. Neither the provider labels nor these results establish fraud on real claims.

Conformal coverage is empirical on each test cohort. Exchangeability can fail across hospitals and under the sealed scenario shift, so nominal coverage carries no guarantee there.

## Exploratory (post-exposure): deployed policy v3

This comparison uses the already exposed Task C test and sealed cohorts and the frozen EBM predictions. The three Phase 2 comparator rows reproduce the confirmatory policy results.

The calibration-only boundary is 170,731,707 score units, at rank 1,000 of 5,004 eligible claims. 832 scored strictly above and 410 tied at the boundary. The inclusive deployed gate sends 1,242 (24.82%) of the eligible calibration claims to review based on the score. The preregistered score, raw margin and ASCII claim ID order selects the boundary rank. The live score comparison includes every claim at that score.

Verified S-A, S-B and S-C fact checks come first. The score threshold, OOD and the fraud singleton route to the panel. The two-label set alone allows the payment check. Otherwise eligible claims request S-D once, with payment available after 24 hours. Absence or a failed check closes to the panel after 48 hours. The simulation retains UTC 20% windows, the ideal panel, and the Phase 2 request, delay and disposition costs. Synthetic fixtures stand in for verified evidence. The simulation does not exercise on-chain signature, anchor or private-payload verification.

The two v2 rows are POST-EXPOSURE EXPLORATORY. Both use the existing diagnostic v2 invoice, regulator and receipt decisions without a payment check or an independent OOD or conformal bar. Frozen Fabric XGBoost uses its deployed integer threshold of 86,932,212. EBM uses the accepted conservative threshold of 170,731,707. Both rows share v3's scenario cohort, day windows, admissions, ideal panel and cost model.

The pre-registered policies' lower wrong-payout counts come with roughly 8,600 unresolved claims at the evaluation horizon. The queue has no bound on unresolved backlog. Their wrong-payout counts are not a like-for-like comparison with v3's lower-backlog operating point.

| Policy | Wrong payouts | Loss (poisha) | Panel | Held | Legitimate delayed | S-D requests | Verified absence | Cost |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Evidence-or-review | 250 | 540,805,996 | 2,502 | 8,600 | 9,550 | 9,501 | 126 | 318,499.10 |
| All-uncertain → panel | 250 | 540,805,996 | 2,502 | 8,600 | 9,550 | 0 | 0 | 317,519.60 |
| Request-all-evidence | 188 | 384,497,723 | 2,499 | 8,665 | 13,212 | 15,012 | 200 | 319,483.65 |
| Verify-before-pay (exploratory) | 682 | 1,858,519,368 | 2,502 | 1,293 | 13,210 | 11,375 | 158 | 54,341.80 |
| v2 + frozen XGBoost (exploratory) | 1,219 | 3,675,759,351 | 2,262 | 3,555 | 5,221 | 0 | 0 | 133,949.60 |
| v2 + EBM (exploratory) | 842 | 2,211,168,521 | 2,502 | 1,052 | 2,594 | 0 | 0 | 45,542.90 |

### Phantom-family outcomes (200 claims)

| Policy | Wrong payouts | Loss (poisha) | Panel | Held | Legitimate delayed | S-D requests | Verified absence | Cost |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Evidence-or-review | 62 | 156,308,273 | 31 | 107 | 0 | 126 | 126 | 640.35 |
| All-uncertain → panel | 62 | 156,308,273 | 31 | 107 | 0 | 0 | 0 | 627.75 |
| Request-all-evidence | 0 | 0 | 46 | 154 | 0 | 200 | 200 | 31.50 |
| Verify-before-pay (exploratory) | 0 | 0 | 132 | 68 | 0 | 158 | 158 | 48.80 |
| v2 + frozen XGBoost (exploratory) | 129 | 303,220,578 | 28 | 43 | 0 | 0 | 0 | 1,297.00 |
| v2 + EBM (exploratory) | 158 | 347,523,174 | 25 | 17 | 0 | 0 | 0 | 1,586.25 |

### Trade-off against the same model without payment verification

Against v2 + EBM, verify-before-pay has 160 fewer wrong payouts (842 to 682) and 352,649,153 poisha less loss. Phantom-family wrong payouts fall from 158 to 0. In exchange it delays 10,616 more legitimate claims (2,594 to 13,210) and emits 11,375 S-D requests. Under the Phase 2 cost weights its total cost is 54,341.80 against 45,542.90, 19.3% higher. The case for v3 is that no claim is paid automatically without verified payment evidence, which closes phantom billing in this replay. It is not the lowest-cost policy under these weights.

Against the current live rule, v2 + frozen XGBoost, v3 has 537 fewer wrong payouts (1,219 to 682) and 49.4% less loss. Most of that reduction comes from the model: v2 + EBM alone has 377 fewer wrong payouts than v2 + frozen XGBoost, but 29 more phantom-family wrong payouts, because no score can observe that a payment did not occur.

Each day the queue admits the smaller of the day's slots and the waiting claims, so a slot goes unused only on a day whose queue emptied. v2 + frozen XGBoost admits 2,262 claims against 2,502 for v3 because its queue was empty on some early days. Its 3,555 held claims accumulated after those days.

Run the combined confirmatory and exploratory replay from the repository root:

```powershell
.venv-ml/Scripts/python.exe -B benchmarks/ml-v2/phase3_policy_replay.py
```
