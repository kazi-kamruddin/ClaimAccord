import assert from "node:assert/strict";
import { createHash, generateKeyPairSync } from "node:crypto";
import test from "node:test";
import {
  createOracleV3Feed, oracleV3Anchor, oracleV3Binding, oracleV3PayloadHash, oracleV3Proof,
  signOracleV3Record, verifyOracleV3Envelope, verifyOracleV3Feed, verifyOracleV3Proof,
} from "../feed-v3.mjs";
import { createOracleV3PaymentPublisher } from "../medical-publisher-v3.mjs";
import { publicPredicatePayload } from "../predicate-payload.mjs";
import { listenAdapters } from "../server.mjs";

const keys = generateKeyPairSync("ed25519");
const issuer = { issuerId: "S-D", keyVersion: 1, status: "ACTIVE",
  ed25519PublicKey: keys.publicKey.export({ type: "spki", format: "der" }).toString("base64url") };
const now = () => new Date("2029-02-05T08:00:00.000Z");
const binding = { claimId: "claim-test", claimVersion: 2, hospitalId: "hospital-2", invoiceId: "invoice-asserted",
  amountMinor: 15000, serviceDate: "2029-02-04", bankId: "bank-1", requestId: "oracle-2" };
const payload = { kind: "PAYMENT", claimId: binding.claimId, claimVersion: binding.claimVersion, invoiceId: binding.invoiceId,
  hospitalId: binding.hospitalId, paidMinor: binding.amountMinor, status: "OCCURRED", paymentDate: "2029-02-05" };

test("the public predicate parser accepts only exact public record shapes", () => {
  const scope = { hospitalId: "hospital-2", validFrom: "2028-02-29", validUntil: "2029-03-01" };
  const licence = { kind: "LICENCE", ...scope, status: "ACTIVE" };
  const accreditation = { kind: "ACCREDITATION", ...scope, service: "DIAGNOSTIC", status: "ACCREDITED" };
  const tariff = { kind: "TARIFF", ...scope, service: "DIAGNOSTIC", bandMinMinor: 0, bandMaxMinor: 15000,
    supersedes: "earlier-public-tariff" };
  for (const candidate of [licence, { ...licence, service: "DIAGNOSTIC" }, accreditation, tariff, payload]) {
    assert.equal(publicPredicatePayload(candidate), candidate);
    assert.equal(publicPredicatePayload({ ...candidate, extra: "example" }), undefined);
  }
  for (const candidate of [
    { ...licence, validFrom: "2029-02-29" }, { ...licence, kind: ["LICENCE"] },
    { ...accreditation, status: "unknown rating" },
    { ...tariff, bandMaxMinor: 0 }, { ...tariff, bandMinMinor: 15001 }, { ...payload, paidMinor: "15000" },
    { kind: "INVOICE", hospitalId: scope.hospitalId }, { kind: "RECEIPT", hospitalId: scope.hospitalId },
  ]) {
    assert.equal(publicPredicatePayload(candidate), undefined);
  }
});

function record(id) {
  return signOracleV3Record({ issuerId: "S-D", keyVersion: 1, recordId: id, originId: id, derivedFrom: [],
    effectiveAt: now().toISOString(), bindingHash: oracleV3Binding("paymentOccurred", binding), payload,
    payloadHash: oracleV3PayloadHash(payload) }, keys.privateKey);
}

test("v3 signs only envelope commitments and pins the exact signed Merkle leaf", () => {
  const values = ["payment-1", "payment-2", "payment-3"].map(record);
  const expectedBinding = createHash("sha256").update('oracle-v3:binding\0["paymentOccurred","claim-test",2,"hospital-2","invoice-asserted",15000]').digest("hex");
  assert.equal(oracleV3Binding("paymentOccurred", binding), expectedBinding);
  assert.notEqual(expectedBinding, oracleV3Binding("paymentOccurred", { ...binding, claimVersion: 3 }));
  const feed = createOracleV3Feed({ issuerId: "S-D", keyVersion: 1, feedVersion: 1, issuedAt: now().toISOString(), records: values }, keys.privateKey);
  const checkpoint = oracleV3Anchor(feed);
  const merkleProof = oracleV3Proof(feed.records, 2);
  assert.equal(verifyOracleV3Envelope(values[0].envelope, issuer, now().toISOString()), true);
  assert.equal(verifyOracleV3Feed(feed, checkpoint, issuer, now().toISOString()), true);
  assert.equal(verifyOracleV3Proof(values[2].envelope, merkleProof, checkpoint.root), true);
  assert.equal(verifyOracleV3Proof(values[2].envelope, { ...merkleProof, siblings: [...merkleProof.siblings, checkpoint.root] }, checkpoint.root), false);
  assert.equal(verifyOracleV3Feed({ ...feed, records: [...values.slice(0, 2), { ...values[2], payload: { ...payload, paidMinor: 0 } }] }, checkpoint, issuer), false);
  assert.equal(verifyOracleV3Feed(feed, { ...checkpoint, feedVersion: 2 }, issuer), false);
});

test("Bank confirmation requires the Bank issuer and session subject matching the scoped ledger read", async () => {
  const anchors = [];
  let feed;
  const started = [];
  const bank = {
    binding: async () => binding,
    issuer: async () => issuer,
    listAnchors: async () => anchors,
    anchor: async result => { anchors.push(oracleV3Anchor(result)); return anchors.at(-1); },
    start: async (claimId, version, proof) => { started.push({ claimId, version, proof }); return { id: binding.requestId }; },
  };
  const publish = createOracleV3PaymentPublisher({ store: {
    latest: async () => feed,
    append: async next => { feed = next; },
  }, keys: { "S-D": keys }, bank, now });
  await assert.rejects(publish({ ...binding, bankId: "another-bank" }), { sourceCode: "BANK_SCOPE_MISMATCH" });
  assert.equal(feed, undefined);
  const outcome = await publish(binding);
  assert.deepEqual(outcome, { claimVersion: 2, requestId: "oracle-2" });
  assert.equal(started[0].proof.envelope.payload, undefined);
  assert.equal(Object.hasOwn(started[0].proof, "payload"), false);
  assert.equal(feed.records[0].payload.paidMinor, binding.amountMinor);
  assert.equal(verifyOracleV3Proof(started[0].proof.envelope, started[0].proof.proof, anchors[0].root), true);
});

test("predicate v1 Bank confirmation uses the exact anchored payment payload", async () => {
  async function publication(predicateVersion) {
    let feed, proof;
    const anchors = [];
    const bank = {
      binding: async () => ({ ...binding, ...(predicateVersion !== undefined && { predicateVersion }) }),
      issuer: async () => issuer,
      listAnchors: async () => anchors,
      anchor: async result => { anchors.push(oracleV3Anchor(result)); return anchors.at(-1); },
      start: async (_id, _version, bundle) => { proof = bundle; return { id: binding.requestId }; },
    };
    const publish = createOracleV3PaymentPublisher({ store: {
      latest: async () => feed,
      append: async next => { feed = next; },
    }, keys: { "S-D": keys }, bank, now });
    assert.deepEqual(await publish(binding), { claimVersion: binding.claimVersion, requestId: binding.requestId });
    assert.equal(anchors.length, 1);
    return { feed, proof };
  }
  const legacy = await publication();
  const updated = await publication(1);
  assert.deepEqual(updated.feed, legacy.feed);
  assert.deepEqual(updated.proof, { ...legacy.proof, payload });
  assert.equal(oracleV3PayloadHash(updated.proof.payload), updated.proof.envelope.predicateHash);
});

test("the Bank transport isolates publication from Oracle retrieval credentials", async () => {
  const credentials = { oracle1: "oracle-1-".repeat(5), oracle2: "oracle-2-".repeat(5), oracle3: "oracle-3-".repeat(5) };
  const bankToken = "bank-only-".repeat(5);
  let calls = 0;
  const listener = await listenAdapters({ v3Store: {}, receiptKeys: { "S-D": keys }, ports: { "S-D": 0 },
    activeIssuers: ["S-D"], tokens: credentials, paymentPublication: {
      subjects: [["publisher", Buffer.from(bankToken)]],
      publish: async input => { calls++; return { claimVersion: input.claimVersion, requestId: binding.requestId }; },
    },
  });
  try {
    const send = token => fetch(listener.urls["S-D"] + "/v3/publish-payment", {
      method: "POST", headers: { authorization: "Bearer " + token, "content-type": "application/json" },
      body: JSON.stringify({ claimId: binding.claimId, claimVersion: binding.claimVersion, bankId: binding.bankId }),
    });
    assert.equal((await send(credentials.oracle1)).status, 401);
    assert.equal(calls, 0);
    const payment = await send(bankToken);
    assert.equal(payment.status, 200);
    assert.deepEqual(await payment.json(), { claimVersion: binding.claimVersion, requestId: binding.requestId });
    assert.equal(calls, 1);
    assert.equal((await fetch(listener.urls["S-D"] + "/v3/feed/1", { headers: { authorization: "Bearer " + bankToken } })).status, 401);
  } finally {
    await listener.close();
  }
});
