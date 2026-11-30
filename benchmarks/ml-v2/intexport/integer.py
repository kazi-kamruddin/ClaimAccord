"""Phase 2 integer artifact export, calibration and reference evaluation."""

import json
import math
from bisect import bisect_right
from itertools import islice
from numbers import Real
from struct import pack, unpack

import numpy as np

FEATURE_SCALE = 1_000_000
PROBABILITY_SCALE = 1_000_000_000
TABM_SCALE = 1 << 20
INT64_MAX = (1 << 63) - 1
BATCH_ROWS = 256


def round_div(numerator, denominator):
    """Round an exact quotient to nearest, with ties away from zero."""
    if denominator <= 0:
        raise ValueError("Rounding denominator must be positive")
    magnitude, remainder = divmod(abs(int(numerator)), int(denominator))
    magnitude += 2 * remainder >= denominator
    return -magnitude if numerator < 0 else magnitude


def quantize(value, scale=FEATURE_SCALE):
    """Quantise the exact binary value of a finite real number."""
    if isinstance(value, (bool, np.bool_)) or not isinstance(value, Real):
        raise ValueError("Expected a finite numeric coefficient")
    value = float(value)
    if not math.isfinite(value):
        raise ValueError("Expected a finite numeric coefficient")
    numerator, denominator = value.as_integer_ratio()
    return round_div(numerator * scale, denominator)


def _encoded(array, scale=FEATURE_SCALE):
    array = np.asarray(array)
    data = [str(quantize(value, scale)) for value in array.flat]
    return np.asarray(data, dtype=object).reshape(array.shape).tolist()


def _ingress(values, task):
    if task not in {"C", "P"}:
        raise ValueError("Unknown task feature contract")
    row = []
    for value in values:
        if value is None:
            row.append(None)
            continue
        if isinstance(value, (bool, np.bool_)) or not isinstance(value, Real):
            raise ValueError("Expected a finite numeric feature or null")
        if task == "C":
            try:
                value = unpack("!f", pack("!f", value))[0]
            except OverflowError as error:
                raise ValueError("Feature does not fit float32") from error
        row.append(quantize(value))
    return row


def _export_nb(estimator, median):
    log_positive = estimator.feature_log_prob_
    log_negative = np.log1p(-np.exp(log_positive))
    negative_difference = log_negative[1] - log_negative[0]
    intercept = estimator.class_log_prior_[1] - estimator.class_log_prior_[0]
    intercept += negative_difference.sum()
    if tuple(estimator.classes_) != (0, 1) or median is None:
        raise ValueError("Expected binary NB with fitted feature medians")
    return {
        "threshold": _encoded(median),
        "intercept": str(quantize(intercept)),
        "increment": _encoded(log_positive[1] - log_positive[0] - negative_difference),
    }


def _export_xgboost(estimator):
    booster = estimator.get_booster() if hasattr(estimator, "get_booster") else estimator
    learner = json.loads(booster.save_raw(raw_format="json"))["learner"]
    encoded_base = learner["learner_model_param"]["base_score"]
    score = json.loads(encoded_base)
    if isinstance(score, list):
        score, = score
    objective = learner["objective"]["name"]
    if objective == "binary:logistic":
        score = math.log(score / (1 - score))
    elif objective != "binary:logitraw":
        raise ValueError(f"Unsupported XGBoost objective {objective}")

    trees = []
    for tree in learner["gradient_booster"]["model"]["trees"]:
        if tree["categories"] or any(kind != 0 for kind in tree["split_type"]):
            raise ValueError("Unsupported categorical XGBoost split")
        nodes = []
        for index, (left, right) in enumerate(zip(tree["left_children"], tree["right_children"], strict=True)):
            condition = str(quantize(np.float32(tree["split_conditions"][index])))
            if left < 0:
                nodes.append({"leaf": condition})
            else:
                nodes.append({
                    "feature": tree["split_indices"][index],
                    "threshold": condition,
                    "left": left,
                    "right": right,
                    "missing": left if tree["default_left"][index] else right,
                })
        trees.append(nodes)
    return {"intercept": str(quantize(score)), "trees": trees}


def _export_ebm(estimator):
    intercept, = np.ravel(estimator.intercept_)
    terms = []
    for features, scores in zip(estimator.term_features_, estimator.term_scores_, strict=True):
        if not 1 <= len(features) <= 2:
            raise ValueError("Expected EBM main effects and pairwise terms")
        cuts = []
        for feature in features:
            per_order = estimator.bins_[feature]
            edges = per_order[min(len(per_order), len(features)) - 1]
            if not isinstance(edges, np.ndarray):
                raise ValueError("Unsupported categorical EBM feature")
            cuts.append(_encoded(edges))
        shape = [len(edges) + 3 for edges in cuts]
        if list(scores.shape) != shape:
            raise ValueError("Unexpected EBM bin table shape")
        terms.append({"features": list(map(int, features)), "cuts": cuts, "shape": shape,
                      "scores": _encoded(scores.ravel())})
    return {"intercept": str(quantize(intercept)), "terms": terms}


def _export_tabm(estimator, mean, sd):
    if mean is None or sd is None or estimator.backbone.affine.bias is not None:
        raise ValueError("Expected tabm-mini with fitted numeric scaling")

    def make_array(tensor):
        return _encoded(tensor.detach().cpu().numpy(), TABM_SCALE)

    layers = []
    for block in estimator.backbone.blocks:
        layer = block[0]
        layers.append({"weights": make_array(layer.weight), "bias": make_array(layer.bias)})
    return {
        "mean": _encoded(mean),
        "invSd": _encoded(1 / np.asarray(sd)),
        "scales": make_array(estimator.backbone.affine.weight),
        "layers": layers,
        "output": {"weights": make_array(estimator.output.weight.squeeze(-1)),
                   "bias": make_array(estimator.output.bias.squeeze(-1))},
    }


def export_model(family, estimator, *, median=None, mean=None, sd=None):
    if family == "nb":
        return _export_nb(estimator, median)
    if family == "xgboost":
        return _export_xgboost(estimator)
    if family == "ebm":
        return _export_ebm(estimator)
    if family == "tabm":
        return _export_tabm(estimator, mean, sd)
    raise ValueError(f"Unknown model family {family}")


def _parse_integers(value):
    if isinstance(value, dict):
        return {key: _parse_integers(element) for key, element in value.items()}
    if isinstance(value, list):
        return [_parse_integers(element) for element in value]
    return int(value) if isinstance(value, str) else value


def _standardize(row, mean, inv_sd, scale):
    limit = 8 * scale
    return [
        0 if value is None else min(limit, max(-limit,
            round_div((value - center) * inverse * scale, FEATURE_SCALE**2)))
        for value, center, inverse in zip(row, mean, inv_sd, strict=True)
    ]


def _nb(model, row):
    if None in row:
        raise ValueError("Missing NB input")
    return model["intercept"] + sum(
        increment for value, cut, increment in zip(row, model["threshold"], model["increment"], strict=True)
        if value > cut
    )


def _xgboost(model, row):
    margin = model["intercept"]
    for tree in model["trees"]:
        node = tree[0]
        while "leaf" not in node:
            value = row[node["feature"]]
            if value is None:
                child = node["missing"]
            else:
                child = node["left"] if value < node["threshold"] else node["right"]
            node = tree[child]
        margin += node["leaf"]
    return margin


def _ebm(model, row):
    contributions = []
    for term in model["terms"]:
        index = 0
        for feature, cuts, size in zip(term["features"], term["cuts"], term["shape"], strict=True):
            value = row[feature]
            axis = 0 if value is None else 1 + bisect_right(cuts, value)
            index = index * size + axis
        contributions.append(term["scores"][index])
    return model["intercept"] + sum(contributions), contributions


def _dot(a, b):
    return sum(x * y for x, y in zip(a, b, strict=True))


def tabm_margin_unbounded(model, row):
    """Reference TabM margin from a parsed integer model and ingressed row."""
    if None in row:
        raise ValueError("Missing TabM input")
    normalized = _standardize(row, model["mean"], model["invSd"], TABM_SCALE)
    total = 0
    for factors, out_weights, out_bias in zip(
        model["scales"], model["output"]["weights"], model["output"]["bias"], strict=True,
    ):
        hidden = [round_div(value * factor, TABM_SCALE)
                  for value, factor in zip(normalized, factors, strict=True)]
        for layer in model["layers"]:
            hidden = [
                max(0, round_div(_dot(hidden, weights), TABM_SCALE) + bias)
                for weights, bias in zip(layer["weights"], layer["bias"], strict=True)
            ]
        total += round_div(_dot(hidden, out_weights), TABM_SCALE) + out_bias
    return round_div(total, len(model["scales"]))


def _array_round(values, divisor):
    # This helper's callers leave room for abs() at the signed minimum.
    quotient, remainder = np.divmod(np.abs(values), divisor)
    return np.where(values < 0, -1, 1) * (quotient + (remainder * 2 >= divisor))


def _weights_bound(rows):
    return max(sum(map(abs, row)) for row in rows)


class _TabMBatch:
    """Exact fast path when Python integer bounds prove int64 operations safe."""

    def __init__(self, model):
        self.model = model
        biggest_factor = max(abs(x) for row in model["scales"] for x in row)
        self.enabled = 8 * TABM_SCALE * biggest_factor <= INT64_MAX
        self.layers = []
        activation_bound = round_div(8 * TABM_SCALE * biggest_factor, TABM_SCALE)
        for layer in model["layers"] + [model["output"]]:
            weights_bound = _weights_bound(layer["weights"])
            dot_bound = activation_bound * weights_bound
            bias_bound = max(map(abs, layer["bias"]))
            activation_bound = round_div(dot_bound, TABM_SCALE) + bias_bound
            if max(weights_bound, dot_bound, activation_bound) > INT64_MAX:
                self.enabled = False
            if self.enabled:
                self.layers.append((np.asarray(layer["weights"], dtype=np.int64),
                                    np.asarray(layer["bias"], dtype=np.int64)))
        self.enabled = self.enabled and activation_bound * len(model["scales"]) <= INT64_MAX
        if self.enabled:
            self.factors = np.asarray(model["scales"], dtype=np.int64)

    def __call__(self, rows):
        if not self.enabled:
            return [tabm_margin_unbounded(self.model, row) for row in rows]
        if any(None in row for row in rows):
            raise ValueError("Missing TabM input")
        mean, inv_sd = self.model["mean"], self.model["invSd"]
        normalized = np.asarray([_standardize(row, mean, inv_sd, TABM_SCALE) for row in rows], dtype=np.int64)
        heads, features = self.factors.shape
        hidden = _array_round(normalized[:, None, :] * self.factors, TABM_SCALE)
        hidden = hidden.reshape(-1, features)
        for weights, biases in self.layers[:-1]:
            hidden = np.maximum(0, _array_round(hidden @ weights.T, TABM_SCALE) + biases)
        weights, biases = self.layers[-1]
        products = hidden.reshape(len(rows), heads, -1) * weights
        final = _array_round(products.sum(axis=2, dtype=np.int64), TABM_SCALE) + biases
        return _array_round(final.sum(axis=1, dtype=np.int64), heads).tolist()


def _batches(values):
    iterator = iter(values)
    while batch := list(islice(iterator, BATCH_ROWS)):
        yield batch


def _margins(family, model):
    if family == "tabm":
        score = _TabMBatch(model)
        return lambda rows: ((margin, None) for margin in score(rows))
    if family == "ebm":
        return lambda rows: (_ebm(model, row) for row in rows)
    score = {"nb": _nb, "xgboost": _xgboost}[family]
    return lambda rows: ((score(model, row), None) for row in rows)


def score_margins(family, model, values, task):
    score = _margins(family, _parse_integers(model))
    return [margin for batch in _batches(values)
            for margin, _ in score([_ingress(row, task) for row in batch])]


def _probability(x, y, margin):
    upper = bisect_right(x, margin)
    if upper == 0:
        return y[0]
    if upper == len(x):
        return y[-1]
    lower = upper - 1
    return y[lower] + round_div((margin - x[lower]) * (y[upper] - y[lower]), x[upper] - x[lower])


def probability(calibration, margin):
    cal = _parse_integers(calibration)
    return _probability(cal["x"], cal["y"], int(margin))


def fit_calibration(margins, labels):
    # Shift before floating point to preserve spacing between adjacent large margins.
    from sklearn.isotonic import IsotonicRegression

    margins = list(map(int, margins))
    origin = min(margins)
    if max(margins) - origin > 2**53:
        raise ValueError("Isotonic fitting cannot preserve integer breakpoint spacing")
    model = IsotonicRegression(y_min=0, y_max=1, out_of_bounds="clip").fit(
        np.asarray([value - origin for value in margins], dtype=np.float64), labels,
    )
    return {"x": [str(int(value) + origin) for value in model.X_thresholds_],
            "y": _encoded(model.y_thresholds_, PROBABILITY_SCALE)}


def fit_conformal(probabilities, labels):
    classes = [[], []]
    for probability_units, label in zip(probabilities, labels, strict=True):
        index = int(label)
        units = int(probability_units)
        if label not in (0, 1) or probability_units != units or not 0 <= units <= PROBABILITY_SCALE:
            raise ValueError("Invalid conformal fit row")
        classes[index].append(units if index == 0 else PROBABILITY_SCALE - units)
    thresholds = []
    for values in classes:
        rank = (9 * (len(values) + 1) + 9) // 10
        thresholds.append(str(sorted(values)[rank - 1] if rank <= len(values) else PROBABILITY_SCALE))
    return thresholds


class _Distance:
    def __init__(self, ood):
        self.ood = ood
        precision = ood["precision"]
        self.precision = None
        # The final dot is always an unbounded Python integer. Only the inner
        # products need a proof, since the full quadratic can exceed int64.
        if 8 * FEATURE_SCALE * _weights_bound(precision) <= INT64_MAX:
            self.precision = np.asarray(precision, dtype=np.int64)

    def __call__(self, rows):
        ood = self.ood
        normalized = [_standardize(row, ood["mean"], ood["invSd"], FEATURE_SCALE) for row in rows]
        if self.precision is None:
            inner = ([_dot(weights, row) for weights in ood["precision"]] for row in normalized)
        else:
            inner = (np.asarray(normalized, dtype=np.int64) @ self.precision.T).tolist()
        return [max(0, _dot(row, product)) for row, product in zip(normalized, inner, strict=True)]


def fit_ood(train_legit, cal_legit, task):
    if len(train_legit) == 0 or len(cal_legit) == 0:
        raise ValueError("Missing legitimate rows for OOD")
    train = np.asarray(train_legit, dtype=np.float32 if task == "C" else np.float64).astype(np.float64)
    if train.ndim != 2 or not np.all(np.isfinite(train)):
        raise ValueError("Expected finite legitimate training rows for OOD")
    mean = train.mean(axis=0)
    sd = train.std(axis=0)
    sd[sd == 0] = 1.0
    z = np.clip((train - mean) / sd, -8, 8)
    covariance = np.atleast_2d(np.cov(z, rowvar=False, ddof=0)) if len(z) > 1 else np.zeros((z.shape[1], z.shape[1]))
    precision = np.linalg.inv(covariance + 0.05 * np.eye(z.shape[1]))
    symmetric_precision = (precision + precision.T) / 2
    ood = {"mean": _encoded(mean), "invSd": _encoded(1 / sd),
           "precision": _encoded(symmetric_precision, PROBABILITY_SCALE)}
    distance = _Distance(_parse_integers(ood))
    distances = sorted(value for batch in _batches(cal_legit)
                       for value in distance([_ingress(row, task) for row in batch]))
    rank = (99 * len(distances) + 99) // 100
    return {**ood, "threshold": str(distances[rank - 1])}


def score_rows(artifact, values):
    family, task = artifact["family"], artifact["task"]
    width = len(artifact["features"])
    cal, conformal, ood = map(_parse_integers, (artifact["calibration"], artifact["conformal"], artifact["ood"]))
    scorer = _margins(family, _parse_integers(artifact["model"]))
    distance = _Distance(ood)
    for batch in _batches(values):
        rows = [_ingress(row, task) for row in batch]
        if any(len(row) != width for row in rows):
            raise ValueError("Feature vector width differs from artifact")
        for (margin, terms), dist in zip(scorer(rows), distance(rows), strict=True):
            prob = _probability(cal["x"], cal["y"], margin)
            scores = [prob, PROBABILITY_SCALE - prob]
            output = {
                "margin": str(margin),
                "probability": str(prob),
                "conformal": [label for label in (0, 1) if scores[label] <= conformal[label]],
                "ood": dist > ood["threshold"],
                "distance": str(dist),
            }
            if terms is not None:
                output["terms"] = list(map(str, terms))
            yield output
