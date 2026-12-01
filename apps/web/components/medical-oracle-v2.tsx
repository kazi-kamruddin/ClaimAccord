"use client";

import type { FormEvent } from "react";
import type { MedicalReviewCommand, MedicalReviewView } from "@/lib/fabric/medical-review";
import { OracleExplanation } from "./oracle-explanation";

const factLabels: Record<string, string> = {
  invoiceIssued: "Hospital invoice", licenceActiveOnServiceDate: "Licence on service date",
  serviceAccredited: "Service accreditation", tariffBand: "Regulator tariff", receiptConsistent: "Receipt consistency", paymentOccurred: "Independent payment",
};
const decisionLabels = { AUTO_APPROVE: "Automatic approval", PANEL_REVIEW: "Panel review", INTEGRITY_FAIL: "Evidence integrity issue · Panel review", REQUEST_EVIDENCE: "Awaiting independent payment evidence" };
const evidenceTime = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Dhaka", year: "numeric", month: "short", day: "numeric",
  hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
});

export function MedicalOracleV2({ view, isClaimant, busy, onAction }: {
  view: MedicalReviewView; isClaimant: boolean; busy: boolean; onAction: (command: MedicalReviewCommand) => void;
}) {
  if (!view.oracleV2) return null;
  const request = view.oracle;
  const evidenceDeadline = request?.evidenceDeadline;
  const evidenceOpen = request?.status === "WAITING_PAYMENT" || request?.status === "PENDING";
  let decision = request?.decision ? decisionLabels[request.decision] : request?.finalizationCode || "Awaiting Oracle results";
  if (request?.status === "WAITING_PAYMENT") decision = decisionLabels.REQUEST_EVIDENCE;
  if (request?.finalizationCode === "V3_PREDICATE_MISMATCH") decision = "Signed evidence content mismatch · Panel review";
  let factVector: { facts: Record<string, { status: string; integrity?: string }>; tariffBand: string; receiptCheck: string; modelAdvice?: string; riskScoreUnits?: number; thresholdUnits?: number } | undefined;
  if (request?.factVectorJSON) {
    try { factVector = JSON.parse(request.factVectorJSON); } catch { /* Ledger details remain unavailable. */ }
  }
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!view.facts) return;
    const fields = new FormData(event.currentTarget);
    onAction({ action: "recordReceiptSummary", claimId: view.claim.id, summary: {
      evidenceId: String(fields.get("evidenceId")), invoiceNumber: String(fields.get("invoiceNumber")).trim(),
      amountMinor: Number(fields.get("amountMinor")), serviceDate: view.facts.serviceDate, hospitalId: view.claim.hospitalId,
      ...(view.sourcePublisher ? {} : { derivedFrom: String(fields.get("derivedFrom")).trim() }),
    } });
  };
  const waitingForReceipt = (!request || request.claimVersion !== view.claim.version) && isClaimant && view.documents.length > 0 && view.facts?.service === "DIAGNOSTIC" &&
    ["SUBMITTED", "APPEAL_SUBMITTED"].includes(view.claim.status);
  return <>
    {request && <section className="medicalSubpanel oracleDecisionPanel" aria-label="Oracle evidence decision">
      <h3>Oracle evidence decision</h3>
      <p>{decision}</p>
      {evidenceOpen && evidenceDeadline && Number.isFinite(Date.parse(evidenceDeadline)) &&
        <p>Payment evidence deadline · <time dateTime={evidenceDeadline}>{evidenceTime.format(new Date(evidenceDeadline))} Dhaka time</time></p>}
      {factVector && <dl className="planFacts">
        {Object.entries(factVector.facts).map(([name, fact]) => <div key={name}><dt>{factLabels[name] ?? name}</dt>
          <dd>{fact.status.replaceAll("_", " ")}{fact.integrity ? ` · ${fact.integrity.replaceAll("_", " ")}` : ""}</dd></div>)}
        <div><dt>Tariff band</dt><dd>{factVector.tariffBand.replaceAll("_", " ")}</dd></div>
        <div><dt>Receipt comparison</dt><dd>{factVector.receiptCheck}</dd></div>
        {factVector.modelAdvice && <div><dt>Model advice</dt><dd>{factVector.modelAdvice}</dd></div>}
        {factVector.riskScoreUnits !== undefined && <div><dt>Model risk</dt><dd>{(factVector.riskScoreUnits / 10_000_000).toFixed(2)}%</dd></div>}
      </dl>}
      {request.finalizedAt && <OracleExplanation requestId={request.id} />}
      {evidenceOpen && (view.readAt ?? 0) > Date.parse(request.revealDeadline) &&
        <button type="button" className="secondary button" disabled={busy} onClick={() => onAction({ action: "oracleTimeout", requestId: request.id })}>Close timed-out Oracle request</button>}
    </section>}
    {waitingForReceipt && <section className="medicalSubpanel receiptConfirmationPanel">
      <h3>Confirm receipt details</h3>
      <form onSubmit={submit} className="workflowForm">
        <label>Receipt evidence<select name="evidenceId" required>
          {view.documents.map(doc => <option value={doc.id} key={doc.id}>{doc.documentType} · {doc.id}</option>)}
        </select></label>
        <label>Invoice or receipt number<input name="invoiceNumber" maxLength={64} required /></label>
        <label>Bill amount in poisha<input type="number" name="amountMinor" min="1" step="1" required /></label>
        {!view.sourcePublisher && <label>Hospital source record ID<input name="derivedFrom" maxLength={128} required /></label>}
        <button type="submit" className="secondary button" disabled={busy}>Save private receipt summary</button>
      </form>
    </section>}
  </>;
}
