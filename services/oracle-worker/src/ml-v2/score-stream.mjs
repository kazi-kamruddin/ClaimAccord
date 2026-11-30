import { createReadStream, mkdirSync, openSync, closeSync, writeSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createInterface } from "node:readline";
import { canonical } from "../xgboost.mjs";
import { loadArtifact } from "./evaluator.mjs";

const families = ["nb", "xgboost", "ebm", "tabm"];
const splits = { C: ["train", "calibration", "conformal", "test", "sealed"], P: ["train", "calibration", "conformal", "test"] };

export async function scoreStream(run, destination, taskCHoldout = false) {
  mkdirSync(destination, { recursive: true });
  const durations = Object.fromEntries(families.map(family => [family, []]));
  const counts = {};
  const selection = taskCHoldout ? { C: ["test", "sealed"] } : splits;
  for (const [task, taskSplits] of Object.entries(selection)) {
    const scorers = families.map(family => [family, loadArtifact(join(run, "artifacts", task + "-" + family + ".json"))]);
    for (const split of taskSplits) {
      const key = task + "-" + split;
      const file = openSync(join(destination, key + ".jsonl"), "wx");
      const input = createInterface({ input: createReadStream(join(run, "features", key + ".jsonl")), crlfDelay: Infinity });
      const timed = task === "C" && ["test", "sealed"].includes(split);
      let count = 0, batch = [];
      try {
        for await (const line of input) {
          const values = JSON.parse(line);
          const result = {};
          for (const [family, score] of scorers) {
            const start = timed ? performance.now() : 0;
            result[family] = score(values);
            if (timed) durations[family].push(performance.now() - start);
          }
          batch.push(canonical(result) + "\n");
          if (++count % 128 === 0) {
            writeSync(file, batch.join(""));
            batch = [];
          }
        }
        if (batch.length) writeSync(file, batch.join(""));
      } finally {
        closeSync(file);
      }
      counts[key] = count;
      console.log(key + " scored " + count);
    }
  }
  const latency = Object.fromEntries(Object.entries(durations).map(([family, values]) => {
    values.sort((left, right) => left - right);
    const percentile = fraction => values[Math.ceil(values.length * fraction) - 1];
    return [family, { claims: values.length, p50Ms: percentile(0.50), p95Ms: percentile(0.95) }];
  }));
  const timing = { counts, latency, peakRssMiB: process.resourceUsage().maxRSS / 1024 };
  writeFileSync(join(destination, "timing.json"), canonical(timing) + "\n", { flag: "wx" });
  return timing;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const [run, destination, mode] = process.argv.slice(2);
  if (!run || !destination) throw new Error("Usage: node score-stream.mjs <run dir> <output dir>");
  if (mode !== undefined && mode !== "--task-c-holdout") throw new Error("Unknown score stream mode");
  await scoreStream(run, destination, mode === "--task-c-holdout");
}
