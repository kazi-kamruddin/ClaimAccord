"""Fit two tiny CPU-only toy models to verify the pinned environment."""
import os
from importlib.metadata import version

from dataset_facts import peak_rss_mib

PACKAGES = (
    "xgboost", "interpret", "torch", "tabm", "scikit-learn", "pandas", "numpy", "scipy",
)


def main():
    for variable in ("OMP_NUM_THREADS", "OPENBLAS_NUM_THREADS", "MKL_NUM_THREADS"):
        os.environ[variable] = "1"

    import numpy as np
    import pandas as pd
    import scipy
    import sklearn
    import torch
    import xgboost
    from interpret.glassbox import ExplainableBoostingClassifier
    from tabm import TabM

    # Version/importability and a CPU binary are part of this gate.
    for package in PACKAGES:
        print(f"{package}=={version(package)}", flush=True)
    assert pd.__version__ and scipy.__version__ and sklearn.__version__ and xgboost.__version__
    assert torch.version.cuda is None and "+cpu" in torch.__version__

    seed = 20261130
    rng = np.random.default_rng(seed)
    features = rng.normal(size=(2000, 8)).astype(np.float32)
    labels = ((features[:, 0] * features[:, 1] + features[:, 2]) > 0).astype(np.float32)

    ebm = ExplainableBoostingClassifier(
        interactions=1, max_bins=16, max_interaction_bins=8, outer_bags=2,
        max_rounds=25, n_jobs=1, random_state=seed,
    ).fit(features, labels)
    probabilities = ebm.predict_proba(features)
    assert probabilities.shape == (2000, 2) and np.isfinite(probabilities).all()
    print("EBM fit passed on 2,000 toy rows", flush=True)

    torch.manual_seed(seed)
    torch.set_num_threads(1)
    torch.set_num_interop_threads(1)
    model = TabM.make(
        n_num_features=features.shape[1], cat_cardinalities=[], d_out=1,
        arch_type="tabm-mini", n_blocks=2, d_block=32, k=4, dropout=0.0,
    ).cpu()
    optim = torch.optim.AdamW(model.parameters(), lr=0.001)
    x, y = torch.from_numpy(features), torch.from_numpy(labels)
    for batch, truth in zip(x.split(128), y.split(128), strict=True):
        optim.zero_grad(set_to_none=True)
        logits = model(batch).squeeze(-1)
        assert logits.shape == (len(batch), 4)
        loss = torch.nn.functional.binary_cross_entropy_with_logits(logits, truth[:, None].expand_as(logits))
        assert torch.isfinite(loss).item()
        loss.backward()
        optim.step()
    with torch.no_grad():
        prediction = model.eval()(x)
        assert prediction.shape == (2000, 4, 1) and torch.isfinite(prediction).all().item()
    print("TabM fit passed on 2,000 toy rows", flush=True)
    print(f"Peak RSS {peak_rss_mib():.1f} MiB", flush=True)


if __name__ == "__main__":
    main()
