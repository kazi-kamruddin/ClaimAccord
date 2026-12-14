import { readFileSync } from "node:fs";
import { compileDense, dot } from "./dense-i64.mjs";
import { clipSymmetric, FEATURE_SCALE, inputUnits, PROBABILITY_SCALE, roundDiv, TABM_SCALE, upperBound } from "./integer-math.mjs";

export { canonical, hash } from "../xgboost.mjs";

const SCHEMA = "fabric-ml-v2-int-v1";
const INTEGER = /^(?:0|-?[1-9][0-9]*)(?![\s\S])/u;

function requireValid(condition, field) {
  if (!condition) throw new TypeError("Invalid ML v2 " + field);
}

function record(input, field) {
  requireValid(input !== null && typeof input === "object" && !Array.isArray(input), field);
  return input;
}

function array(input, length, field) {
  requireValid(Array.isArray(input) && (length === null || input.length === length), field + " dimensions");
  // Array holes bypass .map and .every, unlike explicit JSON nulls.
  for (let i = 0; i < input.length; i++) requireValid(Object.hasOwn(input, i), field + " sparse array");
  return input;
}

function decimal(input, field) {
  requireValid(typeof input === "string" && INTEGER.test(input), field + " integer");
  return BigInt(input);
}

function decimals(input, length, field) {
  return array(input, length, field).map((value) => decimal(value, field));
}

function standardisation(input, width, field) {
  const mean = decimals(input.mean, width, field + " mean");
  const invSd = decimals(input.invSd, width, field + " invSd");
  requireValid(invSd.every((value) => value >= 0n), field + " invSd");
  return { mean, invSd };
}

function probabilities(input, length, field) {
  const result = decimals(input, length, field);
  requireValid(result.every((value) => value >= 0n && value <= PROBABILITY_SCALE), field + " probability");
  return result;
}

function ascending(values, strict) {
  return values.every((value, i) => !i || (strict ? value > values[i - 1] : value >= values[i - 1]));
}

function compileCalibration(input) {
  record(input, "calibration");
  const xs = decimals(input.x, null, "calibration x");
  const ys = probabilities(input.y, xs.length, "calibration y");
  requireValid(xs.length > 0 && ascending(xs, true) && ascending(ys, false), "calibration monotone knots");
  return (margin) => {
    if (margin <= xs[0]) return ys[0];
    if (margin >= xs.at(-1)) return ys.at(-1);
    const right = upperBound(xs, margin);
    const left = right - 1;
    return ys[left] + roundDiv((margin - xs[left]) * (ys[right] - ys[left]), xs[right] - xs[left]);
  };
}

function compileOod(input, width) {
  record(input, "OOD");
  const { mean, invSd } = standardisation(input, width, "OOD");
  const threshold = decimal(input.threshold, "OOD threshold");
  requireValid(threshold >= 0n, "OOD threshold");
  const precision = array(input.precision, width, "OOD precision")
    .map((row) => decimals(row, width, "OOD precision row"));
  for (let i = 0; i < width; i++) {
    for (let j = i + 1; j < width; j++) requireValid(precision[i][j] === precision[j][i], "OOD symmetry");
  }
  return (features) => {
    const z = features.map((x, i) => x === null
      ? 0n
      : clipSymmetric(roundDiv((x - mean[i]) * invSd[i], FEATURE_SCALE), 8n * FEATURE_SCALE));
    let squared = 0n;
    for (let i = 0; i < width; i++) {
      if (z[i] !== 0n) squared += z[i] * dot(precision[i], z);
    }
    const distance = squared < 0n ? 0n : squared;
    return { distance, ood: distance > threshold };
  };
}

function compileNb(model, width) {
  const intercept = decimal(model.intercept, "NB intercept");
  const threshold = decimals(model.threshold, width, "NB threshold");
  const increment = decimals(model.increment, width, "NB increment");
  return (features) => {
    let margin = intercept;
    for (let i = 0; i < width; i++) if (features[i] > threshold[i]) margin += increment[i];
    return { margin };
  };
}

function index(value, limit, field) {
  requireValid(Number.isInteger(value) && value >= 0 && value < limit, field);
  return value;
}

function compileTrees(model, width) {
  const intercept = decimal(model.intercept, "XGB intercept");
  const trees = array(model.trees, null, "XGB trees").map((tree) => {
    array(tree, null, "XGB tree");
    requireValid(tree.length > 0, "XGB empty tree");
    const nodes = tree.map((input) => {
      record(input, "XGB node");
      if (Object.hasOwn(input, "leaf")) {
        requireValid(Object.keys(input).length === 1, "XGB leaf shape");
        return { leaf: decimal(input.leaf, "XGB leaf") };
      }
      const left = index(input.left, tree.length, "XGB left child");
      const right = index(input.right, tree.length, "XGB right child");
      requireValid(left !== right && (input.missing === left || input.missing === right), "XGB children");
      return {
        feature: index(input.feature, width, "XGB feature index"),
        threshold: decimal(input.threshold, "XGB threshold"),
        left, right, missing: input.missing,
      };
    });
    const visited = new Uint8Array(nodes.length);
    function visit(i) {
      requireValid(visited[i] !== 1, "XGB tree cycle");
      if (visited[i] === 2) return;
      visited[i] = 1;
      const node = nodes[i];
      if (node.leaf === undefined) {
        visit(node.left);
        visit(node.right);
      }
      visited[i] = 2;
    }
    visit(0);
    requireValid(visited.every((v) => v === 2), "XGB unreachable node");
    return nodes;
  });
  requireValid(trees.length > 0, "XGB empty ensemble");

  return (features) => {
    let margin = intercept;
    for (const tree of trees) {
      let node = tree[0];
      while (node.leaf === undefined) {
        const value = features[node.feature];
        let next = node.missing;
        if (value !== null) next = value < node.threshold ? node.left : node.right;
        node = tree[next];
      }
      margin += node.leaf;
    }
    return { margin };
  };
}

function compileEbm(model, width) {
  const intercept = decimal(model.intercept, "EBM intercept");
  const terms = array(model.terms, null, "EBM terms").map((input) => {
    record(input, "EBM term");
    const features = array(input.features, null, "EBM features").map((value) => index(value, width, "EBM feature index"));
    requireValid((features.length === 1 || features.length === 2) && new Set(features).size === features.length, "EBM term arity");
    const cuts = array(input.cuts, features.length, "EBM cuts")
      .map((axis) => decimals(axis, null, "EBM axis cuts"));
    requireValid(cuts.every((axis) => ascending(axis, false)), "EBM monotone cuts");
    // Each axis has a missing bin, all regular numeric bins and an
    // unused unknown bin. Finite underflow and overflow use edge bins.
    const shape = cuts.map((axis) => axis.length + 3);
    requireValid(array(input.shape, shape.length, "EBM shape").every((size, i) => size === shape[i]), "EBM table shape");
    const scoreCount = shape.reduce((count, size) => count * size, 1);
    return { features, cuts, shape, scores: decimals(input.scores, scoreCount, "EBM scores") };
  });
  return (features) => {
    const contributions = terms.map((term) => {
      let cell = 0;
      for (let i = 0; i < term.features.length; i++) {
        const value = features[term.features[i]];
        const bin = value === null ? 0 : 1 + upperBound(term.cuts[i], value);
        cell = cell * term.shape[i] + bin;
      }
      return term.scores[cell];
    });
    return { margin: contributions.reduce((sum, part) => sum + part, intercept), terms: contributions };
  };
}

function matrix(input, rows, columns, field) {
  return array(input, rows, field).map((row) => decimals(row, columns, field + " row"));
}

function compileTabm(model, width, accelerateDense) {
  const { mean, invSd } = standardisation(model, width, "TabM");
  const heads = 16;
  const scales = matrix(model.scales, heads, width, "TabM scales");
  const layers = array(model.layers, null, "TabM layers");
  requireValid(layers.length === 2 || layers.length === 3, "TabM hidden depth");
  const compiled = [];
  let inputWidth = width;
  for (const row of layers) {
    record(row, "TabM layer");
    const biases = decimals(row.bias, null, "TabM layer bias");
    requireValid(biases.length > 0 && biases.length <= 4_096, "TabM hidden width");
    const weights = matrix(row.weights, biases.length, inputWidth, "TabM layer weights");
    compiled.push({ dense: compileDense(weights, accelerateDense), biases });
    inputWidth = biases.length;
  }
  const output = record(model.output, "TabM output");
  const weights = matrix(output.weights, heads, inputWidth, "TabM output weights");
  const biases = decimals(output.bias, heads, "TabM output bias");

  return (features) => {
    const normalised = features.map((value, i) => clipSymmetric(
      roundDiv((value - mean[i]) * invSd[i] * TABM_SCALE, FEATURE_SCALE ** 2n),
      8n * TABM_SCALE,
    ));
    let sum = 0n;
    for (let head = 0; head < heads; head++) {
      let current = normalised.map((activation, i) => roundDiv(activation * scales[head][i], TABM_SCALE));
      for (const { dense, biases: activationBiases } of compiled) {
        current = Array.from(dense(current), (dotProduct, i) => {
          const activation = roundDiv(dotProduct, TABM_SCALE) + activationBiases[i];
          return activation > 0n ? activation : 0n;
        });
      }
      sum += roundDiv(dot(weights[head], current), TABM_SCALE) + biases[head];
    }
    return { margin: roundDiv(sum, BigInt(heads)) };
  };
}

const compilers = { nb: compileNb, xgboost: compileTrees, ebm: compileEbm, tabm: compileTabm };

export function compileArtifact(artifact, { accelerateDense = true } = {}) {
  record(artifact, "artifact");
  requireValid(artifact.schema === SCHEMA, "artifact schema");
  const { task, family } = artifact;
  requireValid(task === "C" || task === "P", "task");
  requireValid(typeof family === "string" && Object.hasOwn(compilers, family), "family");
  const features = array(artifact.features, null, "feature order");
  const width = features.length;
  requireValid(width > 0 && width <= 4_096 && new Set(features).size === width
    && features.every((value) => typeof value === "string" && value.length > 0), "feature order");
  const model = record(artifact.model, "model");
  const raw = compilers[family](model, width, accelerateDense);
  const calibrate = compileCalibration(artifact.calibration);
  const [legitimateThreshold, fraudThreshold] = probabilities(artifact.conformal, 2, "conformal");
  const oodScore = compileOod(artifact.ood, width);
  const allowsMissing = family === "xgboost" || family === "ebm";

  return (row) => {
    const observed = array(row, width, "feature values")
      .map((value) => allowsMissing && value === null ? null : inputUnits(value, task));
    const { margin, terms } = raw(observed);
    const probability = calibrate(margin);
    const conformal = [];
    if (probability <= legitimateThreshold) conformal.push(0);
    if (PROBABILITY_SCALE - probability <= fraudThreshold) conformal.push(1);
    const { distance, ood } = oodScore(observed);
    const result = { margin: String(margin), probability: String(probability), distance: String(distance), ood, conformal };
    if (terms !== undefined) result.terms = terms.map(String);
    return result;
  };
}

export function loadArtifact(path, options) {
  return compileArtifact(JSON.parse(readFileSync(path, "utf8")), options);
}
