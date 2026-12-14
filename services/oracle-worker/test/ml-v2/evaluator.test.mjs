import assert from "node:assert/strict";
import { test } from "node:test";
import { canonical, compileArtifact } from "../../src/ml-v2/evaluator.mjs";
import { inputUnits, roundDiv } from "../../src/ml-v2/integer-math.mjs";

const M = 1_000_000n;
const Q = 1_048_576n;
const one = String(Q);
const zero = "0";

function artifact(family, model, width = 1, task = "P") {
  return {
    schema: "fabric-ml-v2-int-v1",
    task,
    family,
    features: Array.from({ length: width }, (_, i) => "feature" + i),
    model,
    calibration: { x: ["-10", "10"], y: ["0", "1000000000"] },
    conformal: ["500000000", "500000000"],
    ood: {
      mean: Array(width).fill(zero),
      invSd: Array(width).fill("1000000"),
      precision: Array.from({ length: width }, (_, i) =>
        Array.from({ length: width }, (_, j) => i === j ? "1000000000" : zero)),
      threshold: "1000000000000000000000",
    },
  };
}

test("signed integer rounding uses nearest with exact half ties away from zero", () => {
  assert.equal(roundDiv(3n, 2n), 2n);
  assert.equal(roundDiv(-3n, 2n), -2n);
  assert.equal(roundDiv(4n, 3n), 1n);
  assert.equal(roundDiv(-5n, 3n), -2n);
  assert.equal(roundDiv(-1n, 2n), -1n);
  assert.equal(roundDiv(1n, 3n), 0n);
  assert.throws(() => roundDiv(1n, 0n));
});

test("binary64 ingress distinguishes the representable value immediately below a half tie", () => {
  const below = 0.0078125 - 2 ** -60;
  assert.equal(inputUnits(0.0078125, "P"), 7813n);
  assert.equal(inputUnits(-0.0078125, "P"), -7813n);
  assert.equal(inputUnits(below, "P"), 7812n);
  assert.equal(inputUnits(below, "C"), 7813n);
  assert.equal(inputUnits(Number.MIN_VALUE, "P"), 0n);
  assert.throws(() => inputUnits(Number.MAX_VALUE, "C"));
});

test("Bernoulli threshold is strict and calibrated probability is monotone and inclusive", () => {
  const score = compileArtifact(artifact("nb", { threshold: [M.toString()], intercept: zero, increment: ["4"] }));
  assert.deepEqual(score([1]), {
    margin: "0", probability: "500000000", conformal: [0, 1], ood: false, distance: "1000000000000000000000",
  });
  const above = score([1.000001]);
  assert.deepEqual(above, {
    margin: "4", probability: "700000000", conformal: [1], ood: true, distance: "1000002000001000000000",
  });
  assert.throws(() => score([null]), /feature/);
});

test("isotonic interpolation rounds once and clamps at its boundary knots", () => {
  const input = artifact("nb", { threshold: [zero], intercept: "-1", increment: ["2"] });
  input.calibration = { x: ["-1", "1", "3"], y: ["0", "1", "2"] };
  input.model.intercept = "0";
  const score = compileArtifact(input);
  assert.equal(score([0]).probability, "1");
  assert.equal(score([1]).probability, "2");

  input.model.intercept = "-100";
  assert.equal(compileArtifact(input)([0]).probability, "0");
  input.model.intercept = "100";
  assert.equal(compileArtifact(input)([0]).probability, "2");
});

test("XGBoost branches strictly below a split and follows the explicit missing target", () => {
  const model = { intercept: "2", trees: [[
    { feature: 0, threshold: String(M), left: 1, right: 2, missing: 1 },
    { leaf: "8" }, { leaf: "-12" },
  ]] };
  const score = compileArtifact(artifact("xgboost", model));
  assert.equal(score([0.9]).margin, "10");
  assert.equal(score([0.9]).probability, "1000000000");
  assert.equal(score([1]).margin, "-10");
  assert.equal(score([1]).probability, "0");
  assert.equal(score([1]).ood, false);
  assert.equal(score([null]).margin, "10");
  assert.equal(score([null]).distance, "0");
});

test("EBM includes missing, underflow and overflow bins and exact interaction terms", () => {
  const model = { intercept: "1", terms: [
    { features: [0], cuts: [["0", "1000000"]], shape: [5], scores: ["11", "4", "5", "6", "-100"] },
    { features: [0, 1], cuts: [["0"], ["1000000"]], shape: [4, 4],
      scores: Array.from({ length: 16 }, (_, i) => String(i)) },
  ] };
  const score = compileArtifact(artifact("ebm", model, 2));
  assert.deepEqual(score([null, null]).terms, ["11", "0"]);
  assert.deepEqual(score([-8, 0]).terms, ["4", "5"]);
  assert.deepEqual(score([0, 0]).terms, ["5", "9"]);
  assert.deepEqual(score([1, 1]).terms, ["6", "10"]);
  const result = score([200, 1]);
  assert.deepEqual(result.terms, ["6", "10"]);
  assert.equal(result.margin, "17");
  assert.equal(result.distance, "65000000000000000000000"); // OOD clips first axis to 8.
  assert.ok(canonical(result).startsWith('{"conformal":'));
});

function tinyTabm() {
  return {
    mean: [zero, zero], invSd: [String(M), String(M)],
    scales: Array.from({ length: 16 }, () => [one, one]),
    layers: Array.from({ length: 2 }, () => ({
      weights: [[one, zero], [zero, one]], bias: [zero, zero],
    })),
    output: {
      weights: Array.from({ length: 16 }, () => [one, one]),
      bias: ["-8", ...Array(15).fill(zero)],
    },
  };
}

test("TabM preserves ReLU, scaling and half-away-from-zero head-average ties", () => {
  const input = artifact("tabm", tinyTabm(), 2);
  const fast = compileArtifact(input);
  const exact = compileArtifact(input, { accelerateDense: false });
  for (const values of [[2, -1], [-2, 5], [-2, -1], [9, 9], [1.333, 1.666]]) {
    assert.deepEqual(fast(values), exact(values));
  }
  assert.equal(fast([2, -1]).margin, String(2n * Q));
  assert.equal(fast([-2, -1]).margin, "-1");
  assert.equal(fast([9, 9]).margin, String(16n * Q));
  assert.throws(() => fast([null, 0]), /feature/);
});

test("TabM uses arbitrary precision when an int64 accumulation bound fails", () => {
  const model = tinyTabm();
  model.layers[0].weights[0][0] = String(1n << 70n);
  const input = artifact("tabm", model, 2);
  const accelerated = compileArtifact(input);
  const alwaysBigInt = compileArtifact(input, { accelerateDense: false });
  assert.deepEqual(accelerated([2, 0]), alwaysBigInt([2, 0]));
});

test("Mahalanobis includes both off-diagonal terms and clips negative distance", () => {
  const input = artifact("nb", { threshold: [zero, zero], intercept: zero, increment: [zero, zero] }, 2);
  input.ood.precision = [["1", "2"], ["2", "1"]];
  input.ood.threshold = "6000000000000";
  const score = compileArtifact(input);
  assert.equal(score([1, 1]).distance, "6000000000000");
  assert.equal(score([1, 1]).ood, false);
  assert.equal(score([1, -1]).distance, "0");
});

test("bad dimensions, coefficients, tree links, monotonicity and feature values are rejected", () => {
  const valid = artifact("nb", { threshold: [zero], intercept: zero, increment: ["1"] });
  assert.throws(() => compileArtifact({ ...valid, task: "wrong" }), /task/);
  assert.throws(() => compileArtifact({ ...valid, schema: "wrong" }), /schema/);
  assert.throws(() => compileArtifact({ ...valid, model: { ...valid.model, increment: [] } }), /increment/);
  assert.throws(() => compileArtifact({ ...valid, model: { ...valid.model, intercept: "1e4" } }), /integer/);
  assert.throws(() => compileArtifact({ ...valid, model: { ...valid.model, intercept: "1\n" } }), /integer/);
  assert.throws(() => compileArtifact({ ...valid, calibration: { x: ["0", "1"], y: ["1", "0"] } }), /monotone/);
  assert.throws(() => compileArtifact({ ...valid, conformal: ["0", "1000000001"] }), /conformal/);
  assert.throws(() => compileArtifact(artifact("xgboost", { intercept: zero, trees: [[
    { feature: 0, threshold: zero, left: 0, right: 1, missing: 0 }, { leaf: "1" },
  ]] })), /cycle/);
  assert.throws(() => compileArtifact(artifact("ebm", { intercept: zero,
    terms: [{ features: [0], cuts: [[zero]], shape: [3], scores: [zero, zero, zero] }],
  })), /shape/);
  assert.throws(() => compileArtifact(artifact("tabm", { ...tinyTabm(), scales: [[one, one]] }, 2)), /scales/);
  const score = compileArtifact(valid);
  assert.throws(() => score([Number.NaN]), /feature/);
  assert.throws(() => score([Number.POSITIVE_INFINITY]), /feature/);
  assert.throws(() => score(["1"]), /feature/);
  assert.throws(() => score([]), /feature/);
});
