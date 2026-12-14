"""Package the verified Task C winner as an isolated offline release candidate."""
import json
import shutil
import subprocess
from pathlib import Path
from time import perf_counter

from commit_phase2 import verify_commit
from dataset_facts import peak_rss_mib
from evaluate.render import LABELS, number, pct
from parity_phase2 import verify_parity
from study import (
    DATASETS, DEPLOYABLE, ROOT, RUN, RUN_ID, WORKER, artifact_path, canonical, digest, json_read, log, manifest, store_json,
)


def release_vectors(family):
    values = []
    for split in ("test", "sealed"):
        with (RUN / "features" / f"C-{split}.jsonl").open(encoding="utf-8") as rows:
            with (RUN / "parity" / "python" / f"C-{split}.jsonl").open(encoding="utf-8") as scores:
                for index in range(10):
                    values.append({"split": split, "rowIndex": index, "features": json.loads(next(rows)),
                                   "expected": json.loads(next(scores))[family]})
    return values


def js_identity(contract, sources):
    code = """
import { readFileSync } from 'node:fs';
import { hash } from './src/xgboost.mjs';
process.stdout.write(hash(JSON.parse(readFileSync(0, 'utf8'))));
"""
    return subprocess.run(["node", "--input-type=module", "-e", code], cwd=WORKER,
                          input=canonical({"contract": contract, "sources": sources}),
                          text=True, capture_output=True, check=True).stdout.strip()


def model_card(family, artifact_identity, candidate, result, timing):
    task = result["taskC"]
    pooled = task["cohorts"]["pooled"]["models"][family]
    score = pooled["discrimination"]
    capacity = task["winnerCosts"][family]
    node = timing["latency"][family]
    return f"""# {LABELS[family]} Task C release candidate

## Use and model identity

This offline candidate is for claim-risk advice in the Fabric synthetic medical demo.
Task C contains constructed BDT episodes and injected scenarios. The candidate was
trained only on the synthetic train split. The calibrated score is a demo risk
score. It is unsuitable as a real-world fraud probability, as clinical evidence
or as a sole authorisation for payment or denial.

- Artifact SHA-256: \`{artifact_identity}\`
- Evaluator identity: \`{candidate["evaluatorIdentityHash"]}\`
- Locked run: \`{RUN_ID}\`
- Input: 40 frozen serving features in the manifest order
- Output probability scale: 1,000,000,000 integer units per unit score

## Offline evidence

On pooled Task C test and sealed, cost at 20% review capacity was
{number(capacity["cost"])} per eligible claim. AUROC was {number(score["auroc"])},
AP was {number(score["ap"])} and review caught {pct(capacity["caughtLossFraction"])}
of injected loss. See the capacity, prevalence grid, scenario and uncertainty
tables in the [Phase 2 results](../../../../../docs/ml-v2/RESULTS.md).

Python and three fresh Node processes returned identical canonical outputs across
all Phase 2 rows, including 15,012 Task C held-out rows. In the Task C-only Node run the
candidate's held-out per-claim scoring latency was {node["p50Ms"]:.3f} ms p50 and
{node["p95Ms"]:.3f} ms p95. Process peak RSS was {timing["peakRssMiB"]:.1f} MiB
while all four study scorers were loaded. This excludes live Gateway, data
extraction and ledger time. Twenty stored feature vectors replay in the offline
release test.

## Limits

The hard phantom family can resemble routine care. The sealed cases deliberately
shift the scenario mix. Conformal coverage is empirical, and OOD is a simulated
distribution signal. This artifact requires separately governed activation and
evidence verification before use as part of any live adjudication workflow.
"""


def release_test(short_hash):
    return f"""import assert from "node:assert/strict";
import {{ createHash }} from "node:crypto";
import {{ readFileSync }} from "node:fs";
import {{ fileURLToPath }} from "node:url";
import test from "node:test";
import {{ canonical, hash, loadArtifact }} from "../../src/ml-v2/evaluator.mjs";

const candidate = new URL("../../models/ml-v2/{short_hash}/", import.meta.url);
const read = name => readFileSync(new URL(name, candidate));
const checksum = bytes => createHash("sha256").update(bytes).digest("hex");

test("offline winner release identity and 20 frozen held-out vectors", async (t) => {{
  const manifest = JSON.parse(read("manifest.json"));
  assert.equal(checksum(read("artifact.json")), manifest.artifactSha256);
  assert.equal(checksum(read("validation-vectors.json")), manifest.validationVectorsSha256);
  assert.equal(hash({{ contract: manifest.contract, sources: manifest.evaluatorSources }}), manifest.evaluatorIdentityHash);
  const score = loadArtifact(fileURLToPath(new URL("artifact.json", candidate)));
  const vectors = JSON.parse(read("validation-vectors.json"));
  assert.equal(vectors.length, 20);
  for (const vector of vectors) {{
    await t.test(vector.split + " row " + vector.rowIndex, () => {{
      assert.equal(canonical(score(vector.features)), canonical(vector.expected));
    }});
  }}
}});
"""


def main():
    began = perf_counter()
    verify_commit()
    parity = verify_parity()
    result = json_read(RUN / "results.json")
    winner = result["taskC"]["winner"]
    if winner not in DEPLOYABLE:
        raise ValueError("Unexpected deployment candidate")
    source = artifact_path("C", winner)
    identity = digest(source)
    short = identity[:12]
    releases = WORKER / "models" / "ml-v2"
    folder = releases / short
    folder.mkdir(parents=True, exist_ok=False)
    shutil.copyfile(source, folder / "artifact.json")
    store_json(folder / "validation-vectors.json", release_vectors(winner))
    feature_order = manifest("C")["featureExtractor"]["features"]
    commitment = json_read(RUN / "artifact-manifest.json")
    contract = {"schema": "fabric-ml-v2-int-v1", "task": "C", "family": winner,
                "features": feature_order, "artifactSha256": identity, "scoreScale": 1_000_000_000,
                "rawMarginScale": (1 << 20) if winner == "tabm" else 1_000_000,
                "oodSquaredDistanceScale": "1000000000000000000000"}
    scorer_names = {"evaluator.mjs", "integer-math.mjs", "dense-i64.mjs"}
    sources = {path: digest_value for path, digest_value in commitment["evaluatorSources"].items()
               if Path(path).name in scorer_names}
    if len(sources) != len(scorer_names):
        raise ValueError("Incomplete evaluator source identity")
    candidate = {
        "contract": contract, "artifactSha256": identity, "featureOrder": feature_order,
        "scoreScale": 1_000_000_000, "scoreUnit": "billionths of calibrated synthetic positive score",
        "registrationSha256": commitment["registrationSha256"], "taskCManifestSha256": DATASETS["C"][1],
        "generatorSha256": manifest("C")["generatorSourceHash"], "resultsSha256": digest(RUN / "results.json"),
        "runId": RUN_ID, "evaluatorSources": sources, "evaluatorIdentityHash": js_identity(contract, sources),
        "validationVectorsSha256": digest(folder / "validation-vectors.json"),
    }
    store_json(folder / "manifest.json", candidate)
    timing = parity["taskCHoldoutProbe"]
    (folder / "MODEL_CARD.md").write_text(model_card(winner, identity, candidate, result, timing),
                                        encoding="utf-8", newline="\n")
    test = WORKER / "test/ml-v2/winner-release.test.mjs"
    with test.open("x", encoding="utf-8", newline="\n") as sink:
        sink.write(release_test(short))
    subprocess.run(["node", "--test", str(test)], check=True)
    store_json(RUN / "winner-release.json", {"family": winner, "directory": folder.relative_to(ROOT).as_posix(),
                                           "manifestSha256": digest(folder / "manifest.json")})
    log("WP9", "DONE", f"release_phase2.py, {folder.relative_to(ROOT)}, {test.relative_to(ROOT)} | 20/20 held-out "
        f"score vectors and release identity passed. Peak {peak_rss_mib():.1f} MiB; {perf_counter()-began:.2f}s.")


if __name__ == "__main__":
    main()
