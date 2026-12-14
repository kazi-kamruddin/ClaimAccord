import type { ReactNode } from "react";
import { BadgeFrame } from "./ui/surfaces";

export type StatusTone = "approved" | "pending" | "rejected" | "oracle" | "neutral";

const APPROVED_STATES = new Set([
  "SETTLED",
  "CONFIRMED",
  "APPROVED",
  "FINALIZED",
  "PUBLISHED",
  "ACTIVE",
  "VALID",
  "DELIVERED",
  "SUCCESS",
  "HEALTHY",
  "CONNECTED",
  "READY",
  "VERIFIED",
  "COMPLETED",
  "PAID",
  "OVERTURNED",
  "EXACT_CONSENSUS",
  "APPROVE",
  "LOW",
]);

const PENDING_STATES = new Set([
  "PENDING",
  "PENDING_KYC",
  "PENDING_PAYMENT",
  "PENDING_RECONCILIATION",
  "PENDING_REVIEW",
  "REVIEW",
  "OPEN",
  "PROCESSING",
  "PROPOSED",
  "SUBMITTED",
  "APPEAL_SUBMITTED",
  "UNDER_REVIEW",
  "PREPARING",
  "MEDICAL_REVIEW_PREPARING",
  "MEDICAL_REVIEW_REQUIRED",
  "MEDICAL_AUDIT_PENDING",
  "REQUEST_EVIDENCE",
  "WAITING_PAYMENT",
  "NEGATIVE_RESULT",
  "HELD",
  "MODEL_HELD",
  "DUE",
  "RETRY",
  "FUNDING_REQUIRED",
  "PAYMENT_READY",
  "AUTHORIZED",
  "SETTLEMENT_AUTHORIZED",
  "FALLBACK_REQUIRED",
  "DEGRADED",
  "WARNING",
  "GRACE",
  "DRAFT",
  "UPHELD",
  "MEDIUM",
  "INCONCLUSIVE",
  // Chaincode status for "the Oracles did not auto-approve". The agreed Oracle
  // decision (panel review or integrity issue) routes the claim onwards, so it
  // is not a terminal failure. The ledger value is kept for compatibility.
  "ORACLE_FAILED",
]);

const REJECTED_STATES = new Set([
  "REJECTED",
  "REJECT",
  "INVALID",
  "BOUNCED",
  "RETIRED",
  "VOID",
  "VOIDED",
  "CONFLICT",
  "TIMEOUT",
  "TIMED_OUT",
  "ESCALATED_TIMEOUT",
  "V3_PREDICATE_MISMATCH",
  "FAILED",
  "PAYMENT_FAILED",
  "ACCESS_FAILED",
  "PROCEDURAL_FAILURE",
  "UNHEALTHY",
  "DISCONNECTED",
  "UNREADY",
  "LAPSED",
  "CANCELLED",
  "EXPIRED",
  "REVOKED",
  "EXHAUSTED",
  "SUSPENDED",
  "ENDED",
  "BLACKLISTED",
  "NO_PAYABLE_AMOUNT",
  "DISABLED",
  "HIGH",
  "NOT_SUBMITTED",
]);

const ORACLE_STATES = new Set([
  "ORACLE",
  "ORACLE_PENDING",
  "HOSPITAL_VERIFIED",
  "COMMITTED",
  "REVEALED",
  "AGREEMENT",
  "CONSENSUS",
  "SOURCE_BOUND",
  "DISMISSED",
  "SUBSTANTIATED",
]);

export function resolveStatusTone(status: string, explicitTone?: StatusTone): StatusTone {
  if (explicitTone) return explicitTone;
  const key = status.trim().toUpperCase().replace(/[\s-]+/g, "_");
  if (APPROVED_STATES.has(key)) return "approved";
  if (REJECTED_STATES.has(key)) return "rejected";
  if (ORACLE_STATES.has(key)) return "oracle";
  if (PENDING_STATES.has(key)) return "pending";
  return "neutral";
}

function StatusGlyph({ tone }: { tone: StatusTone }): ReactNode {
  if (tone === "approved") {
    return (
      <svg aria-hidden="true" className="statusGlyph" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
        <path d="M2.5 6.2 5 8.6 9.6 3.5" />
      </svg>
    );
  }
  if (tone === "rejected") {
    return (
      <svg aria-hidden="true" className="statusGlyph" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
        <path d="M3.2 3.2 8.8 8.8M8.8 3.2 3.2 8.8" />
      </svg>
    );
  }
  if (tone === "oracle") {
    return (
      <svg aria-hidden="true" className="statusGlyph" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5">
        <polygon points="6,1.5 10.5,6 6,10.5 1.5,6" />
      </svg>
    );
  }
  if (tone === "pending") {
    return (
      <svg aria-hidden="true" className="statusGlyph" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
        <circle cx="6" cy="6" r="4.3" />
        <path d="M6 3.7v2.4l1.6 1" />
      </svg>
    );
  }
  return (
    <svg aria-hidden="true" className="statusGlyph" viewBox="0 0 12 12" fill="currentColor">
      <circle cx="6" cy="6" r="2.5" />
    </svg>
  );
}

export function StatusBadge({
  status,
  label,
  tone,
  className = "",
}: {
  status: string;
  label?: string;
  tone?: StatusTone;
  className?: string;
}) {
  const resolvedTone = resolveStatusTone(status, tone);
  const statusSlug = status.trim().toLowerCase().replace(/[^a-z0-9]+/g, "_");
  const labels: Record<string, string> = {
    active: "Active",
    approve: "Approved",
    approved: "Approved",
    settled: "Settled",
    confirmed: "Confirmed",
    finalized: "Finalized",
    published: "Published",
    verified: "Verified",
    proposed: "Proposed",
    superseded: "Superseded",
    paid: "Paid",
    submitted: "Submitted",
    pending: "Pending",
    pending_payment: "Pending payment",
    pending_kyc: "Pending verification",
    pending_review: "Pending review",
    pending_reconciliation: "Pending reconciliation",
    under_review: "Under review",
    preparing: "Preparing review",
    medical_review_preparing: "Preparing review",
    medical_review_required: "Review required",
    medical_audit_pending: "Held for random audit sampling",
    hospital_verified: "Hospital verified",
    oracle_pending: "Verification pending",
    appeal_submitted: "Appeal submitted",
    settlement_authorized: "Settlement authorized",
    authorized: "Authorized",
    funding_required: "Funding required",
    payment_ready: "Ready for payout",
    payment_failed: "Payment failed",
    timed_out: "Timed out",
    bounced: "Returned",
    reject: "Rejected",
    rejected: "Rejected",
    lapsed: "Lapsed",
    cancelled: "Canceled",
    canceled: "Canceled",
    expired: "Expired",
    revoked: "Revoked",
    overturned: "Overturned",
    upheld: "Upheld",
    exact_consensus: "Oracle quorum agreed",
    negative_result: "Oracle quorum referred for review",
    conflict: "Oracle results differed",
    timeout: "Oracle verification timed out",
    escalated_timeout: "Claim escalated after Oracle timeout",
    model_held: "Model on hold",
    oracle_failed: "Oracle did not auto-approve",
    request_evidence: "Awaiting independent payment evidence",
    waiting_payment: "Awaiting independent payment evidence",
    v3_predicate_mismatch: "Signed evidence content mismatch",
    procedural_failure: "Procedural timeout",
    held: "Held: panel capacity",
  };
  const rawFallback = status.replaceAll("_", " ").trim();
  const formattedFallback = rawFallback
    ? `${rawFallback[0].toUpperCase()}${rawFallback.slice(1).toLowerCase()}`
    : "";
  const display = label ?? labels[statusSlug] ?? formattedFallback;
  return (
    <BadgeFrame className={`status status-${resolvedTone} status-${statusSlug} ${className}`.trim()}>
      <StatusGlyph tone={resolvedTone} />
      <span>{display}</span>
    </BadgeFrame>
  );
}
