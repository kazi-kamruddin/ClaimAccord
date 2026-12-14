"""Publish canonical integer checkpoints and calibration-side fidelity."""
from time import perf_counter

import study

import numpy as np
from scipy.stats import spearmanr
from sklearn.metrics import average_precision_score

from dataset_facts import peak_rss_mib
from intexport.integer import probability, score_margins
from study import FAMILIES, RUN, artifact_path, environment, fit_input, log, store_json
from train.models import float_margin
from train.pipeline import load_checkpoint


def main():
    environment()
    if (RUN / "artifact-manifest.json").exists():
        raise RuntimeError("Cannot change an artifact after commitment")
    if not (RUN / "models/selection-determinism.json").is_file():
        raise RuntimeError("Complete WP2 before publishing any integer artifacts")
    began = perf_counter()
    report = {}
    for task in ("C", "P"):
        _, labels, features = fit_input(task, "calibration")
        report[task] = {}
        for family in FAMILIES:
            checkpoint = load_checkpoint(task, family)
            artifact = checkpoint["artifact"]
            float_scores = float_margin(family, checkpoint["fitted"], features)
            margins = score_margins(family, artifact["model"], features, task)
            correlation = spearmanr(float_scores, margins).statistic
            probability_scores = [probability(artifact["calibration"], margin) for margin in margins]
            float_ap = float(average_precision_score(labels, float_scores))
            integer_ap = float(average_precision_score(labels, margins))
            report[task][family] = {
                "rows": len(labels), "floatingMarginAP": float_ap, "integerMarginAP": integer_ap,
                "integerMinusFloatingAP": integer_ap - float_ap,
                "spearman": float(correlation) if np.isfinite(correlation) else None,
                "integerCalibratedAP": float(average_precision_score(labels, probability_scores)),
            }
            store_json(artifact_path(task, family), artifact)
            print(f"Task {task} {family} | calibration rank correlation {correlation:.6f}", flush=True)
    store_json(RUN / "quantisation-fidelity.json", report)
    log("WP3", "DONE", f"export_phase2.py, intexport/, artifacts/ and quantisation-fidelity.json | 8/8 exports and fidelity checks; "
        f"calibration only. Peak {peak_rss_mib():.1f} MiB; {perf_counter()-began:.2f}s.")


if __name__ == "__main__":
    main()
