import { createHash } from "node:crypto";
import { freemem } from "node:os";
import { checkWriteMemoryFloor, resolveMemoryProfile, resolveMemoryProfileFromEnv } from "../../../scripts/lib/memory-profile.mjs";
import { canonical } from "../../oracle-worker/src/v2/canonical.mjs";
import { oracleV3Anchor, oracleV3Binding, oracleV3PayloadHash, oracleV3Proof, createOracleV3Feed, signOracleV3Record } from "./feed-v3.mjs";
import { invoiceRecord, receiptRecord, feedMatchesAnchor } from "./medical-publisher.mjs";
import { publicPredicatePayload } from "./predicate-payload.mjs";

const claimIdPattern = /^[A-Za-z0-9][A-Za-z0-9._:-]{2,127}$/;
const regulatorFacts = { LICENCE: "licenceActiveOnServiceDate", ACCREDITATION: "serviceAccredited", TARIFF: "tariffBand" };
const sourceError = code => Object.assign(new Error(code), { sourceCode: code });
const privateKey = (keys, issuerId) => keys[issuerId].privateKey;
const maxFeedRecords = 10_000;

function serialize(operation) {
  let queue = Promise.resolve();
  return input => {
    const attempt = queue.then(() => operation(input));
    queue = attempt.catch(() => {});
    return attempt;
  };
}

function checkClaim({ claimId, claimVersion }, binding) {
  if (typeof claimId !== "string" || !claimIdPattern.test(claimId) || !Number.isSafeInteger(claimVersion) || claimVersion <= 0 ||
      binding?.claimId !== claimId || binding.claimVersion !== claimVersion) throw sourceError("INVALID_CLAIM_BINDING");
}

function signedRecord(keys, { issuerId, keyVersion }, record, factName, binding, payloadHash) {
  return signOracleV3Record({
    ...record, issuerId, keyVersion, bindingHash: oracleV3Binding(factName, binding),
    payloadHash: payloadHash ?? oracleV3PayloadHash(record.payload),
  }, privateKey(keys, issuerId));
}

const latestAnchor = (anchors, issuerId) => anchors.filter(anchor => anchor.issuerId === issuerId)
  .reduce((latest, current) => (!latest || current.feedVersion > latest.feedVersion) ? current : latest, null);

function anchorMatches(feed, anchor) {
  return Boolean(anchor) && Object.entries(oracleV3Anchor(feed)).every(([field, value]) => anchor[field] === value);
}

async function reconcile(actor, feed, prior) {
  if (!feed && !prior) return;
  if (!feed || (prior && prior.feedVersion > feed.feedVersion)) throw sourceError("FEED_ANCHOR_MISMATCH");
  if (!prior || prior.feedVersion < feed.feedVersion) prior = await actor.anchor(feed);
  if (!anchorMatches(feed, prior)) throw sourceError("FEED_ANCHOR_MISMATCH");
}

async function appendFeed({ store, keys, actor, previous, issuer, records, now }) {
  const issuedAt = now().toISOString();
  if (records.length > maxFeedRecords || (previous && issuedAt <= previous.issuedAt)) throw sourceError("FEED_APPEND_UNAVAILABLE");
  const { issuerId, keyVersion } = issuer;
  const feed = createOracleV3Feed({ issuerId, keyVersion, records, issuedAt, feedVersion: (previous?.feedVersion ?? 0) + 1 }, privateKey(keys, issuerId));
  await store.append(feed);
  await reconcile(actor, feed, null);
  return feed;
}

async function publishRecord({ store, keys, actor, issuer, record, now }) {
  const { issuerId, keyVersion } = issuer;
  const previous = await store.latest(issuerId);
  await reconcile(actor, previous, latestAnchor(await actor.listAnchors(), issuerId));
  if (previous && previous.keyVersion !== keyVersion) throw sourceError("SOURCE_KEY_CHANGED");
  if (previous && !record) return previous;
  if (record && previous?.records.some(row => row.envelope.recordId === record.envelope.recordId)) {
    const stored = previous.records.find(row => row.envelope.recordId === record.envelope.recordId);
    if (record.envelope.signature !== stored.envelope.signature) throw sourceError("SIGNED_RECORD_MISMATCH");
    return previous;
  }
  const records = [...(previous?.records ?? []), ...(record ? [record] : [])];
  return appendFeed({ store, keys, actor, previous, issuer, records, now });
}

export function createOracleV3MedicalPublisher({ store, legacyStore, keys, hospital, insurer, now = () => new Date() }) {
  return serialize(async input => {
    const { claimId, claimVersion } = input;
    const binding = await hospital.binding(claimId, claimVersion);
    checkClaim(input, binding);
    const [source, statement, receiptBinding, his, receipts] = await Promise.all([
      hospital.readInvoice(claimId, claimVersion), insurer.readReceipt(claimId, claimVersion),
      insurer.binding(claimId, claimVersion),
      hospital.issuer("S-A"), insurer.issuer("S-C"),
    ]);
    checkClaim(input, source);
    checkClaim(input, statement);
    checkClaim(input, receiptBinding);
    if (!binding.invoicePayloadHash || (statement.receipt && !receiptBinding.receiptPayloadHash)) throw sourceError("PRIVATE_SOURCE_HASH_UNAVAILABLE");
    const invoice = invoiceRecord(source);
    const receipt = receiptRecord(statement, invoice);
    const invoiceV3 = signedRecord(keys, his, { ...invoice, payload: { ...invoice.payload, invoiceId: binding.invoiceId } },
      "invoiceIssued", binding, binding.invoicePayloadHash);
    const receiptV3 = receipt && signedRecord(keys, receipts, { ...receipt, payload: { ...receipt.payload, invoiceId: binding.invoiceId } },
      "receiptConsistent", binding, receiptBinding.receiptPayloadHash);

    const retainedAnchor = latestAnchor(await insurer.listLegacyAnchors(), "S-B");
    if (!retainedAnchor) throw sourceError("RETAINED_FEEDS_UNAVAILABLE");
    const retained = await legacyStore.read("S-B", retainedAnchor.feedVersion);
    if (!retained || !feedMatchesAnchor(retained, retainedAnchor)) throw sourceError("FEED_ANCHOR_MISMATCH");
    const regulator = await insurer.issuer("S-B");
    const regulatorRecords = retained.records
      .filter(({ payload }) => Object.hasOwn(regulatorFacts, payload.kind) && (!payload.service || payload.service === "DIAGNOSTIC"))
      .map(({ signature: _signature, issuerId: _issuerId, keyVersion: _keyVersion, ...record }) =>
        signedRecord(keys, regulator, record, regulatorFacts[record.payload.kind], record.payload));
    if (!regulatorRecords.length) throw sourceError("RETAINED_FEEDS_UNAVAILABLE");

    const previous = await store.latest("S-B");
    await reconcile(insurer, previous, latestAnchor(await insurer.listAnchors(), "S-B"));
    const oldRecords = new Map(previous?.records.map(row => [row.envelope.recordId, row.envelope.signature]) ?? []);
    const newRecords = new Map(regulatorRecords.map(row => [row.envelope.recordId, row.envelope.signature]));
    for (const [id, signature] of oldRecords) {
      if (newRecords.get(id) !== signature) throw sourceError("SIGNED_RECORD_MISMATCH");
    }
    const regulatorFeed = previous && oldRecords.size === newRecords.size ? previous :
      await appendFeed({ store, keys, actor: insurer, previous, issuer: regulator, records: regulatorRecords, now });
    const invoiceFeed = await publishRecord({ store, keys, actor: hospital, issuer: his, record: invoiceV3, now });
    const receiptFeed = await publishRecord({ store, keys, actor: insurer, issuer: receipts, record: receiptV3, now });
    return { claimVersion, pins: [invoiceFeed, regulatorFeed, receiptFeed]
      .map(({ issuerId, feedVersion, merkleRoot }) => ({ issuerId, feedVersion, root: merkleRoot })) };
  });
}

export function createOracleV3PaymentPublisher({ store, keys, bank, now = () => new Date() }) {
  return serialize(async input => {
    const { claimId, claimVersion, bankId } = input;
    const binding = await bank.binding(claimId, claimVersion);
    checkClaim(input, binding);
    if (typeof bankId !== "string" || !bankId || binding.bankId !== bankId) throw sourceError("BANK_SCOPE_MISMATCH");
    if (binding.predicateVersion !== undefined && binding.predicateVersion !== 1) throw sourceError("PREDICATE_VERSION_UNSUPPORTED");
    const issuer = await bank.issuer("S-D");
    if (issuer.issuerId !== "S-D") throw sourceError("PAYMENT_ISSUER_UNAVAILABLE");
    const recordId = "payment-" + createHash("sha256").update(claimId + ":" + claimVersion).digest("hex");
    const previous = await store.latest("S-D");
    const existing = previous?.records.find(row => row.envelope.recordId === recordId);
    const effectiveAt = existing?.envelope.effectiveAt ?? now().toISOString();
    const payload = { kind: "PAYMENT", claimId, claimVersion, hospitalId: binding.hospitalId, invoiceId: binding.invoiceId,
      paidMinor: binding.amountMinor, status: "OCCURRED", paymentDate: effectiveAt.slice(0, 10) };
    if (binding.predicateVersion === 1 && !publicPredicatePayload(payload)) throw sourceError("INVALID_PAYMENT_PAYLOAD");
    const record = signedRecord(keys, issuer, { recordId, originId: recordId, derivedFrom: [], effectiveAt, payload }, "paymentOccurred", binding);
    const feed = await publishRecord({ store, keys, actor: bank, issuer, record, now });
    const index = feed.records.findIndex(row => row.envelope.recordId === recordId);
    const { envelope } = feed.records[index];
    const proof = { envelope, feedVersion: feed.feedVersion, proof: oracleV3Proof(feed.records, index),
      ...(binding.predicateVersion === 1 && { payload }) };
    const request = await bank.start(claimId, claimVersion, proof);
    if (request.id !== binding.requestId) throw sourceError("EVIDENCE_ROUND_MISMATCH");
    return { claimVersion, requestId: request.id };
  });
}

export function createDevLiteV3Publishers({ store, legacyStore, keys, registry, withDevLitePeer, log = console.info, availableMemory = freemem, memoryProfile } = {}) {
  const activeProfile = memoryProfile ? resolveMemoryProfile(memoryProfile) : resolveMemoryProfileFromEnv();
  const json = value => JSON.parse(Buffer.from(value).toString("utf8"));
  const validateMemory = (org, stage = "pre-call") => {
    const component = org === "bank" ? "Bank S-D payment publisher" : "Medical source publisher (v3)";
    const check = checkWriteMemoryFloor(availableMemory(), activeProfile, component, stage);
    if (!check.ok) {
      throw Object.assign(new Error(check.message), {
        sourceCode: "PUBLISHER_MEMORY_FLOOR",
        component: check.component,
        stage,
        availableMiB: check.availableMiB,
        requiredMiB: check.requiredMiB,
        memoryProfile: check.profileId,
      });
    }
  };
  const actor = (org, mspId) => {
    const run = (action, stage = "pre-call") => {
      validateMemory(org, stage);
      return withDevLitePeer(org, action, org === "hospital" ? "hospital2" : undefined);
    };
    const read = (name, ...args) => run(async ({ contract }) => {
      const proposal = contract.newProposal(name, { arguments: args.map(String), endorsingOrganizations: [mspId] });
      return json(await proposal.evaluate());
    });
    const submit = (method, ...args) => run(async ({ contract }) => {
      const proposal = contract.newProposal(method, { arguments: args.map(String) });
      const started = performance.now();
      const stage = "pre-submit";
      const transaction = await proposal.endorse();
      validateMemory(org, stage);
      const submitted = await transaction.submit();
      const status = await submitted.getStatus();
      log(JSON.stringify({ at: new Date().toISOString(), method, actor: org, transactionId: submitted.getTransactionId(),
        blockNumber: String(status.blockNumber), code: status.code, elapsedMs: Math.round(performance.now() - started) }));
      if (!status.successful) throw sourceError("SOURCE_TRANSACTION_INVALID");
      return json(submitted.getResult());
    });
    return {
      binding: (claimId, version) => read("ReadMedicalV3ClaimBinding", claimId, version),
      readInvoice: (claimId, version) => read("ReadHospitalClaimSource", claimId, version),
      readReceipt: (claimId, version) => read("ReadMedicalClaimReceiptSource", claimId, version),
      listLegacyAnchors: () => read("ListSourceFeeds"),
      listAnchors: () => read("ListOracleV3SourceFeeds"),
      async issuer(issuerId) {
        const local = registry.find(issuer => issuer.issuerId === issuerId);
        if (!local) throw sourceError("SOURCE_ISSUER_UNAVAILABLE");
        const ledger = await read("ReadSourceIssuer", issuerId, local.keyVersion);
        if (ledger.ed25519PublicKey !== local.ed25519PublicKey || ledger.status !== "ACTIVE" ||
            (issuerId === "S-D" && (ledger.kind !== "PAYMENT" || ledger.authorizedFacts?.join(",") !== "paymentOccurred"))) {
          throw sourceError("SOURCE_ISSUER_UNAVAILABLE");
        }
        return ledger;
      },
      anchor(feed) {
        const { issuerId, keyVersion, feedVersion, root, effectiveAt, coverageHash, signature } = oracleV3Anchor(feed);
        return submit("AnchorSourceFeed", issuerId, keyVersion, feedVersion, root, effectiveAt, coverageHash, signature);
      },
      start: (claimId, version, proof) => submit("StartMedicalEvidenceRound", claimId, version, canonical(proof)),
    };
  };
  return {
    medical: createOracleV3MedicalPublisher({ store, legacyStore, keys, hospital: actor("hospital", "HospitalMSP"),
      insurer: actor("insurer", "InsurerMSP") }),
    payment: createOracleV3PaymentPublisher({ store, keys, bank: actor("bank", "BankMSP") }),
  };
}
