/**
 * Authoritative ledger & browser-recovery reconciliation helpers.
 * Mappings strictly follow apps/web/lib/fabric/types.ts and saved-action.ts.
 * Fail-safe: API or peer read failures throw loudly instead of returning empty state.
 */

import { createHash } from "node:crypto";

const MEMBER_ID_PATTERN = /^BI-[0-9A-HJKMNP-TV-Z]{8}$/;
const MEMBER_CONFUSABLE = { O: "0", I: "1", L: "1" };

export function parseBdtToPoisha(rawValue) {
  if (typeof rawValue !== "string") {
    throw new Error(`Expected BDT string amount, got ${typeof rawValue}.`);
  }
  let normalized = rawValue.trim().replace(/^BDT\s+/i, "").trim();
  if (!normalized) {
    throw new Error("Empty BDT amount.");
  }
  const [whole = ""] = normalized.split(".");
  if (whole.includes(",")) {
    if (!/^\d{1,3}(,\d{3})+$/.test(whole) && !/^\d{1,2}(,\d{2})*,\d{3}$/.test(whole)) {
      throw new Error(`Invalid BDT digit grouping in "${rawValue}".`);
    }
    normalized = normalized.replaceAll(",", "");
  }
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(normalized);
  if (!match) {
    throw new Error(`Invalid BDT amount "${rawValue}".`);
  }
  const minor = BigInt(match[1]) * 100n + BigInt((match[2] ?? "").padEnd(2, "0"));
  if (minor > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new Error(`BDT amount out of safe integer poisha range: "${rawValue}".`);
  }
  return Number(minor);
}

export function extractPayableFromStatementText(text) {
  const source = String(text ?? "");
  const matches = [...source.matchAll(/\bPayable\s+(?:BDT\s*)?([0-9][0-9,]*(?:\.[0-9]{1,2})?)\b/gi)];
  if (matches.length === 0) {
    throw new Error(`Could not extract Payable amount from reimbursement statement: ${source}`);
  }
  const firstPoisha = parseBdtToPoisha(matches[0][1]);
  for (let i = 1; i < matches.length; i++) {
    const candidatePoisha = parseBdtToPoisha(matches[i][1]);
    if (candidatePoisha !== firstPoisha) {
      throw new Error(
        `Multiple conflicting Payable amounts found in reimbursement statement: "${matches[0][1]}" (${firstPoisha}) vs "${matches[i][1]}" (${candidatePoisha}).`,
      );
    }
  }
  return { rawAmount: matches[0][1], poisha: firstPoisha };
}

export function verifyPayableStatementAmount(statementText, expectedPayableBdt) {
  const expectedPoisha = parseBdtToPoisha(expectedPayableBdt);
  const { rawAmount, poisha: actualPoisha } = extractPayableFromStatementText(statementText);
  if (actualPoisha !== expectedPoisha) {
    throw new Error(
      `Reimbursement statement Payable mismatch: expected ${expectedPayableBdt} (${expectedPoisha} poisha), found "${rawAmount}" (${actualPoisha} poisha).`,
    );
  }
  return { actualPoisha, expectedPoisha, rawAmount };
}

export function sha256Hex(input) {
  return createHash("sha256").update(input).digest("hex");
}

export function canonicalProtocolInput(domain, ...values) {
  return [
    domain,
    ...values.map((raw) => {
      const value = String(raw);
      return `${Buffer.byteLength(value, "utf8")}:${value}`;
    }),
  ].join("|");
}

export function normalizeMemberReference(text) {
  const compact = String(text ?? "").trim().replace(/[\s_]+/g, "").toUpperCase();
  const match = /^BI-?([0-9A-Z]{8})$/.exec(compact);
  if (!match) return String(text ?? "").trim();
  const candidate = `BI-${match[1].replace(/[OIL]/g, (ch) => MEMBER_CONFUSABLE[ch])}`;
  return MEMBER_ID_PATTERN.test(candidate) ? candidate : String(text ?? "").trim();
}

export function computePatientReferenceHash(memberId) {
  return sha256Hex(normalizeMemberReference(memberId));
}

export function computeMedicalEpisodeId(hospitalId, episodeReference) {
  const refHash = sha256Hex(String(episodeReference).trim());
  return sha256Hex(canonicalProtocolInput("fabric-medical-episode-v1", hospitalId, refHash));
}

export function isOracleFinalized(oracle) {
  if (!oracle) return false;
  return Boolean(oracle.finalizedAt) || ["CONSENSUS", "FAILED"].includes(oracle.status ?? "");
}

export function reconcileFinancialAction({
  committedStatus = null,
  savedActionState = null,
  hasSavedAction = false,
  pendingPremiumIntent = false,
  expectedFinalStatuses = [],
  pendingStatuses = ["PENDING", "PROCESSING", "PAYMENT_FAILED", "BOUNCED"],
} = {}) {
  if (committedStatus && expectedFinalStatuses.includes(committedStatus)) {
    return {
      action: "SKIP_ALREADY_COMMITTED",
      reason: `Ledger record already holds terminal status ${committedStatus}.`,
    };
  }
  if (pendingPremiumIntent) {
    return {
      action: "RECOVER_SAVED_PAYMENT",
      reason: "Browser localStorage holds an unresolved pending premium payment intent.",
    };
  }
  if (hasSavedAction || savedActionState !== null) {
    if (savedActionState === "PENDING" || savedActionState === undefined || savedActionState === null) {
      return {
        action: "RECOVER_SAVED_ACTION",
        reason: `Browser localStorage holds an unresolved workflow action (${savedActionState ?? "UNSET"}).`,
      };
    }
    if (["INVALID", "REJECTED", "NOT_SUBMITTED"].includes(savedActionState)) {
      return {
        action: "CLEAR_FAILED_SAVED_ACTION",
        reason: `Previous saved workflow action failed (${savedActionState}); clear before retrying.`,
      };
    }
    return {
      action: "ABORT_CONFLICT",
      reason: `Unexpected savedActionState "${savedActionState}" in browser storage.`,
    };
  }
  if (committedStatus && pendingStatuses.includes(committedStatus)) {
    return {
      action: "ABORT_CONFLICT",
      reason: `Ledger record holds unresolved/conflicting status ${committedStatus}; inspect before acting.`,
    };
  }
  return {
    action: "PROCEED",
    reason: "No prior commitment, unresolved payment intent, or pending saved action found.",
  };
}

export function reconcileClaimStep(claim, oracle = null) {
  if (!claim || !claim.status) return "START_FROM_INTAKE";
  const currentOracle =
    oracle && (oracle.claimVersion === undefined || oracle.claimVersion === claim.version) ? oracle : null;

  switch (claim.status) {
    case "SUBMITTED":
    case "APPEAL_SUBMITTED":
      if (currentOracle) {
        if (currentOracle.status === "PENDING") return "WAIT_ORACLE_PENDING";
        if (currentOracle.status === "WAITING_PAYMENT") return "CONFIRM_BANK_PATIENT_PAYMENT";
        if (currentOracle.status === "CONSENSUS" || currentOracle.status === "FAILED") return "ORACLE_DECIDED";
      }
      return "UPLOAD_EVIDENCE_OR_CONFIRM_RECEIPT";
    case "ORACLE_PENDING":
      if (currentOracle?.status === "WAITING_PAYMENT") return "CONFIRM_BANK_PATIENT_PAYMENT";
      if (currentOracle?.status === "CONSENSUS" || currentOracle?.status === "FAILED") return "ORACLE_DECIDED";
      return "WAIT_ORACLE_PENDING";
    case "ORACLE_FAILED":
    case "MEDICAL_REVIEW_REQUIRED":
      return "PREPARE_AUDITOR_PANEL";
    case "MEDICAL_REVIEW_PREPARING":
      return "COMPLETE_AUDITOR_PREP_AND_OPEN_VOTING";
    case "UNDER_REVIEW":
      return "COMPLETE_AUDITOR_VOTING";
    case "MEDICAL_AUDIT_PENDING":
      return "AWAIT_AUDIT_RESOLUTION";
    case "APPROVED":
      return "AUTHORIZE_SETTLEMENT";
    case "SETTLEMENT_AUTHORIZED":
      return "CONFIRM_BANK_SETTLEMENT";
    case "SETTLED":
      return "ALREADY_SETTLED";
    case "REJECTED":
      return "ALREADY_REJECTED";
    case "NO_PAYABLE_AMOUNT":
      return "NO_PAYABLE_AMOUNT";
    default:
      return "INSPECT_MANUAL";
  }
}

export function reconcileCustomerOnboarding({
  customerRow = null,
  bankAccounts = [],
  bankLinks = [],
  policies = [],
  targetPackageId = "HLT-DGN-2026",
} = {}) {
  if (!customerRow) {
    return { nextStep: "SIGNUP", memberId: null, status: "ABSENT" };
  }
  if (customerRow.status === "PENDING_KYC") {
    return { nextStep: "APPROVE_KYC", memberId: customerRow.memberId, status: "PENDING_KYC" };
  }
  if (customerRow.status !== "ACTIVE") {
    return { nextStep: "BLOCKED", memberId: customerRow.memberId, status: customerRow.status };
  }
  const hasVerifiedBank = bankAccounts.some(
    (acct) => (!acct.ownerId || acct.ownerId === customerRow.memberId) && acct.status === "VERIFIED",
  );
  if (!hasVerifiedBank) {
    const pendingLink = bankLinks.find(
      (link) => (!link.ownerId || link.ownerId === customerRow.memberId) && link.status === "PENDING",
    );
    if (pendingLink) {
      return {
        nextStep: "WAIT_BANK_VERIFY",
        memberId: customerRow.memberId,
        linkId: pendingLink.id,
        status: "ACTIVE",
      };
    }
    return { nextStep: "REQUEST_BANK_LINK", memberId: customerRow.memberId, status: "ACTIVE" };
  }
  const policy = policies.find(
    (p) => (!p.policyholderId || p.policyholderId === customerRow.memberId) && p.packageId === targetPackageId,
  );
  if (!policy) {
    return { nextStep: "ACQUIRE_POLICY", memberId: customerRow.memberId, status: "ACTIVE" };
  }
  if (policy.status === "PENDING_PAYMENT") {
    return {
      nextStep: "PAY_FIRST_PREMIUM",
      memberId: customerRow.memberId,
      policyId: policy.id,
      status: "PENDING_PAYMENT",
    };
  }
  if (policy.status === "ACTIVE") {
    return {
      nextStep: "DONE",
      memberId: customerRow.memberId,
      policyId: policy.id,
      status: "ACTIVE",
    };
  }
  return {
    nextStep: "INSPECT_POLICY",
    memberId: customerRow.memberId,
    policyId: policy.id,
    status: policy.status,
  };
}

export async function assertApiJsonOk(resp, label) {
  if (!resp.ok()) {
    const text = await resp.text().catch(() => "");
    throw new Error(`${label} failed with HTTP ${resp.status()}: ${text || "(empty body)"}`);
  }
  try {
    return await resp.json();
  } catch (err) {
    throw new Error(`${label} returned invalid JSON: ${err.message}`);
  }
}

export async function readCustomersStrict(page) {
  const resp = await page.request.get("/api/insurer/customers");
  const body = await assertApiJsonOk(resp, "GET /api/insurer/customers");
  if (!Array.isArray(body.customers)) {
    throw new Error("GET /api/insurer/customers did not return a customers array.");
  }
  return body.customers;
}

export async function readBankCenterStrict(page) {
  const resp = await page.request.get("/api/banking/premium-center");
  return assertApiJsonOk(resp, "GET /api/banking/premium-center");
}

export async function readCustomerProfileStrict(page) {
  const resp = await page.request.get("/api/customer/profile");
  const body = await assertApiJsonOk(resp, "GET /api/customer/profile");
  if (!body.customer) {
    throw new Error("GET /api/customer/profile omitted customer object.");
  }
  return body.customer;
}

export async function readMedicalReviewStrict(page, claimId) {
  const resp = await page.request.get(`/api/medical/review?claim=${encodeURIComponent(claimId)}`);
  return assertApiJsonOk(resp, `GET /api/medical/review (${claimId})`);
}

export async function readSettlementTimelineStrict(page, settlementId) {
  const resp = await page.request.get(`/api/medical/settlement?settlement=${encodeURIComponent(settlementId)}`);
  return assertApiJsonOk(resp, `GET /api/medical/settlement (${settlementId})`);
}

export async function readMedicalIntakeStrict(page) {
  const resp = await page.request.get("/api/medical/intake");
  const body = await assertApiJsonOk(resp, "GET /api/medical/intake");
  if (!Array.isArray(body.episodes)) {
    throw new Error("GET /api/medical/intake did not return an episodes array.");
  }
  return body;
}

export async function readEvidenceReferencesStrict(page) {
  const resp = await page.request.get("/api/ledger/evidence");
  const body = await assertApiJsonOk(resp, "GET /api/ledger/evidence");
  if (!Array.isArray(body.result)) {
    throw new Error("GET /api/ledger/evidence did not return a result array.");
  }
  return body.result;
}

export async function readBrowserRecoveryState(page) {
  return page.evaluate(() => {
    let savedAction = null;
    let savedActionKey = null;
    let pendingPremiumIntent = null;
    let pendingPremiumKey = null;
    for (let i = 0; i < window.localStorage.length; i++) {
      const k = window.localStorage.key(i);
      if (!k) continue;
      if (k.startsWith("fabric-workflow-action-")) {
        savedActionKey = k;
        try {
          savedAction = JSON.parse(window.localStorage.getItem(k) || "null");
        } catch {
          savedAction = { state: "CORRUPT" };
        }
      } else if (k.startsWith("block-insure:premium-intent")) {
        pendingPremiumKey = k;
        try {
          pendingPremiumIntent = JSON.parse(window.localStorage.getItem(k) || "null");
        } catch {
          pendingPremiumIntent = { parseError: true };
        }
      }
    }
    return {
      savedActionKey,
      savedAction,
      hasSavedAction: Boolean(savedActionKey),
      savedActionState: savedAction ? (savedAction.state ?? null) : null,
      pendingPremiumKey,
      hasPendingPremiumIntent: Boolean(pendingPremiumIntent),
    };
  });
}

/**
 * Direct Fabric peer reads (lazy-loaded).
 * Only "does not exist" maps to null; transport/peer errors propagate loudly.
 */
export async function readClaimFromPeer(claimId) {
  const { withDevLitePeer } = await import("../../dev-lite-gateway.mjs");
  return withDevLitePeer("insurer", async ({ contract }) => {
    try {
      const bytes = await contract.evaluateTransaction("ReadClaim", claimId);
      return JSON.parse(Buffer.from(bytes).toString("utf8"));
    } catch (err) {
      if (/does not exist|not found/i.test(err?.message ?? "")) {
        return null;
      }
      throw err;
    }
  });
}

export async function readPolicyFromPeer(policyId) {
  const { withDevLitePeer } = await import("../../dev-lite-gateway.mjs");
  return withDevLitePeer("insurer", async ({ contract }) => {
    try {
      const bytes = await contract.evaluateTransaction("ReadPolicy", policyId);
      return JSON.parse(Buffer.from(bytes).toString("utf8"));
    } catch (err) {
      if (/does not exist|not found/i.test(err?.message ?? "")) {
        return null;
      }
      throw err;
    }
  });
}

export async function listEpisodesFromPeer() {
  const { withDevLitePeer } = await import("../../dev-lite-gateway.mjs");
  return withDevLitePeer("insurer", async ({ contract }) => {
    const bytes = await contract.evaluateTransaction("ListMedicalEpisodes");
    return JSON.parse(Buffer.from(bytes).toString("utf8"));
  });
}
