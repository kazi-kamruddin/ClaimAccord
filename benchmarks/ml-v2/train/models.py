"""Fit only the pre-registered model families and grids."""
import os
import random
from dataclasses import dataclass

import numpy as np
from study import SEED

GRID = {
    "nb": tuple({"alpha": alpha} for alpha in (0.5, 1.0, 2.0)),
    "xgboost": tuple({"max_depth": depth, "learning_rate": rate} for depth in (2, 3) for rate in (0.05, 0.1)),
    "ebm": tuple({"interactions": n} for n in (0, 5)),
    "tabm": tuple({"n_blocks": blocks, "lr": rate} for blocks in (2, 3) for rate in (0.0005, 0.001)),
}


@dataclass
class Fitted:
    estimator: object
    median: object = None
    mean: object = None
    sd: object = None


def torch_cpu():
    import torch

    if torch.get_num_threads() != 1:
        torch.set_num_threads(1)
    if not torch.are_deterministic_algorithms_enabled():
        torch.set_num_interop_threads(1)
        torch.use_deterministic_algorithms(True)
    if torch.version.cuda is not None:
        raise RuntimeError("The pre-registered environment requires a CPU-only PyTorch build")
    return torch


def fit(family, params, x, y):
    random.seed(SEED)
    np.random.seed(SEED)
    if family == "nb":
        from sklearn.naive_bayes import BernoulliNB

        median = np.median(x.astype(np.float64), axis=0)
        model = BernoulliNB(alpha=params["alpha"], binarize=None, fit_prior=True).fit(x > median, y)
        return Fitted(model, median=median)
    if family == "xgboost":
        from xgboost import XGBClassifier

        model = XGBClassifier(
            objective="binary:logistic", tree_method="hist", device="cpu", n_estimators=64,
            subsample=1, colsample_bytree=1, n_jobs=1, random_state=SEED, **params,
        ).fit(x, y)
        return Fitted(model)
    if family == "ebm":
        from interpret.glassbox import ExplainableBoostingClassifier

        model = ExplainableBoostingClassifier(
            max_rounds=1000, max_bins=64, max_interaction_bins=16, outer_bags=4,
            inner_bags=0, learning_rate=0.03, n_jobs=1, random_state=SEED, **params,
        ).fit(x, y)
        return Fitted(model)
    if family != "tabm":
        raise ValueError(f"Unknown model family {family}")

    from tabm import TabM

    torch = torch_cpu()
    torch.manual_seed(SEED)
    shuffler = torch.Generator(device="cpu").manual_seed(SEED)
    source = x.astype(np.float64)
    mean = source.mean(axis=0)
    sd = source.std(axis=0)
    sd[sd == 0] = 1
    features = torch.from_numpy(standardized(x, mean, sd))
    labels = torch.from_numpy(y.astype(np.float32))
    model = TabM.make(
        n_num_features=x.shape[1], cat_cardinalities=[], d_out=1, arch_type="tabm-mini",
        n_blocks=params["n_blocks"], d_block=256, k=16, activation="ReLU", dropout=0.0,
    ).cpu()
    optimizer = torch.optim.AdamW(model.parameters(), lr=params["lr"], weight_decay=0.0001)
    for _ in range(12):
        for indexes in torch.randperm(len(x), generator=shuffler).split(256):
            optimizer.zero_grad(set_to_none=True)
            logits = model(features[indexes]).squeeze(-1)
            targets = labels[indexes, None].expand_as(logits)
            loss = torch.nn.functional.binary_cross_entropy_with_logits(logits, targets)
            if not torch.isfinite(loss).item():
                raise ValueError("TabM produced a nonfinite loss")
            loss.backward()
            optimizer.step()
    return Fitted(model.eval(), mean=mean, sd=sd)


def standardized(values, mean, sd):
    return np.clip((values.astype(np.float64) - mean) / sd, -8, 8).astype(np.float32)


def float_margin(family, fitted, x):
    model = fitted.estimator
    if family == "nb":
        log_prob = model.predict_log_proba(x > fitted.median)
        return log_prob[:, 1] - log_prob[:, 0]
    if family == "xgboost":
        return model.predict(x, output_margin=True)
    if family == "ebm":
        return model.decision_function(x)
    if family == "tabm":
        torch = torch_cpu()
        features = torch.from_numpy(standardized(x, fitted.mean, fitted.sd))
        with torch.inference_mode():
            return np.concatenate([model(batch).mean(dim=1).numpy()[:, 0] for batch in features.split(256)])
    raise ValueError(f"Unknown model family {family}")
