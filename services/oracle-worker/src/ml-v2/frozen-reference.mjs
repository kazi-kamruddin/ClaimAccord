import { closeSync, createReadStream, openSync, renameSync, writeSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createInterface } from "node:readline";
import { buildSplit } from "../../../../benchmarks/ml-v2/generator/cohort.mjs";
import { orderedFeatures } from "../../../../benchmarks/ml-v2/generator/generate.mjs";
import { canonical } from "../xgboost.mjs";
import { evaluateV2 } from "../v2/evaluator-v2.mjs";

async function score(split, run, seed, casesPerHospital) {
  const { targets, history } = buildSplit(split, seed, casesPerHospital);
  const input = createInterface({ input: createReadStream(join(run, "features", "C-" + split + ".jsonl")), crlfDelay: Infinity });
  const file = join(run, "C-" + split + "-frozen.jsonl");
  const temporary = file + ".tmp";
  const output = openSync(temporary, "w");
  let index = 0;
  try {
    for await (const line of input) {
      const { record, claim } = targets[index];
      const result = evaluateV2({ records: [record, ...history(targets[index])], claim, snapshotTimestamp: claim.createdAt });
      if (canonical(orderedFeatures(result.prepared)) !== canonical(JSON.parse(line))) {
        throw new Error("Frozen reference feature mismatch at " + split + ":" + index);
      }
      const { rawMargin, riskScoreUnits, uncertainty } = result.assessment;
      const encoded = { margin: String(BigInt(Math.round(rawMargin * 2 ** 32))), probability: String(riskScoreUnits),
        conformal: uncertainty.predictionSet.map(label => label === "CONTROL" ? 0 : 1),
        ood: uncertainty.ood.warning, distance: String(BigInt(Math.round(uncertainty.ood.distance * 1e9))) };
      writeSync(output, canonical(encoded) + "\n");
      index++;
    }
  } finally {
    closeSync(output);
  }
  if (index !== targets.length) throw new Error("Frozen reference row count mismatch");
  renameSync(temporary, file);
  console.log("Frozen reference " + split + ": " + index + " exact feature matches");
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const [run, seed, casesPerHospital, split] = process.argv.slice(2);
  if (!run || !seed || !casesPerHospital) throw new Error("Usage: node frozen-reference.mjs <run> <seed> <targets-per-hospital> <test|sealed>");
  if (!["test", "sealed"].includes(split)) throw new Error("Expected test or sealed");
  await score(split, run, Number(seed), Number(casesPerHospital));
}
