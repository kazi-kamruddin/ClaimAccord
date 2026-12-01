import { readFile } from "node:fs/promises";
import path from "node:path";
import { pinnedDecision } from "../decision-store.mjs";
import { persistJsonFile } from "../state-file.mjs";
import { canonical, digest } from "../v2/canonical.mjs";
import { workerDiagnosticsHash } from "../v2/diagnostics.mjs";
import { identifier, sha256Hex } from "../v2/fact-vector.mjs";
import { assessV3Evidence, decideV3 } from "./evidence.mjs";
import { e4Policy, e4ThresholdUnits, evaluatorE4Hash, evaluatorE4Version, inferE4 } from "./release.mjs";

const retrievalPaths = { oracle1: "DIRECT", oracle2: "MIRROR", oracle3: "ORACLE_PEER_AND_SIGNED_FEEDS" };
const fail = code => { throw Object.assign(new Error(code), { code }); };

function checkPredicateVersion(request) {
  if (request.predicateVersion !== undefined && request.predicateVersion !== 1) fail("V3_PREDICATE_VERSION_UNSUPPORTED");
}

function sourceProfile(oracle, environment) {
  const token = environment["ORACLE_ADAPTER_TOKEN_" + oracle.toUpperCase()];
  if (!token || token.length < 24) fail("ADAPTER_PROFILE_UNAVAILABLE");
  let addresses;
  try { addresses = JSON.parse(environment.ORACLE_V2_SOURCE_URLS ?? "{}"); }
  catch { fail("ADAPTER_PROFILE_UNAVAILABLE"); }
  return {
    token,
    endpoint(issuer) {
      const address = issuer === "S-D" ? "http://127.0.0.1:3414" : addresses[oracle]?.[issuer];
      if (typeof address !== "string") fail("ADAPTER_PROFILE_UNAVAILABLE");
      const url = new URL(address);
      if (url.username || url.password || url.search || url.hash ||
          (url.protocol !== "https:" && !(url.protocol === "http:" && ["127.0.0.1", "localhost"].includes(url.hostname)))) {
        fail("ADAPTER_PROFILE_UNAVAILABLE");
      }
      return url.toString();
    },
  };
}

export async function assessE4Request({ request, claim, evaluate, config, oracleId, log, infer = inferE4 }) {
  checkPredicateVersion(request);
  if (request.modelVersion !== evaluatorE4Version || request.modelHash !== evaluatorE4Hash ||
      request.policyVersion !== e4Policy || request.thresholdUnits !== e4ThresholdUnits ||
      ![1, 2].includes(request.evidenceRound) || !Number.isInteger(request.patientTokenKeyVersion) ||
      request.patientTokenKeyVersion < 1) fail("E4_RELEASE_MISMATCH");
  const [sources, binding] = await Promise.all([
    evaluate("ReadMedicalOracleE3SourcesForRequest", request.id),
    evaluate("ReadMedicalV3ClaimBinding", request.claimId, request.claimVersion),
  ]);
  const current = sources?.current;
  if (binding.claimId !== claim.id || binding.claimVersion !== claim.version || binding.requestId !== request.id ||
      current?.digestVersion !== 2 || current.associationStatus !== "VERIFIED" || !sha256Hex.test(current.patientReferenceHash ?? "") ||
      current.hospitalId !== binding.hospitalId || current.serviceDate !== binding.serviceDate ||
      current.invoiceId !== binding.invoiceId || !(binding.amountMinor <= current.amountMinor)) fail("E4_CURRENT_SOURCE_MISMATCH");
  const { facts, tariffBand, receiptCheck, bundles, tariff, checkpoints } = await assessV3Evidence({
    request, binding, sources, evaluate, config, log,
  });
  // If a valid tariff or feature observation is unavailable, fail closed.
  let riskScoreUnits = 1_000_000_000, conformalSet = 0, oodFlag = 1;
  if (tariff) {
    try {
      const scored = infer({ request, claim, sources, tariff, licenceActive: facts.licenceActiveOnServiceDate.status === "PASS" });
      riskScoreUnits = Number(scored.probability);
      conformalSet = scored.conformal.reduce((code, label) => code | (1 << label), 0);
      oodFlag = Number(scored.ood);
    } catch (error) {
      if (error.code === "E4_RELEASE_MISMATCH") throw error;
      log("E4_FEATURE_UNAVAILABLE");
    }
  }
  const vector = { schema: "fact-vector-v3", claimId: claim.id, claimVersion: claim.version, manifestHash: request.manifestHash,
    policyVersion: e4Policy, facts, tariffBand, receiptCheck, evidenceRound: request.evidenceRound,
    riskScoreUnits, thresholdUnits: request.thresholdUnits, conformalSet, oodFlag, bundles };
  const diagnostics = {
    evaluatorHash: evaluatorE4Hash,
    contextHash: digest("oracle-v3:evaluator-context", [request.id, request.manifestHash, request.patientTokenKeyVersion,
      current.invoiceHash, sources.priors.map(row => row.invoiceHash).sort()]),
    outOfDistribution: Boolean(oodFlag),
    retrievalPath: retrievalPaths[oracleId],
    retrievalReceipts: checkpoints,
  };
  return { encoded: canonical(vector), vectorHash: digest("oracle-v3:vector", vector),
    decision: decideV3(vector), diagnostics, diagnosticsHash: workerDiagnosticsHash(diagnostics) };
}

export function e4Commitment({ channel, request, oracle, vectorHash, decision, salt }) {
  return digest("oracle-v3:commit", [channel, request.id, request.claimVersion, oracle, vectorHash, decision, salt]);
}

export async function processE4Request({ request, claim, config, runtime, evaluate, evaluateOrNull, submit, retry,
  waitForRevealPhase, saltFor, log, environment = process.env, adapter = sourceProfile }) {
  const oracle = config.oracleId;
  if (!identifier.test(request.id) || !Object.hasOwn(retrievalPaths, oracle)) fail("INVALID_REQUEST_IDENTITY");
  checkPredicateVersion(request);
  const id = request.id + ":" + oracle;
  const existingCommitment = await evaluateOrNull("ReadOracleCommitment", id);
  const pinned = await pinnedDecision({
    directory: path.join(config.stateRoot, oracle, "decisions-e4"),
    identity: [config.fabric.channelName, config.fabric.chaincodeName, runtime.identityFingerprint, oracle, request.id,
      request.claimId, request.claimVersion, request.manifestHash, request.rosterVersion, request.modelReleaseId,
      evaluatorE4Hash, request.patientTokenKeyVersion, request.evidenceRound,
      ...(request.predicateVersion === 1 ? [request.predicateVersion] : [])],
    key: runtime.privateKey,
    existingCommitment,
    async create() {
      const outcome = await assessE4Request({ request, claim, evaluate, config: adapter(oracle, environment), oracleId: oracle, log });
      const salt = saltFor();
      return { ...outcome, salt, commitmentHash: e4Commitment({ channel: config.fabric.channelName, request, oracle,
        vectorHash: outcome.vectorHash, decision: outcome.decision, salt }) };
    },
  });
  if (!existingCommitment) await retry(async () => {
    const committed = await evaluateOrNull("ReadOracleCommitment", id);
    if (committed) {
      if (committed.commitmentHash !== pinned.commitmentHash) fail("COMMITMENT_CHANGED");
      return;
    }
    const current = await evaluate("ReadOracleRequest", request.id);
    if (current.status === "PENDING" && Date.now() <= Date.parse(current.commitDeadline)) {
      await submit("SubmitOracleCommitmentV2", request.id, pinned.commitmentHash);
    }
  });
  const committed = await evaluateOrNull("ReadOracleCommitment", id);
  if (committed?.commitmentHash !== pinned.commitmentHash) return;
  if (workerDiagnosticsHash(pinned.diagnostics) !== pinned.diagnosticsHash) fail("DIAGNOSTICS_CHANGED");
  const receipt = { schema: "oracle-v2-explanation-receipt-v1", requestId: request.id, oracleId: oracle,
    workerDiagnosticsHash: pinned.diagnosticsHash, ...pinned.diagnostics };
  const receiptPath = path.join(config.stateRoot, "receipts", request.id, oracle + ".json");
  try { await persistJsonFile(receiptPath, receipt, { exclusive: true }); }
  catch (error) {
    if (error.code !== "EEXIST") throw error;
    const previous = JSON.parse(await readFile(receiptPath, "utf8"));
    if (previous.requestId !== request.id || previous.oracleId !== oracle ||
        workerDiagnosticsHash(previous) !== pinned.diagnosticsHash) fail("DIAGNOSTICS_CHANGED");
  }
  const latest = await waitForRevealPhase(request.id);
  if (latest.status !== "PENDING" || Date.now() > Date.parse(latest.revealDeadline)) return;
  await retry(async () => {
    if (await evaluateOrNull("ReadOracleResult", id)) return;
    const current = await evaluate("ReadOracleRequest", request.id);
    if (current.status === "PENDING" && Date.now() <= Date.parse(current.revealDeadline)) {
      await submit("RevealOracleResultV2", request.id, pinned.encoded, pinned.decision, pinned.salt, pinned.diagnosticsHash);
    }
  });
}
