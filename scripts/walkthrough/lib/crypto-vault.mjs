import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";

/**
 * Atomic file-backed vault for cryptographic client secrets that must never be
 * lost between browser state generation and transaction submission:
 * - block-insure:panel-vote-v1:<subjectId>:<reviewId>:<round> -> { reveal, commitment }
 * - block-insure:audit-share:<organization>:<periodId> -> 64-char hex share
 *
 * Stored ONLY under git-ignored <runDir>/vault/secrets.json (0o600), NEVER in state.json or logs.
 */
export class CryptoVault {
  constructor(runDir) {
    this.vaultDir = path.join(runDir, "vault");
    this.filePath = path.join(this.vaultDir, "secrets.json");
    mkdirSync(this.vaultDir, { recursive: true });
    if (existsSync(this.filePath)) {
      const parsed = JSON.parse(readFileSync(this.filePath, "utf8"));
      this.data = {
        schemaVersion: 1,
        sealedBallots: { ...(parsed?.sealedBallots ?? {}) },
        auditShares: { ...(parsed?.auditShares ?? {}) },
      };
    } else {
      this.data = { schemaVersion: 1, sealedBallots: {}, auditShares: {} };
    }
  }

  saveAtomic() {
    mkdirSync(this.vaultDir, { recursive: true });
    const tmpPath = `${this.filePath}.tmp.${process.pid}`;
    writeFileSync(tmpPath, `${JSON.stringify(this.data, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
    renameSync(tmpPath, this.filePath);
  }

  saveSealedBallot(ballotKey, packet) {
    if (!ballotKey || !packet?.commitment || packet?.reveal?.action !== "revealVote") {
      throw new Error(`Invalid sealed ballot packet for vault key "${ballotKey}".`);
    }
    this.data.sealedBallots[ballotKey] = structuredClone(packet);
    this.saveAtomic();
  }

  getSealedBallot(ballotKey) {
    return this.data.sealedBallots[ballotKey] ? structuredClone(this.data.sealedBallots[ballotKey]) : null;
  }

  saveAuditShare(storageKey, shareHex) {
    if (!storageKey || !/^[a-f0-9]{64}$/i.test(String(shareHex ?? ""))) {
      throw new Error(`Invalid audit share hex for vault key "${storageKey}".`);
    }
    this.data.auditShares[storageKey] = String(shareHex).toLowerCase();
    this.saveAtomic();
  }

  getAuditShare(storageKey) {
    return this.data.auditShares[storageKey] ?? null;
  }
}

export function auditShareStorageKey(organization, periodId) {
  return `block-insure:audit-share:${organization}:${String(periodId).trim()}`;
}

export function sealedBallotStorageKey(subjectId, reviewId, round) {
  return `block-insure:panel-vote-v1:${subjectId}:${reviewId}:${round}`;
}

/**
 * Generates or loads a CSPRNG audit seed share, persists it atomically to disk FIRST,
 * and writes it into page.localStorage before Commit seed share runs.
 */
export async function prepareAuditSeedShare(vault, page, { organization, periodId }) {
  const storageKey = auditShareStorageKey(organization, periodId);
  let share = vault.getAuditShare(storageKey);
  if (!share) {
    const existing = await page.evaluate((k) => window.localStorage.getItem(k), storageKey);
    share = existing && /^[a-f0-9]{64}$/i.test(existing) ? existing.toLowerCase() : randomBytes(32).toString("hex");
    vault.saveAuditShare(storageKey, share);
  }
  await page.evaluate(
    ([k, val]) => {
      window.localStorage.setItem(k, val);
    },
    [storageKey, share],
  );
  return { storageKey, share };
}

/**
 * Ensures the vaulted audit share is present in page.localStorage before Reveal seed share runs.
 */
export async function hydrateAuditSeedShare(vault, page, { organization, periodId }) {
  const storageKey = auditShareStorageKey(organization, periodId);
  const inBrowser = await page.evaluate((k) => window.localStorage.getItem(k), storageKey);
  if (inBrowser && /^[a-f0-9]{64}$/i.test(inBrowser)) {
    if (!vault.getAuditShare(storageKey)) {
      vault.saveAuditShare(storageKey, inBrowser);
    }
    return inBrowser;
  }
  const saved = vault.getAuditShare(storageKey);
  if (!saved) {
    throw new Error(`Missing audit share "${storageKey}" in both browser localStorage and CryptoVault.`);
  }
  await page.evaluate(
    ([k, val]) => {
      window.localStorage.setItem(k, val);
    },
    [storageKey, saved],
  );
  return saved;
}

/**
 * Intercepts outgoing POST /api/medical/review { action: "commitVote" } requests BEFORE network transmission,
 * persists the browser-generated { reveal, commitment } packet to CryptoVault AND saves storageState,
 * and ONLY THEN allows route.continue(). Aborts the request if persistence or validation fails.
 */
export async function installCommitVoteVaultGuard(vault, browserManager, roleKey, page, { ballotKey }) {
  let guardError = null;
  const pattern = "**/api/medical/review";
  const handler = async (route) => {
    const request = route.request();
    if (request.method() !== "POST") {
      return route.continue();
    }
    let body = null;
    try {
      body = request.postDataJSON();
    } catch {
      return route.continue();
    }
    if (!body || body.action !== "commitVote") {
      return route.continue();
    }
    try {
      const rawPacket = await page.evaluate((k) => window.localStorage.getItem(k), ballotKey);
      const packet = rawPacket ? JSON.parse(rawPacket) : null;
      if (!packet || packet.commitment !== body.commitment || packet.reveal?.action !== "revealVote") {
        throw new Error(`Missing or mismatched sealed ballot packet for ${ballotKey} before commitVote.`);
      }
      vault.saveSealedBallot(ballotKey, packet);
      if (browserManager && roleKey) {
        await browserManager.saveStorage(roleKey);
      }
      await route.continue();
    } catch (err) {
      guardError = err instanceof Error ? err : new Error(String(err));
      await route.abort("failed").catch(() => undefined);
    }
  };

  await page.route(pattern, handler);
  return {
    getError: () => guardError,
    uninstall: async () => {
      await page.unroute(pattern, handler).catch(() => undefined);
    },
  };
}

/**
 * Verifies or restores the sealed ballot packet in browser localStorage prior to Reveal sealed ballot.
 */
export async function hydrateSealedBallot(vault, page, { ballotKey, expectedCommitment }) {
  const rawBrowser = await page.evaluate((k) => window.localStorage.getItem(k), ballotKey);
  if (rawBrowser) {
    try {
      const parsed = JSON.parse(rawBrowser);
      if (!expectedCommitment || parsed?.commitment === expectedCommitment) {
        if (!vault.getSealedBallot(ballotKey)) {
          vault.saveSealedBallot(ballotKey, parsed);
        }
        return parsed;
      }
    } catch {
      // Fall through to restore from vault
    }
  }
  const saved = vault.getSealedBallot(ballotKey);
  if (!saved) {
    throw new Error(`Missing sealed ballot "${ballotKey}" in both browser localStorage and CryptoVault.`);
  }
  if (expectedCommitment && saved.commitment !== expectedCommitment) {
    throw new Error(
      `Vaulted sealed ballot commitment mismatch for "${ballotKey}": vault=${saved.commitment}, ledger=${expectedCommitment}`,
    );
  }
  await page.evaluate(
    ([k, serialized]) => {
      window.localStorage.setItem(k, serialized);
    },
    [ballotKey, JSON.stringify(saved)],
  );
  return saved;
}
