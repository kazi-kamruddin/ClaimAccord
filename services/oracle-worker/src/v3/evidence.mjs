import { oracleV3Binding, oracleV3Proof, verifyOracleV3Feed } from "../../../integrations/source-adapters/feed-v3.mjs";
import { publicPredicatePayload } from "../../../integrations/source-adapters/predicate-payload.mjs";
import { digest } from "../v2/canonical.mjs";
import { diagnosticPolicy } from "../v2/decision.mjs";
import { factsFromSources } from "../v2/evidence-policy.mjs";
import { authorizedFor, independentEvidence } from "../v2/sources.mjs";
import { e4Policy } from "./release.mjs";

const requiredFacts = diagnosticPolicy.requiredFacts;
const factKinds = {
  INVOICE: "invoiceIssued",
  LICENCE: "licenceActiveOnServiceDate",
  ACCREDITATION: "serviceAccredited",
  TARIFF: "tariffBand",
  RECEIPT: "receiptConsistent",
  PAYMENT: "paymentOccurred",
};
const maxBundles = 16;
const policy = { ...diagnosticPolicy, version: e4Policy, requireReceiptNumber: true };

const fail = code => { throw Object.assign(new Error(code), { code }); };
const unavailable = () => ({ status: "UNVERIFIABLE", evidence: [] });
const at = value => Date.parse(value);
const keyActiveAt = (issuer, date) => issuer.status === "ACTIVE" &&
  at(issuer.validFrom) <= at(date) && at(date) < at(issuer.validUntil);
const compareId = (a, b) => a < b ? -1 : Number(a > b);

async function retrieveFeed(pin, anchor, issuer, request, { endpoint, token, fetcher = fetch }) {
  try {
    const base = endpoint(pin.issuerId);
    const url = new URL("v3/feed/" + pin.feedVersion, base.endsWith("/") ? base : base + "/");
    const response = await fetcher(url, {
      headers: { accept: "application/json", authorization: "Bearer " + token },
      redirect: "error",
      signal: AbortSignal.timeout(2_000),
    });
    if (response.status === 409) return { status: "STALE_MIRROR" };
    if (!response.ok) return { status: "UNAVAILABLE" };
    const feed = await response.json();
    if (!verifyOracleV3Feed(feed, anchor, issuer, request.requestedAt)) return { status: "INVALID_EVIDENCE" };
    return { status: "VERIFIED", feed };
  } catch (error) {
    return { status: error.name === "TimeoutError" || error.name === "AbortError" ? "TIMEOUT" : "UNAVAILABLE" };
  }
}

async function readPinnedEvidence(request, binding, evaluate, config, log) {
  const { manifest } = request;
  const expectedPins = request.evidenceRound === 1 ? 3 : 4;
  if (manifest?.schema !== "oracle-v3-source-manifest-v1" || manifest.requestedAt !== request.requestedAt ||
      manifest.pins?.length !== expectedPins ||
      manifest.pins.some((pin, i) => i > 0 && pin.issuerId <= manifest.pins[i - 1].issuerId) ||
      digest("oracle-v3:manifest", manifest) !== request.manifestHash) fail("V3_MANIFEST_MISMATCH");

  const records = new Map(), issuers = new Map(), locations = new Map(), checkpoints = [];
  for (const pin of manifest.pins) {
    const [issuer, anchor] = await Promise.all([evaluate("ReadSourceIssuer", pin.issuerId, pin.keyVersion),
      evaluate("ReadOracleV3SourceFeed", pin.issuerId, pin.feedVersion)]);
    if (!anchor || Object.entries(pin).some(([key, value]) => anchor[key] !== value) ||
        !(at(pin.effectiveAt) <= at(pin.anchoredAt) && at(pin.anchoredAt) <= at(request.requestedAt))) {
      fail("V3_ANCHOR_MISMATCH");
    }
    let retrieval = { status: "INELIGIBLE_ISSUER" };
    if (issuer?.issuerId === pin.issuerId && issuer.keyVersion === pin.keyVersion &&
        (issuer.kind !== "HOSPITAL_HIS" || issuer.hospitalId === binding.hospitalId) &&
        keyActiveAt(issuer, binding.serviceDate) && keyActiveAt(issuer, request.requestedAt)) {
      retrieval = await retrieveFeed(pin, anchor, issuer, request, config);
      if (retrieval.status === "STALE_MIRROR" && Date.now() + 2_000 < at(request.commitDeadline)) {
        retrieval = await retrieveFeed(pin, anchor, issuer, request, config);
      }
    }
    checkpoints.push({ issuerId: pin.issuerId, feedVersion: pin.feedVersion, status: retrieval.status });
    if (retrieval.status !== "VERIFIED") {
      log(retrieval.status);
      continue;
    }
    issuers.set(issuer.issuerId, issuer);
    const feedRows = retrieval.feed.records;
    for (const [index, { envelope, payload }] of feedRows.entries()) {
      if (envelope.derivedFrom.length > 8 || feedRows.length > 1_000_000) continue;
      if (records.has(envelope.recordId)) fail("V3_DUPLICATE_RECORD");
      records.set(envelope.recordId, { ...envelope, payload });
      locations.set(envelope.recordId, { envelope, feedVersion: pin.feedVersion, feedRows, index });
    }
  }
  return { records, issuers, locations, checkpoints };
}

function evidenceClosure(id, records) {
  const depths = new Map();
  const current = new Set();
  function visit(recordId, depth) {
    const row = records.get(recordId);
    if (!row || depth > maxBundles || current.has(recordId)) return false;
    if (depth <= (depths.get(recordId) ?? 0)) return true;
    depths.set(recordId, depth);
    if (depths.size > maxBundles) return false;
    current.add(recordId);
    const complete = row.derivedFrom.every(parent => visit(parent, depth + 1));
    current.delete(recordId);
    return complete;
  }
  return visit(id, 1) ? [...depths.keys()] : null;
}

function filterPredicates(binding, { records, issuers }, includePublicPayloads) {
  const bound = Object.fromEntries(Object.values(factKinds).map(name => [name, oracleV3Binding(name, binding)]));
  const storedHashes = { invoiceIssued: binding.invoicePayloadHash, receiptConsistent: binding.receiptPayloadHash };
  for (const row of records.values()) {
    const { payload } = row;
    const name = Object.hasOwn(factKinds, payload.kind) && factKinds[payload.kind];
    if (!name || !authorizedFor(issuers.get(row.issuerId), name) || row.bindingHash !== bound[name] ||
        (Object.hasOwn(storedHashes, name) ? !storedHashes[name] || row.payloadHash !== storedHashes[name] ||
          payload.invoiceId !== binding.invoiceId : row.payloadHash !== row.predicateHash ||
          (includePublicPayloads && !publicPredicatePayload(payload))) ||
        !evidenceClosure(row.recordId, records)) {
      // An authenticated ancestor can be from another claim or fact, and its
      // envelope still participates in origin closure.
      delete row.payload;
    }
  }
}

function paymentFact(binding, request, facts, { records, issuers }) {
  const rows = [...records.values()].filter(row => row.payload?.kind === "PAYMENT" &&
    row.payload.claimId === binding.claimId && row.payload.claimVersion === binding.claimVersion &&
    row.payload.hospitalId === binding.hospitalId && row.payload.invoiceId === binding.invoiceId);
  if (rows.length === 0) return unavailable();
  if (rows.length > 1) return { status: "CONTRADICTED", evidence: [] };
  const [row] = rows;
  const { paymentDate, paidMinor, status } = row.payload;
  const paymentTime = at(paymentDate);
  const matches = Number.isFinite(paymentTime) && new Date(paymentTime).toISOString().slice(0, 10) === paymentDate &&
    paymentTime >= at(binding.serviceDate) && paymentTime <= at(request.requestedAt) &&
    status === "OCCURRED" && paidMinor === binding.amountMinor;
  const independent = matches && requiredFacts.every(name => facts[name].status === "PASS" &&
    independentEvidence(records.get(facts[name].evidence[0]), row, { records, issuers }, name, "paymentOccurred"));
  return { status: independent ? "PASS" : matches ? "INSUFFICIENT" : "CONTRADICTED", evidence: [row.recordId] };
}

function bundlesFor(facts, records, locations, includePublicPayloads) {
  const used = new Set();
  const referenced = new Set();
  for (const [name, fact] of Object.entries(facts)) {
    if (!fact.integrity && fact.status !== "PASS") {
      // Negative predicates need no adjudicating proof. Retain one only
      // where the rest of the bundle budget can cover its lineage.
      fact.evidence = fact.evidence.length === 1 ? fact.evidence : [];
    }
    if (!fact.evidence.length) continue;
    const closure = evidenceClosure(fact.evidence[0], records);
    if (!closure || new Set([...used, ...closure]).size > maxBundles) {
      facts[name] = unavailable();
      continue;
    }
    for (const id of closure) used.add(id);
    referenced.add(fact.evidence[0]);
  }
  return [...used].sort(compareId).map(id => {
    const { envelope, feedVersion, feedRows, index } = locations.get(id);
    const payload = includePublicPayloads && referenced.has(id) && publicPredicatePayload(records.get(id).payload);
    return { envelope, feedVersion, proof: oracleV3Proof(feedRows, index), ...(payload && { payload }) };
  });
}

export async function assessV3Evidence({ request, binding, sources, evaluate, config, log }) {
  const verified = await readPinnedEvidence(request, binding, evaluate, config, log);
  const includePublicPayloads = request.predicateVersion === 1;
  filterPredicates(binding, verified, includePublicPayloads);
  const current = sources.current;
  const claim = { id: binding.claimId, version: binding.claimVersion, hospitalId: binding.hospitalId,
    service: current.treatmentType, serviceDate: current.serviceDate, billMinor: current.amountMinor,
    invoiceDate: current.invoiceDate, invoiceHash: current.invoiceHash, diagnosisCode: current.diagnosisCode,
    admissionDate: current.admissionDate, dischargeDate: current.dischargeDate };
  const { facts, tariffBand, receiptCheck } = factsFromSources({ ...verified, claim, manifestHash: request.manifestHash,
    modelAdvice: "REVIEW", policy, privateReceipt: sources.receipt });
  facts.paymentOccurred = paymentFact(binding, request, facts, verified);
  const bundles = bundlesFor(facts, verified.records, verified.locations, includePublicPayloads);
  const tariff = facts.tariffBand.status === "PASS" ? verified.records.get(facts.tariffBand.evidence[0]).payload : undefined;
  return { facts, tariffBand, receiptCheck, bundles, tariff, checkpoints: verified.checkpoints };
}

export function decideV3({ facts, tariffBand, receiptCheck, evidenceRound, riskScoreUnits, thresholdUnits, conformalSet, oodFlag }) {
  if (Object.values(facts).some(fact => fact.integrity)) return "INTEGRITY_FAIL";
  if (!requiredFacts.every(name => facts[name].status === "PASS") || !["BELOW", "IN"].includes(tariffBand) ||
      receiptCheck !== "MATCH" || riskScoreUnits >= thresholdUnits || oodFlag !== 0 || conformalSet === 2) {
    return "PANEL_REVIEW";
  }
  if (facts.paymentOccurred.status === "PASS") return "AUTO_APPROVE";
  return evidenceRound === 1 ? "REQUEST_EVIDENCE" : "PANEL_REVIEW";
}
