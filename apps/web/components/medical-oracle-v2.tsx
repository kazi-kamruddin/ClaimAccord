"use client";

import { useState, type FormEvent } from "react";
import { StatusBadge } from "@/components/status-badge";
import type { MedicalReviewCommand, MedicalReviewView } from "@/lib/fabric/medical-review";
import { OracleExplanation } from "./oracle-explanation";
import { formatEnumLabel } from "@/lib/ui/labels";
import { bdtToMinor } from "@/lib/workflows/forms";

const factLabels: Record<string, string> = {
  invoiceIssued: "Hospital invoice", licenceActiveOnServiceDate: "License on service date",
  serviceAccredited: "Service accreditation", tariffBand: "Regulator tariff", receiptConsistent: "Receipt consistency", paymentOccurred: "Independent payment",
};
function formatOracleToken(value: string) {
  const words = value.replaceAll("_", " ").trim().toLowerCase();
  return words ? `${words.charAt(0).toUpperCase()}${words.slice(1)}` : "";
}
const decisionLabels = { AUTO_APPROVE: "Automatic approval", PANEL_REVIEW: "Panel review", INTEGRITY_FAIL: "Evidence integrity issue · Panel review", REQUEST_EVIDENCE: "Awaiting independent payment evidence" };
const evidenceTime = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Dhaka", year: "numeric", month: "short", day: "numeric",
  hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
});

export function MedicalOracleV2({ view, isClaimant, busy, onAction }: {
  view: MedicalReviewView; isClaimant: boolean; busy: boolean; onAction: (command: MedicalReviewCommand) => void;
}) {
  const [formError, setFormError] = useState("");
  if (!view.oracleV2) return null;
  const request = view.oracle;
  const evidenceDeadline = request?.evidenceDeadline;
  const evidenceOpen = request?.status === "WAITING_PAYMENT" || request?.status === "PENDING";
  let decisionLabel: string | undefined = request?.decision ? decisionLabels[request.decision] : undefined;
  let badgeStatus = request?.decision ?? request?.finalizationCode ?? request?.status ?? "ORACLE_PENDING";
  if (request?.status === "WAITING_PAYMENT") {
    decisionLabel = decisionLabels.REQUEST_EVIDENCE;
    badgeStatus = "WAITING_PAYMENT";
  }
  if (request?.finalizationCode === "V3_PREDICATE_MISMATCH") {
    decisionLabel = "Signed evidence content mismatch · Panel review";
    badgeStatus = "V3_PREDICATE_MISMATCH";
  }
  let factVector: { facts: Record<string, { status: string; integrity?: string }>; tariffBand: string; receiptCheck: string; modelAdvice?: string; riskScoreUnits?: number; thresholdUnits?: number } | undefined;
  if (request?.factVectorJSON) {
    try { factVector = JSON.parse(request.factVectorJSON); } catch { /* Ledger details remain unavailable. */ }
  }
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setFormError("");
    if (!view.facts) return;
    const fields = new FormData(event.currentTarget);
    let amountMinor: number;
    try {
      amountMinor = bdtToMinor(String(fields.get("amountBdt") ?? ""));
    } catch (failure) {
      setFormError(failure instanceof Error ? failure.message : "Enter a valid bill amount in BDT.");
      return;
    }
    onAction({ action: "recordReceiptSummary", claimId: view.claim.id, summary: {
      evidenceId: String(fields.get("evidenceId")), invoiceNumber: String(fields.get("invoiceNumber")).trim(),
      amountMinor, serviceDate: view.facts.serviceDate, hospitalId: view.claim.hospitalId,
      ...(view.sourcePublisher ? {} : { derivedFrom: String(fields.get("derivedFrom")).trim() }),
    } });
  };
  const waitingForReceipt = (!request || request.claimVersion !== view.claim.version) && isClaimant && view.documents.length > 0 && view.facts?.service === "DIAGNOSTIC" &&
    ["SUBMITTED", "APPEAL_SUBMITTED"].includes(view.claim.status);
  return <>
    {request && <section className="medicalSubpanel oracleDecisionPanel" aria-label="Oracle evidence decision">
      <div className="reviewSummaryRow">
        <h3>Oracle evidence decision</h3>
        <StatusBadge status={badgeStatus} label={decisionLabel} />
      </div>
      {evidenceOpen && evidenceDeadline && Number.isFinite(Date.parse(evidenceDeadline)) &&
        <p>Payment evidence deadline · <time dateTime={evidenceDeadline}>{evidenceTime.format(new Date(evidenceDeadline))} Dhaka time</time></p>}
      {factVector && <dl className="planFacts">
        {Object.entries(factVector.facts).map(([name, fact]) => <div key={name}><dt>{factLabels[name] ?? name}</dt>
          <dd>{formatOracleToken(fact.status)}{fact.integrity ? ` · ${formatOracleToken(fact.integrity)}` : ""}</dd></div>)}
        <div><dt>Tariff band</dt><dd>{formatOracleToken(factVector.tariffBand)}</dd></div>
        <div><dt>Receipt comparison</dt><dd>{formatOracleToken(factVector.receiptCheck)}</dd></div>
        {factVector.modelAdvice && <div><dt>Model advice</dt><dd>{formatOracleToken(factVector.modelAdvice)}</dd></div>}
        {factVector.riskScoreUnits !== undefined && <div><dt>Model risk</dt><dd className="tabular-nums">{(factVector.riskScoreUnits / 10_000_000).toFixed(2)}%</dd></div>}
      </dl>}
      {request.finalizedAt && <OracleExplanation requestId={request.id} />}
      {evidenceOpen && (view.readAt ?? 0) > Date.parse(request.revealDeadline) &&
        <button type="button" className="secondary button" disabled={busy} aria-busy={busy} onClick={() => onAction({ action: "oracleTimeout", requestId: request.id })}>Close timed-out Oracle request</button>}
    </section>}
    {waitingForReceipt && <section className="medicalSubpanel receiptConfirmationPanel">
      <h3>Confirm receipt details</h3>
      <form onSubmit={submit} className="workflowForm">
        <label>Receipt evidence<select name="evidenceId" disabled={busy} required>
          {view.documents.map(doc => <option value={doc.id} key={doc.id}>{formatEnumLabel(doc.documentType)} · {doc.id}</option>)}
        </select></label>
        <label>Invoice or receipt number<input name="invoiceNumber" maxLength={64} disabled={busy} spellCheck={false} autoComplete="off" required /></label>
        <label>Bill amount (BDT)<input type="text" name="amountBdt" inputMode="decimal" placeholder="e.g. 85,000.00" disabled={busy} spellCheck={false} autoComplete="off" required /></label>
        {!view.sourcePublisher && <label>Hospital source record ID<input name="derivedFrom" maxLength={128} disabled={busy} spellCheck={false} autoComplete="off" required /></label>}
        {formError && <p className="formError" role="alert">{formError}</p>}
        <button type="submit" className="primary button" disabled={busy} aria-busy={busy}>Confirm receipt details</button>
      </form>
    </section>}
  </>;
}
