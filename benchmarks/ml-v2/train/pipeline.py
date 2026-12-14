"""Training-only model selection, full refits and split calibration."""
import argparse
import pickle
from contextlib import contextmanager
from threading import Event, Thread
from time import perf_counter

import numpy as np
import psutil
from scipy.stats import spearmanr
from sklearn.metrics import average_precision_score

from dataset_facts import peak_rss_mib
from intexport.integer import export_model, fit_calibration, fit_conformal, fit_ood, probability, score_margins
from study import (
    FAMILIES, FIT_SPLITS, RUN, environment, feature_names, fit_input, fold_index, json_read, log, model_path, store_json,
)
from train.models import GRID, fit


@contextmanager
def measure():
    """Sample fit working sets independently so earlier fits do not mask later peaks."""
    process = psutil.Process()
    end = Event()
    stats = {"peakMiB": 0.0}

    def observe():
        stats["peakMiB"] = max(stats["peakMiB"], process.memory_info().rss / 2**20)

    def poll():
        while not end.wait(0.05):
            observe()

    observe()
    monitor = Thread(target=poll, daemon=True)
    monitor.start()
    start = perf_counter()
    try:
        yield stats
    finally:
        end.set()
        monitor.join()
        observe()
        stats["seconds"] = round(perf_counter() - start, 6)
        stats["peakMiB"] = round(stats["peakMiB"], 3)
        if stats["peakMiB"] > 3072:
            raise RuntimeError("A study fit exceeded the 3 GiB working-set limit")


def integer_model(family, fitted):
    return export_model(family, fitted.estimator, median=fitted.median, mean=fitted.mean, sd=fitted.sd)


def contribution_stats(model, validation):
    averages = np.mean(np.abs(model.eval_terms(validation)), axis=0)
    return {",".join(map(str, term)): float(value)
            for term, value in zip(model.term_features_, averages, strict=True)}


def fold_stability(folds):
    result = []
    for a, b in ((0, 1), (0, 2), (1, 2)):
        left, right = folds[a], folds[b]
        union = sorted(left.keys() | right.keys())
        rank = spearmanr([left.get(name, 0) for name in union], [right.get(name, 0) for name in union]).statistic
        top = lambda stats: set(sorted(stats, key=lambda name: (-stats[name], tuple(map(int, name.split(",")))))[:10])
        result.append({"folds": [a, b], "spearman": float(rank) if np.isfinite(rank) else None,
                       "top10Overlap": len(top(left) & top(right))})
    return result


def select(task, family, groups, labels, values, checkpoint=None):
    folds = np.asarray([fold_index(group) for group in groups])
    if not all(len(set(labels[folds == fold])) == 2 for fold in range(3)):
        raise ValueError(f"Missing a class in a Task {task} validation fold")
    records = json_read(checkpoint) if checkpoint and checkpoint.exists() else []
    grid = GRID[family]
    for index, params in enumerate(grid):
        if index == len(records):
            records.append({"grid": params, "folds": []})
        cell = records[index]
        if cell["grid"] != params:
            raise RuntimeError("Cannot resume a different training grid")
        for fold in range(len(cell["folds"]), 3):
            hold = folds == fold
            with measure() as stats:
                model = fit(family, params, values[~hold], labels[~hold])
            with measure() as scoring_stats:
                score = score_margins(family, integer_model(family, model), values[hold], task)
                ap = float(average_precision_score(labels[hold], score))
                contributions = contribution_stats(model.estimator, values[hold]) if family == "ebm" else None
            cell["folds"].append({"fold": fold, "ap": ap, "fit": stats, "integerScoring": scoring_stats,
                                  **({"meanAbsContributions": contributions} if contributions is not None else {})})
            if checkpoint is not None:
                store_json(checkpoint, records)
            print(f"{task} {family} grid {index + 1}/{len(grid)} fold {fold + 1}/3 | "
                  f"AP={ap:.6f} | fit={stats['seconds']:.2f}s | score={scoring_stats['seconds']:.2f}s", flush=True)
            del model
    if len(records) != len(grid) or any(len(cell["folds"]) != 3 for cell in records):
        raise ValueError("Incomplete grid selection")
    means = [sum(fold["ap"] for fold in cell["folds"]) / 3 for cell in records]
    winner = max(range(len(grid)), key=means.__getitem__)
    return records, means, winner


def load_checkpoint(task, family):
    with model_path(task, family).open("rb") as source:
        return pickle.load(source)


def train_task(task, families):
    loaded = {split: fit_input(task, split) for split in FIT_SPLITS}
    groups, train_y, train_x = loaded["train"]
    _, cal_y, cal_x = loaded["calibration"]
    _, conformal_y, conformal_x = loaded["conformal"]
    names = feature_names(task)
    root = RUN / "models"
    root.mkdir(parents=True, exist_ok=True)
    ood_path = root / f"{task}-ood.json"
    if not ood_path.exists():
        with measure() as stats:
            ood = fit_ood(train_x[train_y == 0], cal_x[cal_y == 0], task)
        store_json(ood_path, {"fit": stats, "parameters": ood})
    ood = json_read(ood_path)["parameters"]
    for family in families:
        expected = model_path(task, family)
        if expected.exists():
            print(f"Using complete checkpoint {expected.name}", flush=True)
            continue
        records, means, winner = select(task, family, groups, train_y, train_x, root / f"{task}-{family}-grid.json")
        with measure() as refit_stats:
            model = fit(family, GRID[family][winner], train_x, train_y)
        with measure() as calibration_stats:
            integer = integer_model(family, model)
            calibration = fit_calibration(score_margins(family, integer, cal_x, task), cal_y)
            conformal_scores = score_margins(family, integer, conformal_x, task)
            conformal = fit_conformal([probability(calibration, margin) for margin in conformal_scores], conformal_y)
        candidate = {"schema": "fabric-ml-v2-int-v1", "task": task, "family": family, "features": names,
                     "model": integer, "calibration": calibration, "conformal": conformal, "ood": ood}
        selected_record = records[winner]
        stability = fold_stability([fold["meanAbsContributions"] for fold in selected_record["folds"]]) if family == "ebm" else None
        info = {"grid": records, "meanFoldAP": means, "selectionIndex": winner, "selected": GRID[family][winner],
                "refit": refit_stats, "calibrationConformal": calibration_stats, "stability": stability,
                "accessedSplits": list(loaded), "fitThreadCount": 1}
        store_json(root / f"{task}-{family}-selection.json", info)
        temporary = expected.with_suffix(".pkl.tmp")
        with temporary.open("wb") as writer:
            pickle.dump({"fitted": model, "artifact": candidate, "metadata": info}, writer, protocol=5)
        temporary.replace(expected)
        print(f"Saved {expected.name} | selected {GRID[family][winner]} | refit={refit_stats['seconds']:.2f}s", flush=True)
        del model


def determinism():
    ids, labels, values = fit_input("C", "train")
    original = json_read(RUN / "models/C-nb-selection.json")
    records, means, choice = select("C", "nb", ids, labels, values)
    scores = [fold["ap"] for cell in records for fold in cell["folds"]]
    expected = [fold["ap"] for cell in original["grid"] for fold in cell["folds"]]
    if scores != expected or means != original["meanFoldAP"] or choice != original["selectionIndex"]:
        raise ValueError("Task C NB train-only selection is not deterministic")
    store_json(RUN / "models/selection-determinism.json", {"task": "C", "family": "nb", "foldScores": scores,
                                                           "selection": choice, "identical": True})
    print(f"Determinism: {len(scores)}/{len(scores)} fold scores and the selected grid cell matched", flush=True)


def main(arguments=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--task", choices=["C", "P", "all"], default="all")
    parser.add_argument("--family", choices=["all", *FAMILIES], default="all")
    args = parser.parse_args(arguments)
    environment()
    if (RUN / "artifact-manifest.json").exists():
        raise RuntimeError("This run is committed; training is frozen")
    planned_tasks = ("C", "P") if args.task == "all" else (args.task,)
    families = FAMILIES if args.family == "all" else (args.family,)
    start = perf_counter()
    for task in planned_tasks:
        train_task(task, families)
    if all(model_path(task, family).is_file() for task in ("C", "P") for family in FAMILIES):
        if not (RUN / "models/selection-determinism.json").exists():
            determinism()
        log("WP2", "DONE", f"train/models.py, train/pipeline.py and models/ | 8/8 full checkpoints and 78/78 grid-fold scores; "
            f"Task C NB rerun 9/9 fold scores and selection matched. Training/calibration/conformal only. "
            f"Process peak {peak_rss_mib():.1f} MiB; invocation {perf_counter() - start:.2f}s. Per-fit resources in selections.")
