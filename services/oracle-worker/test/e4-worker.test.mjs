import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { canonical as researchCanonical } from "../src/ml-v2/evaluator.mjs";
import { e4Policy, e4ThresholdUnits, evaluatorE4Hash, evaluatorE4Version, scoreE4 } from "../src/v3/release.mjs";

test("E4 serving scorer reproduces all 20 frozen validation results byte for byte", () => {
  const file = new URL("../models/ml-v2/a4fe03bf8a32/validation-vectors.json", import.meta.url);
  const vectors = JSON.parse(readFileSync(file, "utf8"));
  assert.equal(vectors.length, 20);
  for (const row of vectors) assert.equal(researchCanonical(scoreE4(row.features)), researchCanonical(row.expected));
});

import { e4Commitment, assessE4Request, processE4Request } from "../src/v3/worker.mjs";
import { canonical, digest } from "../src/v2/canonical.mjs";
import { source } from "./fixtures/xgboost-inputs.mjs";

const fixture = JSON.parse(readFileSync(new URL("../../../chaincode/insurance-contract/src/testdata/oracle-v3-portable.json", import.meta.url), "utf8"));

function gatewayFixture(round, { billMinor, predicateVersion } = {}) {
  const { binding, feeds, issuers, anchors, requestedAt } = fixture;
  const pins = Object.values(anchors).slice(0, round === 1 ? 3 : 4)
    .map(({ signature: _signature, coverageHash: _coverage, ...pin }) => pin);
  const manifest = { schema: "oracle-v3-source-manifest-v1", requestedAt, pins };
  const request = { id: "request-e4-test", status: "PENDING", claimId: binding.claimId, claimVersion: binding.claimVersion,
    evidenceRound: round, manifest, requestedAt, manifestHash: digest("oracle-v3:manifest", manifest),
    patientTokenKeyVersion: 1, rosterVersion: "oracle-roster-test", modelReleaseId: "ebm-e4-test",
    modelVersion: evaluatorE4Version, modelHash: evaluatorE4Hash, thresholdUnits: e4ThresholdUnits, policyVersion: e4Policy,
    ...(predicateVersion !== undefined && { predicateVersion }),
    commitDeadline: new Date(Date.now() + 60_000).toISOString(), revealDeadline: new Date(Date.now() + 120_000).toISOString() };
  const invoice = feeds["S-A"].records[0].payload;
  const current = { ...source, ...invoice, amountMinor: billMinor ?? binding.amountMinor, treatmentType: "DIAGNOSTIC",
    digestVersion: 2, associationStatus: "VERIFIED" };
  const receipt = { derivedFrom: "invoice-row", hospitalId: binding.hospitalId, serviceDate: binding.serviceDate,
    amountMinor: binding.amountMinor, invoiceNumber: "INVOICE-1" };
  const claim = { id: binding.claimId, version: binding.claimVersion, hospitalId: binding.hospitalId,
    incidentDate: binding.serviceDate, amountMinor: binding.amountMinor, createdAt: requestedAt };
  const evaluate = async (name, id) => {
    if (name === "ReadOracleRequest") return request;
    if (name === "ReadMedicalOracleE3SourcesForRequest") return { current, priors: [], receipt };
    if (name === "ReadMedicalV3ClaimBinding") return { ...binding, requestId: request.id };
    if (name === "ReadSourceIssuer") return issuers[id];
    if (name === "ReadOracleV3SourceFeed") return anchors[id];
    throw new Error("Unexpected Gateway query: " + name);
  };
  const adapter = () => ({ token: "stub", endpoint: id => "http://localhost/" + id,
    fetcher: async url => Response.json(feeds[url.pathname.split("/")[1]]) });
  return { request, claim, evaluate, adapter };
}

test("E4 evidence requests payment once and only round two admits a verified independent payment", async () => {
  for (const [round, expected] of [[1, "REQUEST_EVIDENCE"], [2, "AUTO_APPROVE"]]) {
    const { adapter, ...params } = gatewayFixture(round);
    const result = await assessE4Request({ ...params, config: adapter(), oracleId: "oracle1",
      log: () => {}, infer: () => ({ probability: "1000", conformal: [0, 1], ood: false }) });
    assert.equal(result.decision, expected);
    const vector = JSON.parse(result.encoded);
    assert.equal(vector.receiptCheck, "MATCH");
    assert.equal(vector.facts.paymentOccurred.status, round === 1 ? "UNVERIFIABLE" : "PASS");
  }
});

test("E4 attaches exactly the referenced public predicate payloads for both rounds", async () => {
  const rows = new Map(Object.values(fixture.feeds).flatMap(feed =>
    feed.records.map(row => [row.envelope.recordId, row])));
  const assess = (round, predicateVersion) => {
    const { adapter, ...params } = gatewayFixture(round, { predicateVersion });
    return assessE4Request({ ...params, config: adapter(), oracleId: "oracle1",
      log: () => {}, infer: () => ({ probability: "1000", conformal: [0, 1], ood: false }) });
  };
  for (const round of [1, 2]) {
    const legacy = await assess(round);
    const updated = await assess(round, 1);
    assert.equal(updated.decision, legacy.decision);
    const current = JSON.parse(updated.encoded);
    for (const bundle of current.bundles) {
      const row = rows.get(bundle.envelope.recordId);
      assert.deepEqual(bundle.envelope, row.envelope);
      const { kind } = row.payload;
      if (["LICENCE", "ACCREDITATION", "TARIFF", "PAYMENT"].includes(kind)) {
        assert.deepEqual(bundle.payload, row.payload);
        assert.equal(digest("oracle-v3:payload", bundle.payload), bundle.envelope.predicateHash);
      } else {
        assert.ok(["INVOICE", "RECEIPT"].includes(kind));
        assert.equal(Object.hasOwn(bundle, "payload"), false);
      }
    }
    current.bundles = current.bundles.map(({ payload: _payload, ...bundle }) => bundle);
    assert.equal(canonical(current), legacy.encoded);
    assert.notEqual(updated.vectorHash, legacy.vectorHash);
  }
});

test("E4 accepts a claim payable below the Hospital bill and refuses one above it", async () => {
  // Live 30 Nov 2026: a BDT 2,800 bill with a BDT 2,016 insurer share stopped every
  // worker, because the source check required the bill to equal the claim amount.
  const assess = billMinor => {
    const { adapter, ...params } = gatewayFixture(1, { billMinor });
    return assessE4Request({ ...params, config: adapter(), oracleId: "oracle1",
      log: () => {}, infer: () => ({ probability: "1000", conformal: [0, 1], ood: false }) });
  };
  const payable = fixture.binding.amountMinor;
  await assert.doesNotReject(assess(Math.ceil(payable * 1.4)));
  await assert.rejects(assess(payable - 1), { code: "E4_CURRENT_SOURCE_MISMATCH" });
});

test("three E4 Gateway workers produce identical predicate v1 vectors and subject-bound commitments", async () => {
  const input = gatewayFixture(2, { predicateVersion: 1 });
  const root = await mkdtemp(path.join(tmpdir(), "offline-e4-workers-"));
  try {
    const results = await Promise.all(["oracle1", "oracle2", "oracle3"].map(async (oracle, i) => {
      const config = { stateRoot: root, oracleId: oracle, fabric: { channelName: "test-channel", chaincodeName: "test-contract" } };
      const runtime = { privateKey: Buffer.alloc(32, i + 1), identityFingerprint: oracle };
      const salt = String(i + 1).repeat(64);
      const writes = {};
      const submit = async (name, ...args) => { writes[name] = args; };
      const evaluateOrNull = async name => name === "ReadOracleCommitment" && writes.SubmitOracleCommitmentV2
        ? { commitmentHash: writes.SubmitOracleCommitmentV2[1] } : null;
      await processE4Request({ ...input, config, runtime, evaluateOrNull, submit, retry: fn => fn(),
        waitForRevealPhase: async () => input.request, saltFor: () => salt, log: () => {} });
      const [, encoded, decision, sentSalt, diagnosticsHash] = writes.RevealOracleResultV2;
      assert.equal(sentSalt, salt);
      const vector = JSON.parse(encoded);
      assert.equal(vector.facts.paymentOccurred.status, "PASS");
      assert.equal(vector.bundles.find(bundle => bundle.envelope.issuerId === "S-D").payload.kind, "PAYMENT");
      assert.equal(vector.riskScoreUnits, 1_000_000_000);
      assert.equal(vector.conformalSet, 2, "the existing forty-feature path must produce the fraud singleton");
      const commitment = writes.SubmitOracleCommitmentV2[1];
      assert.equal(commitment, e4Commitment({ channel: config.fabric.channelName, request: input.request, oracle,
        vectorHash: digest("oracle-v3:vector", vector), decision, salt }));
      return { encoded, decision, commitment, diagnosticsHash };
    }));
    for (const field of ["encoded", "decision"]) assert.equal(new Set(results.map(row => row[field])).size, 1);
    for (const field of ["commitment", "diagnosticsHash"]) assert.equal(new Set(results.map(row => row[field])).size, 3);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
