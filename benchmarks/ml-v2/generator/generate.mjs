import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, readSync, renameSync,
  rmdirSync, unlinkSync, writeFileSync, writeSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { evaluateV2 } from "../../../services/oracle-worker/src/v2/evaluator-v2.mjs";
import { evaluatorHash } from "../../../services/oracle-worker/src/xgboost.mjs";
import { buildSplit, SPLITS, sourceRecords } from "./cohort.mjs";
import { compareRealism } from "./realism.mjs";

const require = createRequire(import.meta.url);
const bundle = require("../../../services/oracle-worker/frozen/bundle.json");
const { temporalFeatures, oodDistance } = require("../../../services/oracle-worker/frozen/xgboost.cjs");
const root = fileURLToPath(new URL("../../../", import.meta.url));
const defaultOutput = join(root, "data", "research", "ml-v2");
const json = value => JSON.stringify(value, null, 2) + "\n";
const sha = value => createHash("sha256").update(value).digest("hex");
const relativeHash = path => digest(join(root, path));

function digest(path) {
  const fd = openSync(path, "r");
  const buffer = Buffer.alloc(65_536);
  const hash = createHash("sha256");
  try {
    let length;
    while ((length = readSync(fd, buffer)) > 0) hash.update(buffer.subarray(0, length));
    return hash.digest("hex");
  } finally {
    closeSync(fd);
  }
}

export function orderedFeatures(prepared) {
  const obs = prepared.observation;
  // The serving scorer adds these four values after prepareObservation.
  const values = { ...obs.features, ...temporalFeatures(obs.providerLags, bundle.pipeline.hawkes) };
  values.ood_distance = oodDistance(values, obs.group, obs.diagnosis, bundle.pipeline.ood).distance;
  return bundle.pipeline.features.map(name => {
    const value = Math.fround(values[name]);
    if (!Number.isFinite(value)) throw new Error("Serving feature missing: " + name);
    return value;
  });
}

function splitFile(path, split, seed, casesPerHospital, benign) {
  const { targets, history, records } = buildSplit(split, seed, casesPerHospital);
  const counts = { targets: targets.length, hospitals: SPLITS[split], sourceObservations: records.length,
    positives: 0, families: {} };
  const fd = openSync(path, "wx");
  const buffer = [];
  try {
    for (const target of targets) {
      const { claim, record, family, strength, patientToken, id, label, stay } = target;
      const priors = history(target);
      const { prepared } = evaluateV2({ records: [record, ...priors], claim, snapshotTimestamp: claim.createdAt });
      const sources = sourceRecords(target);
      const evidenceAvailability = Object.fromEntries(Object.entries(sources).map(([issuer, items]) => [issuer, items.length > 0]));
      const amountMinor = record.amountMinor;
      const lossMinor = family === "phantom" ? Math.round(amountMinor * strength / 5) : amountMinor * label;
      const row = { id, hospitalId: record.hospitalId, patientToken, invoiceId: record.invoiceId, invoiceDate: record.invoiceDate,
        service: record.treatmentType, amountMinor, lossMinor, label, family, strength,
        evidenceAvailability, sources, features: orderedFeatures(prepared) };
      buffer.push(JSON.stringify(row) + "\n");
      if (buffer.length === 128) writeSync(fd, buffer.splice(0).join(""));
      counts.positives += label;
      const group = counts.families[family] ??= {};
      group[strength] = (group[strength] ?? 0) + 1;
      if (!label) {
        const priorVisits = priors.reduce((n, prior) => n + Number(prior.patientReferenceHash === record.patientReferenceHash), 0);
        for (const [table, value] of [[benign.amountMinor, amountMinor], [benign.stayDays, stay], [benign.priorVisits90Days, priorVisits]]) {
          table[value] = (table[value] ?? 0) + 1;
        }
      }
    }
    writeSync(fd, buffer.join(""));
  } finally {
    closeSync(fd);
  }
  return { ...counts, prevalence: counts.positives / counts.targets };
}

export function generate({ seed = 20261130, casesPerHospital = 834, outputRoot = defaultOutput } = {}) {
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) throw new RangeError("Seed must be an unsigned 32-bit integer");
  if (!Number.isInteger(casesPerHospital) || casesPerHospital < 20 || casesPerHospital > 834) throw new RangeError("Claims per hospital must be 20–834");
  const sourceFiles = Object.fromEntries(["cohort.mjs", "generate.mjs", "realism.mjs"].map(name =>
    [name, digest(fileURLToPath(new URL(name, import.meta.url)))]));
  const generatorSourceHash = sha(json(sourceFiles));
  const paths = ["src/v2/evaluator-v2.mjs", "src/xgboost.mjs", "frozen/bundle.json", "frozen/xgboost.cjs", "frozen/context.cjs"];
  const identity = { seed, casesPerHospital, generatorSourceHash, featureExtractor: {
    adapterHash: evaluatorHash, features: bundle.pipeline.features,
    sourceFiles: Object.fromEntries(paths.map(path => [path, relativeHash("services/oracle-worker/" + path)])),
  } };
  const factsFile = join(defaultOutput, "dataset-facts.json");
  const facts = readFileSync(factsFile);
  const manifest = { schema: "blockinsure-task-c-v2", ...identity, generatorSourceFiles: sourceFiles, datasetFactsSha256: sha(facts),
    splits: {}, files: {} };
  const shortHash = sha(json({ identity, datasetFactsSha256: manifest.datasetFactsSha256 })).slice(0, 12);
  mkdirSync(outputRoot, { recursive: true });
  const dir = join(outputRoot, "task-c-" + shortHash);
  const stage = mkdtempSync(join(outputRoot, ".task-c-"));
  const benign = { amountMinor: {}, stayDays: {}, priorVisits90Days: {} };
  const files = Object.keys(SPLITS).map(split => split + ".jsonl");
  try {
    for (const [index, split] of Object.keys(SPLITS).entries()) {
      const name = files[index];
      const path = join(stage, name);
      manifest.splits[split] = splitFile(path, split, seed, casesPerHospital, benign);
      manifest.files[name] = digest(path);
    }
    manifest.realism = compareRealism(benign, JSON.parse(facts).realismReference);
    const text = json(manifest);
    writeFileSync(join(stage, "manifest.json"), text, { flag: "wx" });
    if (!existsSync(dir)) renameSync(stage, dir);
    else {
      for (const [name, expected] of Object.entries({ ...manifest.files, "manifest.json": sha(text) })) {
        if (digest(join(dir, name)) !== expected) throw new Error("Existing output mismatches regeneration: " + name);
      }
    }
    return { dir, manifest, hash: sha(text) };
  } finally {
    if (existsSync(stage)) {
      for (const name of [...files, "manifest.json"]) {
        const path = join(stage, name);
        if (existsSync(path)) unlinkSync(path);
      }
      rmdirSync(stage);
    }
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({ options: { seed: { type: "string", default: "20261130" },
    "cases-per-hospital": { type: "string", default: "834" } } });
  const start = performance.now();
  const { dir, hash, manifest } = generate({ seed: Number(values.seed), casesPerHospital: Number(values["cases-per-hospital"]) });
  console.log(json({ dir, manifestSha256: hash, rows: Object.values(manifest.splits).reduce((sum, split) => sum + split.targets, 0),
    seconds: (performance.now() - start) / 1000, peakRssMiB: process.resourceUsage().maxRSS / 1024, realism: manifest.realism }));
}
