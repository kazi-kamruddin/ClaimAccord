import assert from "node:assert/strict";
import { createHash, createHmac } from "node:crypto";
import { readFileSync, mkdirSync, mkdtempSync, unlinkSync, rmdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { createRequire } from "node:module";
import { evaluateV2 } from "../../../services/oracle-worker/src/v2/evaluator-v2.mjs";
import { prepareObservation } from "../../../services/oracle-worker/src/xgboost.mjs";
import { GENERATOR_V2_TEST_TOKEN_KEY, token, buildSplit, SPLITS, SEALED, DAY } from "./cohort.mjs";
import { generate, orderedFeatures } from "./generate.mjs";

const require = createRequire(import.meta.url);
const bundle = require("../../../services/oracle-worker/frozen/bundle.json");
const { temporalFeatures, oodDistance } = require("../../../services/oracle-worker/frozen/xgboost.cjs");
const seed = 70;
const casesPerHospital = 100;
const root = new URL("../../../data/research/ml-v2/", import.meta.url);
mkdirSync(root, { recursive: true });
const temp = mkdtempSync(fileURLToPath(new URL("generator-test-", root)));
const first = generate({ seed, casesPerHospital, outputRoot: join(temp, "a") });
const second = generate({ seed, casesPerHospital, outputRoot: join(temp, "b") });
const rows = (split) => readFileSync(join(first.dir, split + ".jsonl"), "utf8").trim().split("\n").map(JSON.parse);
const bySplit = Object.keys(SPLITS).map(split => [split, rows(split)]);

test("same seed gives byte-identical split files and manifest", () => {
  assert.equal(first.hash, second.hash);
  for (const name of [...Object.keys(first.manifest.files), "manifest.json"]) {
    assert.deepEqual(readFileSync(join(first.dir, name)), readFileSync(join(second.dir, name)));
  }
});

test("hospitals and patient namespaces are split-disjoint", () => {
  for (const field of ["hospitalId", "patientToken"]) {
    const seen = new Set();
    for (const [, records] of bySplit) {
      const ids = new Set(records.map(row => row[field]));
      for (const id of ids) assert.ok(!seen.has(id));
      for (const id of ids) seen.add(id);
    }
  }
});

test("sealed positives stay sealed and every split contains each benign family", () => {
  for (const [split, records] of bySplit) {
    const positives = records.filter(row => row.label === 1);
    assert.ok(positives.every(row => SEALED.includes(row.family) === (split === "sealed")));
    for (const family of ["routine", "high-cost", "follow-up", "referral", "chronic"]) {
      assert.ok(records.some(row => row.family === family && row.label === 0));
    }
    if (split === "sealed") assert.deepEqual(new Set(positives.map(row => row.family)), new Set(SEALED));
    for (const family of new Set(positives.map(row => row.family))) {
      assert.deepEqual(new Set(positives.filter(row => row.family === family).map(row => row.strength)), new Set([1, 2, 3, 4, 5]));
    }
  }
});

test("target prevalence is within 1.5 percentage points of 12%", () => {
  for (const [, records] of bySplit) {
    assert.ok(Math.abs(records.filter(row => row.label === 1).length / records.length - 0.12) < 0.015);
  }
});

test("feature arrays follow the 40-feature order and omit scenario metadata", () => {
  assert.deepEqual(first.manifest.featureExtractor.features, bundle.pipeline.features);
  assert.equal(bundle.pipeline.features.length, 40);
  for (const [, records] of bySplit) for (const row of records) {
    assert.equal(row.features.length, 40);
    assert.ok(row.features.every(Number.isFinite));
  }
});

test("selected history is strictly prior and within the live window", () => {
  const cohort = buildSplit("test", seed, casesPerHospital);
  for (const entry of cohort.targets) {
    const context = cohort.history(entry);
    assert.equal(new Set(context.map(row => row.invoiceId)).size, context.length);
    assert.ok(context.every(row => {
      const lag = (Date.parse(entry.record.invoiceDate) - Date.parse(row.invoiceDate)) / DAY;
      return lag > 0 && lag <= 90;
    }));
  }
});

test("token derives from the explicit synthetic HMAC constant", () => {
  assert.match(GENERATOR_V2_TEST_TOKEN_KEY, /synthetic.*test/i);
  const expected = createHmac("sha256", GENERATOR_V2_TEST_TOKEN_KEY).update("patient-example").digest("hex");
  assert.equal(token("patient-example"), expected);
});

test("sampled rows match an independent live evaluation with the full source window", () => {
  for (const [split, generated] of bySplit) {
    const cohort = buildSplit(split, seed, casesPerHospital);
    for (const i of [0, 31, generated.length - 1]) {
      const target = cohort.targets[i];
      const fullContext = [target.record, ...cohort.records.filter(record => record.invoiceId !== target.record.invoiceId)];
      const snapshotTimestamp = target.claim.createdAt;
      const { prepared } = evaluateV2({ records: fullContext, claim: target.claim, snapshotTimestamp });
      assert.equal(prepareObservation({ records: [target.record], claim: target.claim, snapshotTimestamp }).cutoff, prepared.cutoff);
      const obs = prepared.observation;
      const features = { ...obs.features, ...temporalFeatures(obs.providerLags, bundle.pipeline.hawkes) };
      features.ood_distance = oodDistance(features, obs.group, obs.diagnosis, bundle.pipeline.ood).distance;
      assert.deepEqual(generated[i].features, bundle.pipeline.features.map(name => Math.fround(features[name])));
      assert.deepEqual(orderedFeatures(prepared), generated[i].features);
    }
  }
});

test("hard phantoms omit only independent payment and patient sharing crosses hospitals", () => {
  const training = buildSplit("train", seed, casesPerHospital);
  for (const entry of training.targets.filter(target => ["ring", "referral"].includes(target.family))) {
    assert.ok(training.history(entry).some(row => row.hospitalId !== entry.record.hospitalId
      && row.patientReferenceHash === entry.record.patientReferenceHash));
  }
  for (const [, records] of bySplit) for (const row of records) {
    assert.deepEqual(row.evidenceAvailability, { "S-A": true, "S-B": true, "S-C": true, "S-D": row.family !== "phantom" });
    assert.deepEqual(row.sources["S-C"][0].derivedFrom, [row.sources["S-A"][0].recordId]);
    const published = row.sources["S-A"][0].payload;
    assert.equal(published.billMinor, row.amountMinor);
    assert.equal(published.claimId, row.id);
    assert.equal(published.patientReferenceHash, createHash("sha256").update(row.patientToken).digest("hex"));
    assert.equal(row.sources["S-D"].length, Number(row.evidenceAvailability["S-D"]));
  }
});

test.after(() => {
  for (const { dir, manifest } of [first, second]) {
    for (const file of [...Object.keys(manifest.files), "manifest.json"]) unlinkSync(join(dir, file));
    rmdirSync(dir);
  }
  rmdirSync(join(temp, "a"));
  rmdirSync(join(temp, "b"));
  rmdirSync(temp);
});
