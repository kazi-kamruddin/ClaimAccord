import { createPrivateKey, createPublicKey, generateKeyPairSync, timingSafeEqual } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { resolveMemoryProfileFromEnv } from "../../../scripts/lib/memory-profile.mjs";
import { createFeed, recordProof, signBody, signRecord } from "./feed.mjs";
import { fixture } from "./fixtures/generate.mjs";
import { verifyOracleV3Feed } from "./feed-v3.mjs";
import { createDevLiteMedicalPublisher } from "./medical-publisher.mjs";
import { createDevLiteV3Publishers } from "./medical-publisher-v3.mjs";
import { createFeedStore, mirrorFeeds, publishOnce } from "./store.mjs";

export const issuers = Object.freeze({
  "S-A": { kind: "HOSPITAL_HIS", authorizedFacts: ["invoiceIssued"], controlDomain: "synthetic-hospital" },
  "S-B": { kind: "REGULATOR", authorizedFacts: ["licenceActiveOnServiceDate", "serviceAccredited", "tariffBand"], controlDomain: "synthetic-regulator" },
  "S-C": { kind: "CLAIMANT_RECEIPT", authorizedFacts: ["receiptConsistent"], controlDomain: "synthetic-claimant" },
  "S-D": { kind: "PAYMENT", authorizedFacts: ["paymentOccurred"], controlDomain: "synthetic-bank" },
});

const issuerIds = Object.keys(issuers);
const oracleIds = ["oracle1", "oracle2", "oracle3"];
const recordIdPattern = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const validVersion = value => Number.isSafeInteger(value) && value > 0;
const rootPattern = /^[a-f0-9]{64}$/;

function credentials(tokens) {
  const values = oracleIds.map(id => tokens[id]);
  if (values.some(token => typeof token !== "string" || !/^[A-Za-z0-9._~-]{32,256}$/.test(token)) || new Set(values).size !== oracleIds.length) {
    throw new Error("Configure a distinct 32â€“256 character bearer token for each Oracle subject");
  }
  return oracleIds.map(id => [id, Buffer.from(tokens[id])]);
}

function authenticate(request, subjects) {
  const matched = /^Bearer ([A-Za-z0-9._~-]{32,256})$/.exec(request.headers.authorization ?? "");
  if (!matched) return null;
  const candidate = Buffer.from(matched[1]);
  let subject = null;
  for (const [id, token] of subjects) {
    if (candidate.length === token.length && timingSafeEqual(candidate, token)) subject = id;
  }
  return subject;
}

async function jsonBody(request) {
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers["content-type"] ?? "")) return null;
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > 16_384) return null;
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString("utf8")); }
  catch { return null; }
}

function send(response, status, value) {
  response.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  response.end(JSON.stringify(value));
}

function handleRequests({ store, v3Store, issuerId, privateKey, subjects, publication, v3Publication, paymentPublication, memoryProfile }) {
  async function chooseFeed(feedStore, response, rawVersion) {
    if (rawVersion === null || rawVersion === "latest") {
      const latest = await feedStore.latest(issuerId);
      if (!latest) send(response, 409, { code: "FEED_NOT_AVAILABLE", latestFeedVersion: 0 });
      return latest;
    }
    const version = Number(rawVersion);
    if (!/^[1-9]\d*$/.test(rawVersion) || !validVersion(version)) {
      send(response, 400, { code: "INVALID_FEED_VERSION" });
      return null;
    }
    const feed = await feedStore.read(issuerId, version);
    if (!feed) {
      const latestFeedVersion = await feedStore.latestVersion(issuerId);
      send(response, version > latestFeedVersion ? 409 : 404, { code: "FEED_NOT_AVAILABLE", latestFeedVersion });
    }
    return feed;
  }

  return async function handle(request, response) {
    const url = new URL(request.url, "http://127.0.0.1");
    if (request.method === "GET" && url.pathname === "/v3/health" && v3Store) {
      const feedVersion = await v3Store.latestVersion(issuerId);
      return send(response, 200, {
        status: "ONLINE",
        feedVersion,
        ...(memoryProfile ? { memoryProfile: memoryProfile.id, writeMemoryFloorMiB: memoryProfile.writeMemoryFloorMiB } : {}),
      });
    }
    if (store && request.method === "GET" && url.pathname === "/health") {
      const feedVersion = await store.latestVersion(issuerId);
      return send(response, feedVersion ? 200 : 503, {
        status: feedVersion ? "ONLINE" : "UNAVAILABLE",
        feedVersion,
        ...(memoryProfile ? { memoryProfile: memoryProfile.id, writeMemoryFloorMiB: memoryProfile.writeMemoryFloorMiB } : {}),
      });
    }
    const publisher = url.pathname === "/publish-medical" ? publication :
      url.pathname === "/v3/publish-medical" ? v3Publication :
      url.pathname === "/v3/publish-payment" ? paymentPublication : undefined;
    if (publisher && request.method === "POST") {
      if (!authenticate(request, publisher.subjects)) return send(response, 401, { code: "BEARER_REQUIRED" });
      const body = await jsonBody(request);
      const payment = publisher === paymentPublication;
      if (!body || typeof body !== "object" || Array.isArray(body) || Object.keys(body).length !== (payment ? 3 : 2) ||
          typeof body.claimId !== "string" || !validVersion(body.claimVersion) || (payment && typeof body.bankId !== "string")) {
        return send(response, 400, { code: "INVALID_CLAIM" });
      }
      try { return send(response, 200, await publisher.publish(body)); }
      catch (error) {
        return send(response, 409, {
          code: error.sourceCode ?? "MEDICAL_SOURCE_UNAVAILABLE",
          ...(error.availableMiB !== undefined
            ? {
              availableMiB: error.availableMiB,
              requiredMiB: error.requiredMiB,
              memoryProfile: error.memoryProfile,
              component: error.component,
            }
            : {}),
        });
      }
    }
    const oracle = authenticate(request, subjects);
    if (!oracle) return send(response, 401, { code: "BEARER_REQUIRED" });
    const v3Match = /^\/v3\/feed\/([^/]+)$/.exec(url.pathname);
    if (v3Store && request.method === "GET" && v3Match) {
      const feed = await chooseFeed(v3Store, response, v3Match[1]);
      if (feed) return send(response, 200, feed);
      return;
    }
    const match = /^\/(feed|coverage|record)\/([^/]+)$/.exec(url.pathname);
    if (store && request.method === "GET" && match) {
      const [, endpoint, parameter] = match;
      const version = endpoint === "record" ? url.searchParams.get("version") : parameter;
      if (endpoint === "record" && !recordIdPattern.test(parameter)) return send(response, 400, { code: "INVALID_RECORD_ID" });
      const feed = await chooseFeed(store, response, version);
      if (!feed) return;
      if (endpoint === "feed") return send(response, 200, feed);
      if (endpoint === "coverage") return send(response, 200, feed.coverage);
      const index = feed.records.findIndex(record => record.recordId === parameter);
      if (index === -1) return send(response, 404, { code: "RECORD_NOT_FOUND" });
      return send(response, 200, { record: feed.records[index], proof: recordProof(feed.records, index), issuerId,
        feedVersion: feed.feedVersion, root: feed.merkleRoot });
    }

    if (store && request.method === "POST" && url.pathname === "/retrieval-receipt") {
      const body = await jsonBody(request);
      if (!body || typeof body !== "object" || Array.isArray(body) || Object.keys(body).length !== 4 ||
          typeof body.requestId !== "string" || !recordIdPattern.test(body.requestId) || !validVersion(body.feedVersion) ||
          typeof body.root !== "string" || !rootPattern.test(body.root)) return send(response, 400, { code: "INVALID_RETRIEVAL" });
      if (body.oracleId !== oracle) return send(response, 403, { code: "ORACLE_ID_MISMATCH" });
      const feed = await chooseFeed(store, response, String(body.feedVersion));
      if (!feed) return;
      if (feed.merkleRoot !== body.root) return send(response, 409, { code: "ROOT_MISMATCH" });
      const receipt = { requestId: body.requestId, oracleId: oracle, feedVersion: body.feedVersion, root: body.root };
      return send(response, 200, { issuerId, receipt: { ...receipt, signature: signBody("oracle-v2:retrieval", receipt, privateKey) } });
    }
    return send(response, 404, { code: "ENDPOINT_NOT_FOUND" });
  };
}

export async function listenAdapters({ store, v3Store, receiptKeys, ports, tokens, activeIssuers = issuerIds,
  publication, v3Publication, paymentPublication, memoryProfile }) {
  const subjects = credentials(tokens);
  const servers = [];
  const urls = {};
  const close = () => Promise.all(servers.map(server => new Promise(resolveClosed => server.close(resolveClosed))));

  try {
    for (const issuerId of activeIssuers) {
      const privateKey = receiptKeys[issuerId]?.privateKey;
      const port = ports[issuerId];
      if (!privateKey || !Number.isSafeInteger(port) || port < 0 || port > 65535) throw new Error("Invalid adapter listener settings");
      const handle = handleRequests({ store, v3Store, issuerId, privateKey, subjects, memoryProfile,
        publication: issuerId === "S-A" ? publication : undefined, v3Publication: issuerId === "S-A" ? v3Publication : undefined,
        paymentPublication: issuerId === "S-D" ? paymentPublication : undefined });
      const server = createServer({ requestTimeout: 10_000, headersTimeout: 5_000 }, (request, response) => {
        handle(request, response).catch(() => {
          if (!response.headersSent && !response.destroyed) send(response, 500, { code: "FEED_UNAVAILABLE" });
          else response.destroy();
        });
      });
      await new Promise((resolveListen, rejectListen) => {
        server.once("error", rejectListen);
        server.listen(port, "127.0.0.1", () => {
          server.removeListener("error", rejectListen);
          resolveListen();
        });
      });
      servers.push(server);
      urls[issuerId] = `http://127.0.0.1:${server.address().port}`;
    }
    return { urls, close };
  } catch (error) {
    await close();
    throw error;
  }
}

async function loadLocalKey(directory, issuerId, createIfMissing) {
  const filename = join(directory, `${issuerId}.pem`);
  let pem;
  try { pem = await readFile(filename); }
  catch (error) {
    if (error.code !== "ENOENT" || !createIfMissing) throw error;
    const { privateKey } = generateKeyPairSync("ed25519");
    try { await publishOnce(filename, privateKey.export({ type: "pkcs8", format: "pem" })); }
    catch (conflict) { if (conflict.code !== "EEXIST") throw conflict; }
    pem = await readFile(filename);
  }
  try {
    const privateKey = createPrivateKey(pem);
    if (privateKey.asymmetricKeyType !== "ed25519") throw new Error("Invalid source adapter signing key type");
    return { privateKey, publicKey: createPublicKey(privateKey) };
  } finally { pem.fill(0); }
}

async function localKeys(directory, activeIssuers, createIfMissing) {
  return Object.fromEntries(await Promise.all(activeIssuers.map(async issuerId => [issuerId, await loadLocalKey(directory, issuerId, createIfMissing)])));
}

const encodeKey = key => key.export({ type: "spki", format: "der" }).toString("base64url");
const decodeKey = value => createPublicKey({ key: Buffer.from(value, "base64url"), type: "spki", format: "der" });

async function retainMetadata(filename, value) {
  const bytes = JSON.stringify(value, null, 2) + "\n";
  try { await publishOnce(filename, bytes); }
  catch (error) {
    if (error.code !== "EEXIST") throw error;
    if (await readFile(filename, "utf8") !== bytes) throw new Error("Existing adapter metadata differs");
  }
}

async function publishFixtures(store, keys, versions, activeIssuers) {
  for (const [version, synthetic] of versions.entries()) {
    for (const issuerId of activeIssuers) {
      const { privateKey } = keys[issuerId];
      const records = synthetic.records[issuerId].map(row => signRecord({ issuerId, keyVersion: 1, ...row }, privateKey));
      const feed = createFeed({ issuerId, keyVersion: 1, feedVersion: version + 1, records, ...synthetic.coverage }, privateKey);
      const existing = await store.read(issuerId, feed.feedVersion);
      if (!existing) await store.append(feed);
      else if (existing.signature !== feed.signature) throw new Error("Stored feed differs from the requested fixture seed");
    }
  }
}

const v3StoreAt = (root, publicKeys) => createFeedStore(join(root, "v3"), publicKeys, (feed, key) => verifyOracleV3Feed(feed, null, key));

function publisherCredential(name, forbidden) {
  const token = process.env[name];
  if (!/^[A-Za-z0-9._~-]{32,256}$/.test(token ?? "") || forbidden.includes(token)) {
    throw new Error("A separate local publication credential is required");
  }
  return [["publisher", Buffer.from(token)]];
}

async function bankListener({ root, tokens, port, memoryProfile }) {
  const keys = await localKeys(join(root, "keys"), ["S-D"], false);
  const registry = JSON.parse(await readFile(join(root, "issuer-registry.json"), "utf8"));
  if (!Array.isArray(registry) || registry.length !== 1 || registry[0].issuerId !== "S-D" ||
      registry[0].ed25519PublicKey !== encodeKey(keys["S-D"].publicKey)) throw new Error("Provision the dedicated Bank issuer key and registry");
  const store = v3StoreAt(root, { "S-D": keys["S-D"].publicKey });
  const subjects = publisherCredential("ORACLE_PAYMENT_PUBLISHER_TOKEN", [...Object.values(tokens), process.env.ORACLE_REGISTRY_API_TOKEN]);
  const { withDevLiteBankPaymentPeer } = await import("../../../scripts/dev-lite-gateway.mjs");
  const { payment } = createDevLiteV3Publishers({ store, keys, registry, withDevLitePeer: withDevLiteBankPaymentPeer, memoryProfile });
  const listener = await listenAdapters({ v3Store: store, receiptKeys: keys, ports: { "S-D": port }, tokens, activeIssuers: ["S-D"],
    paymentPublication: { subjects, publish: payment }, memoryProfile });
  console.info(JSON.stringify({ mode: "bank", urls: listener.urls, memoryProfile: memoryProfile.id, writeMemoryFloorMiB: memoryProfile.writeMemoryFloorMiB, memory: process.memoryUsage() }));
  process.once("SIGINT", () => void listener.close());
  process.once("SIGTERM", () => void listener.close());
}

async function main() {
  const memoryProfile = resolveMemoryProfileFromEnv();
  const options = Object.fromEntries(["root", "mirror-from", "through-version", "seed", "dataset", "r1-only", "port-his", "port-regulator", "port-receipt", "port-payment"]
    .map(name => [name, { type: "string" }]));
  options["r1-only"] = { type: "boolean" };
  options["serve-existing"] = { type: "boolean" };
  options["publish-medical"] = { type: "boolean" };
  options.v3 = { type: "boolean" };
  options["v3-payment"] = { type: "boolean" };
  const { values } = parseArgs({ options });
  const mirrorFrom = values["mirror-from"] ? resolve(values["mirror-from"]) : null;
  const defaultRoot = fileURLToPath(new URL("../../../data/dev-lite/source-adapters/", import.meta.url));
  const root = resolve(values.root ?? (mirrorFrom ? join(defaultRoot, "mirror") : defaultRoot));
  if (mirrorFrom && root === mirrorFrom) throw new Error("Mirror requires a separate state directory");
  const throughVersion = Number(values["through-version"] ?? Number.MAX_SAFE_INTEGER);
  if ((values["through-version"] && !mirrorFrom) || !validVersion(throughVersion)) throw new Error("A mirror version cap must be a positive integer");
  const seed = Number(values.seed ?? 42);
  const activeIssuers = values["r1-only"] ? issuerIds.filter(id => id !== "S-D") : issuerIds;
  const retained = values["serve-existing"];
  if (retained && (!values.root || values.seed || values.dataset)) throw new Error("Retained feeds require an explicit root and no fixture seed or dataset");
  if (values["publish-medical"] && (!retained || mirrorFrom || !values["r1-only"])) {
    throw new Error("Medical publication requires retained direct R1 sources");
  }
  if (values.dataset && (mirrorFrom || values.seed || !values.root || !values["r1-only"])) {
    throw new Error("A supplied R1 dataset requires an explicit root and --r1-only without --seed or --mirror-from");
  }
  if (values.v3 && (!values["r1-only"] || !retained)) throw new Error("Parallel v3 feeds require retained R1 sources");
  if (values["v3-payment"]) {
    if (!values.root || Object.keys(values).some(name => !["root", "port-payment", "v3-payment"].includes(name))) {
      throw new Error("The Bank listener requires its own explicit root and optional payment port");
    }
    const port = Number(values["port-payment"] ?? 3414);
    if (!Number.isSafeInteger(port) || port < 1 || port > 65535) throw new Error("Invalid Bank listener port");
    const tokens = Object.fromEntries(oracleIds.map(id => [id, process.env[`ORACLE_ADAPTER_TOKEN_${id.toUpperCase()}`]]));
    return bankListener({ root, tokens, port, memoryProfile });
  }
  const versions = mirrorFrom || retained ? null : values.dataset ? JSON.parse(await readFile(resolve(values.dataset), "utf8")).versions : fixture(seed).versions;
  if (!mirrorFrom && !retained && (!Array.isArray(versions) || !versions.length || versions.some(row =>
    !row.coverage || activeIssuers.some(id => !Array.isArray(row.records?.[id]))))) throw new Error("Invalid source dataset shape");
  const tokens = Object.fromEntries(oracleIds.map(id => [id, process.env[`ORACLE_ADAPTER_TOKEN_${id.toUpperCase()}`]]));
  credentials(tokens);
  const firstPort = mirrorFrom ? 3421 : 3411;
  const portOptions = ["port-his", "port-regulator", "port-receipt", "port-payment"];
  const ports = Object.fromEntries(activeIssuers.map((id, index) => [id, Number(values[portOptions[index]] ?? firstPort + index)]));
  if (Object.values(ports).some(port => !Number.isSafeInteger(port) || port < 1 || port > 65535) || new Set(Object.values(ports)).size !== activeIssuers.length) {
    throw new Error("Select distinct listener ports");
  }

  const keys = await localKeys(join(root, "keys"), activeIssuers, !retained);
  const registry = mirrorFrom || retained ? JSON.parse(await readFile(join(mirrorFrom ?? root, "issuer-registry.json"), "utf8")) :
    activeIssuers.map(issuerId => ({ issuerId, ...issuers[issuerId], keyVersion: 1, ed25519PublicKey: encodeKey(keys[issuerId].publicKey),
      validFrom: "2026-11-01T00:00:00.000Z", validUntil: "2030-01-01T00:00:00.000Z", status: "ACTIVE" }));
  const publicKeys = Object.fromEntries(registry.map(row => [row.issuerId, decodeKey(row.ed25519PublicKey)]));
  const store = createFeedStore(root, publicKeys);
  const retrievalKeys = Object.fromEntries(activeIssuers.map(id => [id, encodeKey(keys[id].publicKey)]));
  if (retained) {
    const previousKeys = JSON.parse(await readFile(join(root, "retrieval-keys.json"), "utf8"));
    if (activeIssuers.some(id => previousKeys[id] !== retrievalKeys[id] ||
        (!mirrorFrom && encodeKey(publicKeys[id]) !== retrievalKeys[id]))) throw new Error("Retained adapter key identity differs");
  } else {
    await retainMetadata(join(root, "issuer-registry.json"), registry);
    await retainMetadata(join(root, "retrieval-keys.json"), retrievalKeys);
  }

  const source = mirrorFrom ? createFeedStore(mirrorFrom, publicKeys) : null;
  const v3Store = values.v3 ? v3StoreAt(root, publicKeys) : undefined;
  const v3Source = mirrorFrom && v3Store ? v3StoreAt(mirrorFrom, publicKeys) : undefined;
  if (v3Source) await mirrorFeeds(v3Source, v3Store, activeIssuers, throughVersion);
  if (source) {
    if (values["through-version"] && (await Promise.all(activeIssuers.map(id => store.latestVersion(id)))).some(version => version > throughVersion)) {
      throw new Error("A stale mirror needs a new directory when the existing copy already exceeded the requested cap");
    }
    await mirrorFeeds(source, store, activeIssuers, throughVersion);
  } else if (!retained) await publishFixtures(store, keys, versions, activeIssuers);

  let publication;
  let v3Publication;
  if (values["publish-medical"]) {
    const subjects = publisherCredential("ORACLE_REGISTRY_API_TOKEN", Object.values(tokens));
    const { withDevLitePeer } = await import("../../../scripts/dev-lite-gateway.mjs");
    publication = { subjects, publish: createDevLiteMedicalPublisher({ store, keys, withDevLitePeer, memoryProfile }) };
    if (v3Store) {
      const { medical } = createDevLiteV3Publishers({ store: v3Store, legacyStore: store, keys, registry, withDevLitePeer, memoryProfile });
      v3Publication = { subjects, publish: medical };
    }
  }
  const listener = await listenAdapters({ store, v3Store, receiptKeys: keys, ports, tokens, activeIssuers, publication, v3Publication, memoryProfile });
  console.info(JSON.stringify({ mode: source ? "mirror" : "direct", urls: listener.urls, memoryProfile: memoryProfile.id, writeMemoryFloorMiB: memoryProfile.writeMemoryFloorMiB, memory: process.memoryUsage() }));
  let stopping = false;
  let timer;
  const refreshDelay = retained ? 1_000 : 15_000;
  const refresh = async () => {
    try {
      await mirrorFeeds(source, store, activeIssuers, throughVersion);
      if (v3Source) await mirrorFeeds(v3Source, v3Store, activeIssuers, throughVersion);
    }
    catch { console.warn("Source adapter mirror refresh failed"); }
    if (!stopping) timer = setTimeout(refresh, refreshDelay);
  };
  if (source) timer = setTimeout(refresh, refreshDelay);
  const close = () => {
    if (stopping) return;
    stopping = true;
    clearTimeout(timer);
    void listener.close();
  };
  process.once("SIGINT", close);
  process.once("SIGTERM", close);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
