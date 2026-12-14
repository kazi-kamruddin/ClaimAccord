import { createPublicKey } from "node:crypto";
import { digest } from "../../oracle-worker/src/v2/canonical.mjs";
import { signBody, verifySigned } from "./feed.mjs";

const idPattern = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const hashPattern = /^[a-f0-9]{64}$/;
const regulatorFacts = new Set(["licenceActiveOnServiceDate", "serviceAccredited", "tariffBand"]);
const claimFacts = new Set(["invoiceIssued", "receiptConsistent", "paymentOccurred"]);
const storedHashIssuers = new Set(["S-A", "S-C"]);
const validId = value => typeof value === "string" && idPattern.test(value);
const validHash = value => typeof value === "string" && hashPattern.test(value);
const positiveInteger = value => Number.isSafeInteger(value) && value > 0;
const timestamp = value => typeof value === "string" ? Date.parse(value) : Number.isSafeInteger(value) ? value * 1_000 : NaN;
const canonicalTime = value => typeof value === "string" && Number.isFinite(timestamp(value)) && new Date(value).toISOString() === value;
const envelopeOf = value => value.envelope ?? value;
const leaf = value => digest("oracle-v3:leaf", envelopeOf(value));
const node = (left, right) => digest("oracle-v3:node", [left, right]);

export function oracleV3Binding(factName, { claimId, claimVersion, hospitalId, invoiceId, amountMinor }) {
  if (regulatorFacts.has(factName) && validId(hospitalId)) {
    return digest("oracle-v3:binding", [factName, hospitalId, "DIAGNOSTIC"]);
  }
  if (!claimFacts.has(factName) || typeof claimId !== "string" || !claimId.length || !positiveInteger(claimVersion) ||
      !validId(hospitalId) || typeof invoiceId !== "string" || !invoiceId.length || !positiveInteger(amountMinor)) {
    throw new Error("Invalid v3 claim binding");
  }
  return digest("oracle-v3:binding", [factName, claimId, claimVersion, hospitalId, invoiceId, amountMinor]);
}

export function oracleV3PayloadHash(payload) {
  return digest("oracle-v3:payload", payload);
}

function validEnvelope(body) {
  const { recordId, issuerId, keyVersion, originId, derivedFrom, effectiveAt, bindingHash, payloadHash, predicateHash, ...extra } = body;
  return Object.keys(extra).length === 0 && validId(recordId) && validId(issuerId) && positiveInteger(keyVersion) && validId(originId) &&
    Array.isArray(derivedFrom) && derivedFrom.every((id, index) => validId(id) && id !== recordId && (!index || derivedFrom[index - 1] < id)) &&
    canonicalTime(effectiveAt) && validHash(bindingHash) && validHash(payloadHash) && validHash(predicateHash) &&
    (storedHashIssuers.has(issuerId) || payloadHash === predicateHash);
}

export function signOracleV3Record({ payload, ...body }, key) {
  const predicateHash = oracleV3PayloadHash(payload);
  const envelope = { ...body, predicateHash };
  if (!validEnvelope(envelope)) throw new Error("Invalid v3 envelope");
  return { envelope: { ...envelope, signature: signBody("oracle-v3:envelope", envelope, key) }, payload };
}

function issuerKey(issuer, issuerId, keyVersion, requestedAt) {
  if (issuer?.type === "public" && issuer.asymmetricKeyType === "ed25519") return issuer;
  if (!issuer || issuer.issuerId !== issuerId || issuer.keyVersion !== keyVersion) return null;
  if (requestedAt !== undefined) {
    const time = timestamp(requestedAt);
    if (!Number.isFinite(time) || issuer.status !== "ACTIVE" ||
        (issuer.validFrom && !(timestamp(issuer.validFrom) <= time)) ||
        (issuer.validUntil && !(time < timestamp(issuer.validUntil)))) return null;
  }
  const der = Buffer.from(issuer.ed25519PublicKey, "base64url");
  if (der.toString("base64url") !== issuer.ed25519PublicKey) return null;
  const key = createPublicKey({ key: der, type: "spki", format: "der" });
  return key.asymmetricKeyType === "ed25519" ? key : null;
}

export function verifyOracleV3Envelope(envelope, issuer, requestedAt) {
  try {
    const { signature, ...body } = envelope;
    if (!validEnvelope(body) || (requestedAt !== undefined && !(timestamp(body.effectiveAt) <= timestamp(requestedAt)))) return false;
    const key = issuerKey(issuer, body.issuerId, body.keyVersion, requestedAt);
    return Boolean(key) && verifySigned("oracle-v3:envelope", body, signature, key);
  } catch {
    return false;
  }
}

function merkleLevels(records) {
  const levels = [records.map(leaf)];
  while (levels.at(-1).length > 1) {
    const row = levels.at(-1);
    const parents = [];
    for (let index = 0; index < row.length; index += 2) parents.push(node(row[index], row[index + 1] ?? row[index]));
    levels.push(parents);
  }
  return levels;
}

export function oracleV3Root(records) {
  return merkleLevels(records).at(-1)[0] ?? digest("oracle-v3:empty", []);
}

export function oracleV3Proof(records, index) {
  if (!Number.isSafeInteger(index) || index < 0 || index >= records.length) throw new Error("Record index outside feed");
  const siblings = [];
  let position = index;
  for (const level of merkleLevels(records).slice(0, -1)) {
    siblings.push(level[position % 2 === 0 ? position + 1 : position - 1] ?? level[position]);
    position = Math.floor(position / 2);
  }
  return { index, size: records.length, siblings };
}

export function verifyOracleV3Proof(envelope, proof, root) {
  if (!proof || !positiveInteger(proof.size) || !Number.isSafeInteger(proof.index) || proof.index < 0 || proof.index >= proof.size ||
      !Array.isArray(proof.siblings) || !proof.siblings.every(validHash) || !validHash(root)) return false;
  try {
    let hash = leaf(envelope);
    let position = proof.index;
    let remaining = proof.size;
    for (const sibling of proof.siblings) {
      if (remaining <= 1 || (position % 2 === 0 && position === remaining - 1 && sibling !== hash)) return false;
      hash = position % 2 === 0 ? node(hash, sibling) : node(sibling, hash);
      position = Math.floor(position / 2);
      remaining = Math.ceil(remaining / 2);
    }
    return remaining === 1 && hash === root;
  } catch {
    return false;
  }
}

export function oracleV3Anchor(feed) {
  return { issuerId: feed.issuerId, keyVersion: feed.keyVersion, feedVersion: feed.feedVersion,
    root: feed.merkleRoot, effectiveAt: feed.issuedAt, coverageHash: feed.coverageHash, signature: feed.anchorSignature };
}

export function createOracleV3Feed({ issuerId, keyVersion, feedVersion, issuedAt, records }, key) {
  const ordered = [...records].sort((a, b) => a.envelope.recordId < b.envelope.recordId ? -1 : Number(a.envelope.recordId > b.envelope.recordId));
  const feed = { issuerId, keyVersion, feedVersion, issuedAt, records: ordered,
    merkleRoot: oracleV3Root(ordered), coverageHash: digest("oracle-v3:coverage", ordered.map(row => row.envelope.recordId)) };
  const { signature: _, ...anchor } = oracleV3Anchor(feed);
  return { ...feed, anchorSignature: signBody("oracle-v3:anchor", anchor, key) };
}

export function verifyOracleV3Feed(feed, checkpoint, issuer, requestedAt) {
  try {
    const { signature, ...anchor } = oracleV3Anchor(feed);
    const { issuerId, keyVersion, feedVersion, root, effectiveAt, coverageHash } = anchor;
    if (!validId(issuerId) || !positiveInteger(keyVersion) || !positiveInteger(feedVersion) || feedVersion > 999999999 ||
        !canonicalTime(effectiveAt) || !validHash(root) || !validHash(coverageHash) ||
        (requestedAt !== undefined && !(timestamp(effectiveAt) <= timestamp(requestedAt))) ||
        (checkpoint && !Object.entries(anchor).every(([field, value]) => checkpoint[field] === value)) ||
        (checkpoint && checkpoint.signature !== signature)) return false;
    const key = issuerKey(issuer, issuerId, keyVersion, requestedAt);
    if (!key || !verifySigned("oracle-v3:anchor", anchor, signature, key) || !Array.isArray(feed.records)) return false;
    const ids = [];
    for (const { envelope, payload, ...extra } of feed.records) {
      if (Object.keys(extra).length || !payload || typeof payload !== "object" || Array.isArray(payload) ||
          envelope.issuerId !== issuerId || envelope.keyVersion !== keyVersion ||
          (ids.length && ids.at(-1) >= envelope.recordId) || !verifyOracleV3Envelope(envelope, key, effectiveAt) ||
          oracleV3PayloadHash(payload) !== envelope.predicateHash) return false;
      ids.push(envelope.recordId);
    }
    return oracleV3Root(feed.records) === root && digest("oracle-v3:coverage", ids) === coverageHash;
  } catch {
    return false;
  }
}
