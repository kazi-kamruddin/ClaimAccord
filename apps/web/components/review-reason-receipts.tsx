"use client";

import { useState } from "react";
import { StatusBadge } from "@/components/status-badge";
import { formatActorLabel } from "@/lib/ui/labels";

export type ReasonAttempt = { reviewId: string; round: number; attemptId: string; decisionId: string };
type Draft = Pick<ReasonAttempt, "reviewId" | "round" | "attemptId"> & { text: string; evidenceRefs: string[] };
type ReasonReceipt = { decisionId: string; auditorId: string; text: string | null; evidenceRefs: string[]; matchesLedgerHash: boolean };

async function postReason(body: { action: "draft" } & Draft | { action: "bind" } & ReasonAttempt) {
  const response = await fetch("/api/medical/review/reason", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error((await response.json()).message);
}

export const saveReviewReason = (draft: Draft) => postReason({ action: "draft", ...draft });
export const bindReviewReason = (attempt: ReasonAttempt) => postReason({ action: "bind", ...attempt });

export function ReviewReasonReceipts({ reviewId }: { reviewId: string }) {
  const [receipts, setReceipts] = useState<ReasonReceipt[]>();
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  async function load() {
    setLoading(true);
    setError("");
    try {
      const response = await fetch("/api/medical/review/reason?" + new URLSearchParams({ reviewId }), { cache: "no-store" });
      const result = await response.json();
      if (!response.ok) throw new Error(result.message);
      setReceipts(result.receipts);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Review reasons are unavailable.");
    } finally {
      setLoading(false);
    }
  }
  return <div className="medicalSubpanel reasonReceiptsPanel">
    <button type="button" className="secondary button" disabled={loading} aria-busy={loading} onClick={() => void load()}>{loading ? "Loading auditor reasons…" : "Load auditor reasons"}</button>
    <p className="cardNote">Decision notes are encrypted in storage and verified against the recorded digest.</p>
    {error && <p className="formError" role="alert">{error}</p>}
    {receipts?.length ? <ul>{receipts.map(receipt => <li key={receipt.decisionId}>
      <div className="reviewSummaryRow">
        <strong>{formatActorLabel(receipt.auditorId)}</strong>
        <StatusBadge status={receipt.matchesLedgerHash ? "VERIFIED" : "INVALID"} label={receipt.matchesLedgerHash ? "Verified against ledger" : "Hash mismatch"} />
      </div>
      {receipt.text ? <p>{receipt.text}</p> : <p className="evidenceWarning">The stored reason could not be verified.</p>}
      {receipt.evidenceRefs.length > 0 && <p>Referenced evidence {receipt.evidenceRefs.join(", ")}</p>}
    </li>)}</ul> : receipts && <p className="cardNote">No bound reasons are available for this round.</p>}
  </div>;
}
