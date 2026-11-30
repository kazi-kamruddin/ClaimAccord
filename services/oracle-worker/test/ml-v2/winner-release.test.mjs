import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { canonical, hash, loadArtifact } from "../../src/ml-v2/evaluator.mjs";

const candidate = new URL("../../models/ml-v2/a4fe03bf8a32/", import.meta.url);
const read = name => readFileSync(new URL(name, candidate));
const checksum = bytes => createHash("sha256").update(bytes).digest("hex");

test("offline winner release identity and 20 frozen held-out vectors", async (t) => {
  const manifest = JSON.parse(read("manifest.json"));
  assert.equal(checksum(read("artifact.json")), manifest.artifactSha256);
  assert.equal(checksum(read("validation-vectors.json")), manifest.validationVectorsSha256);
  assert.equal(hash({ contract: manifest.contract, sources: manifest.evaluatorSources }), manifest.evaluatorIdentityHash);
  const score = loadArtifact(fileURLToPath(new URL("artifact.json", candidate)));
  const vectors = JSON.parse(read("validation-vectors.json"));
  assert.equal(vectors.length, 20);
  for (const vector of vectors) {
    await t.test(vector.split + " row " + vector.rowIndex, () => {
      assert.equal(canonical(score(vector.features)), canonical(vector.expected));
    });
  }
});
