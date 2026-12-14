import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { compileArtifact, hash } from "../ml-v2/evaluator.mjs";
import { evaluateV2 } from "../v2/evaluator-v2.mjs";
import { sha256Hex } from "../v2/fact-vector.mjs";

export const evaluatorE4Version = "fabric-ebm-synthetic-e4";
export const evaluatorE4Hash = "51695fae7d7f026a3c096f35217c1037a041d368b126fd8181b060bc13f68e83";
export const e4ThresholdUnits = 170731707;
export const e4Policy = "verify-before-pay-v3";

const artifactHash = "a4fe03bf8a32af3a65f8cc1bbebff5dba69b359d15467b39f624c422f08bea85";
const directory = new URL("../../models/ml-v2/a4fe03bf8a32/", import.meta.url);
const require = createRequire(import.meta.url);
const { pipeline } = require("../../frozen/bundle.json");
const { temporalFeatures, oodDistance } = require("../../frozen/xgboost.cjs");
const sha256 = value => createHash("sha256").update(value).digest("hex");

function loadScore() {
  const manifest = JSON.parse(readFileSync(new URL("manifest.json", directory), "utf8"));
  const bytes = readFileSync(new URL("artifact.json", directory));
  const sources = Object.fromEntries(["dense-i64.mjs", "evaluator.mjs", "integer-math.mjs"].map(name => [
    "services/oracle-worker/src/ml-v2/" + name, sha256(readFileSync(new URL("../ml-v2/" + name, import.meta.url))),
  ]));
  const artifact = JSON.parse(bytes);
  if (sha256(bytes) !== artifactHash || manifest.artifactSha256 !== artifactHash ||
      manifest.evaluatorIdentityHash !== evaluatorE4Hash ||
      hash({ contract: manifest.contract, sources }) !== evaluatorE4Hash ||
      hash(manifest.evaluatorSources) !== hash(sources) ||
      hash(artifact.features) !== hash(pipeline.features) || artifact.features.length !== 40) {
    throw Object.assign(new Error("E4_RELEASE_MISMATCH"), { code: "E4_RELEASE_MISMATCH" });
  }
  return compileArtifact(artifact);
}

let score;
export function scoreE4(features) {
  score ??= loadScore();
  return score(features);
}

export function inferE4({ request, claim, sources, tariff, licenceActive }) {
  const token = sources.current.patientReferenceHash;
  const adapt = row => {
    if (!sha256Hex.test(row.patientReferenceHash ?? "")) throw new Error("E4_CONTEXT_INCOMPLETE");
    return { ...row, patientReferenceHash: sha256(row.patientReferenceHash) };
  };
  const current = { ...adapt(sources.current), expectedMinMinor: tariff.bandMinMinor,
    expectedMaxMinor: tariff.bandMaxMinor, invoiceStatus: "VALID", recordStatus: "VALID",
    licenseStatus: licenceActive ? "ACTIVE" : "SUSPENDED" };
  const { prepared } = evaluateV2({
    records: [current, ...sources.priors.map(adapt)],
    claim: { ...claim, claimantId: token, claimantMsp: "InsurerMSP", hospitalMsp: current.hospitalMsp,
      hospitalInvoiceId: current.invoiceId, invoiceHash: current.invoiceHash, treatmentType: current.treatmentType },
    snapshotTimestamp: request.requestedAt,
  });
  const observation = prepared.observation;
  const features = { ...observation.features, ...temporalFeatures(observation.providerLags, pipeline.hawkes) };
  features.ood_distance = oodDistance(features, observation.group, observation.diagnosis, pipeline.ood).distance;
  const input = pipeline.features.map(name => {
    const value = Math.fround(features[name]);
    if (!Number.isFinite(value)) throw new Error("E4_FEATURE_UNAVAILABLE");
    return value;
  });
  return scoreE4(input);
}
