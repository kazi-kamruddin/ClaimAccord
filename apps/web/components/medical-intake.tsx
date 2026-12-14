"use client";

import { useState } from "react";
import { StatusBadge } from "@/components/status-badge";
import { EmptyState } from "@/components/ui/surfaces";
import type { MedicalEpisode, MedicalPreparation, MedicalQuote } from "@/lib/fabric/medical";
import type { Claim, Policy } from "@/lib/fabric/types";
import type { WorkflowCommand } from "@/lib/workflows/commands";
import type { PreparedWorkflow } from "@/components/guided-workflow-form";
import { formatBdt } from "@/lib/money";
import { formatDateTimeDhaka, formatEnumLabel } from "@/lib/ui/labels";

type Intake = { episodes: MedicalEpisode[]; policies?: Policy[]; claims?: Claim[] };
type CustomerMatch = { memberId: string; fullName: string; dateOfBirth: string };
const money = formatBdt;

async function json<T>(url: string, command?: WorkflowCommand): Promise<T> {
  const response = await fetch(url, command ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(command) } : { cache: "no-store" });
  const data = await response.json();
  if (!response.ok) throw new Error(data.message || "The ledger operation could not be completed.");
  return data as T;
}

export function MedicalIntake({ insurer, customerMatching = false, onAssociation }: {
  insurer: boolean;
  customerMatching?: boolean;
  onAssociation: (prepared: PreparedWorkflow) => void;
}) {
  const [intake, setIntake] = useState<Intake | null>(null);
  const [matches, setMatches] = useState<Partial<Record<string, CustomerMatch | null>>>({});
  const [showVerified, setShowVerified] = useState(false);
  const [episodeId, setEpisodeId] = useState("");
  const [policyId, setPolicyId] = useState("");
  const [draft, setDraft] = useState<{ quote: MedicalQuote; receipt: MedicalPreparation | null; deadlineSoon: boolean }>();
  const [draftId, setDraftId] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const episode = intake?.episodes.find(row => row.id === episodeId);
  const existing = intake?.claims?.find(claim => claim.episodeId === episodeId);
  const correction = Boolean(existing && episode && existing.status !== "SETTLED" &&
    (episode.revision > (existing.episodeRevision ?? 0) || episode.associationVersion !== existing.medicalAssociationVersion));

  function resetDraft() { setDraft(undefined); setDraftId(""); }

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setStatus("");
    setError("");
    try { await action(); } catch (failure) {
      setError(failure instanceof Error ? failure.message : "The action could not be completed.");
    } finally { setBusy(false); }
  }

  async function prepare() {
    if (!episode) return;
    const revision = episode.revision;
    const id = draftId || "medical-" + crypto.randomUUID();
    setDraftId(id);
    const query = new URLSearchParams({ revision: String(revision), ...(existing ? { claim: existing.id } : { policy: policyId, episode: episode.id }) });
    const { quote } = await json<{ quote: MedicalQuote }>("/api/medical/intake?" + query);
    const receipt = existing ? null : (await json<{ result: MedicalPreparation }>("/api/workflows", {
      operation: "prepareMedicalClaim", id, policyId, episodeId: episode.id, revision,
    })).result;
    const deadlineSoon = receipt !== null &&
      Date.parse(quote.filingDeadline + "T23:59:59+06:00") - Date.parse(receipt.preparedAt) < 2 * 86_400_000;
    setDraft({ quote, receipt, deadlineSoon });
  }

  async function reviewAssociation(row: MedicalEpisode, selectionTime: number) {
    let match = matches[row.id];
    if (customerMatching && match === undefined) {
      try {
        const query = new URLSearchParams({ patientReferenceHash: row.patientReferenceHash });
        ({ match } = await json<{ match: CustomerMatch | null }>("/api/insurer/customers?" + query));
        setMatches(current => ({ ...current, [row.id]: match }));
      } catch {
        setError("The customer lookup is unavailable. You can still enter the member ID manually.");
      }
    }
    onAssociation({ revision: selectionTime, command: {
      operation: "verifyMedicalAssociation", episodeId: row.id, revision: row.revision,
      beneficiaryId: row.beneficiaryId || match?.memberId,
      // Only the digest of this note reaches the ledger; the operator may edit it.
      ...(match ? { decisionBasis: `Member ID ${match.memberId} on the Hospital intake matches the approved customer record` } : {}),
    } });
  }

  async function submit() {
    if (!episode || !draft) return;
    const statementHash = draft.quote.statementHash;
    const command: WorkflowCommand = existing
      ? { operation: "acceptMedicalCorrection", id: existing.id, revision: episode.revision, statementHash }
      : { operation: "submitMedicalClaim", id: draft.receipt!.id, policyId, episodeId: episode.id, revision: episode.revision, statementHash };
    const { result } = await json<{ result: Claim }>("/api/workflows", command);
    setStatus("Claim " + result.id + ", version " + result.version + " submitted. " +
      (draft.quote.evidenceRequired ? "Upload the required invoice with this claim ID." : "You can attach supporting evidence if needed."));
    setIntake(current => current ? { ...current, claims: [...(current.claims ?? []).filter(claim => claim.id !== result.id), result] } : current);
    resetDraft();
  }

  // Pending episodes are the Insurer's work; verified ones stay available on request.
  const episodes = intake?.episodes ?? [];
  const pendingCount = episodes.filter(row => row.associationStatus !== "VERIFIED").length;
  const settledCount = episodes.length - pendingCount;
  const queue = episodes.filter(row => showVerified || row.associationStatus !== "VERIFIED");

  return <article className="workCard guidedCard medicalIntakeCard">
    <h2>{insurer ? "Episode association queue" : "Your medical episodes"}</h2>
    <div className="medicalButtonGroup">
      <button type="button" className="secondary button" disabled={busy} aria-busy={busy} onClick={() => run(async () => {
        setIntake(await json<Intake>("/api/medical/intake")); setMatches({}); resetDraft();
      })}>Refresh episodes</button>
    </div>
    {intake && insurer && <p className="cardNote">{pendingCount} episode{pendingCount === 1 ? "" : "s"} awaiting association{settledCount ? ` · ${settledCount} already verified` : ""}.{settledCount > 0 && <> <button type="button" className="secondary button" onClick={() => setShowVerified(value => !value)}>{showVerified ? "Hide verified" : "Show verified"}</button></>}</p>}
    {intake && insurer && (queue.length === 0 ? <EmptyState>No hospital episodes are awaiting association.</EmptyState> : <div className="queueList" style={{ marginTop: 14 }}>{queue.map(row => <div className="queueItem" key={row.id}>
      <div>
        <div className="queueTitle">
          <strong>{row.hospitalId} · {formatEnumLabel(row.service)} · {row.serviceDate || "Service date not recorded"}</strong>
          <StatusBadge status={row.associationStatus} />
        </div>
        <small className="monoWrap">Patient reference fingerprint: {row.patientReferenceHash}</small>
        {matches[row.id] && <p>Suggested match: <strong>{matches[row.id]?.fullName}</strong> · Member ID <code className="monoWrap">{matches[row.id]?.memberId}</code> · Date of birth {matches[row.id]?.dateOfBirth}</p>}
        {matches[row.id] === null && <p>No customer match was found. Check the member ID against the card.</p>}
      </div>
      <button type="button" className="secondary button" disabled={busy} aria-busy={busy} onClick={event => void run(() => reviewAssociation(row, event.timeStamp))}>{row.associationStatus === "VERIFIED" ? "Review association" : "Resolve association"}</button>
    </div>)}</div>)}
    {intake && !insurer && <div className="guidedForm" style={{ marginTop: 14 }}>
      <label>Medical policy<select disabled={busy} value={policyId} onChange={event => { setPolicyId(event.target.value); resetDraft(); }}>
        <option value="">Choose a policy</option>
        {intake.policies?.map(policy => <option key={policy.id} value={policy.id}>{policy.id} · {formatEnumLabel(policy.status)} · paid through {policy.paidThroughDate || "no paid days"}</option>)}
      </select></label>
      <label>Verified episode<select disabled={busy} value={episodeId} onChange={event => { setEpisodeId(event.target.value); resetDraft(); }}>
        <option value="">Choose an episode</option>
        {intake.episodes.map(row => <option key={row.id} value={row.id}>{row.hospitalId} · {formatEnumLabel(row.service)} · {row.serviceDate || "service date not recorded"}</option>)}
      </select></label>
      {!intake.episodes.length && <EmptyState className="wideField">No verified episodes are available yet. The insurer can check an outstanding association.</EmptyState>}
      {episode && <div className="wideField medicalSubpanel">
        <div className="reviewSummaryRow">
          <span>Revision {episode.revision} · {formatEnumLabel(episode.service)} · <span className="tabular-nums">{money(episode.billMinor)}</span> · {episode.admissionDate} to {episode.dischargeDate}</span>
          {existing && <><span>Claim <code>{existing.id}</code> · v{existing.version}</span> <StatusBadge status={existing.status} /></>}
        </div>
        {!episode.serviceDate && <p className="evidenceWarning">The hospital has not recorded a service date for this stay. Contact the hospital to update the intake record before filing.</p>}
        {(!existing || correction) && <div className="medicalButtonGroup">
          <button type="button" className="secondary button" disabled={busy || (!existing && !policyId) || !episode.serviceDate} aria-busy={busy} onClick={() => run(prepare)}>{correction ? "Review corrected reimbursement" : "Prepare claim and calculate reimbursement"}</button>
        </div>}
      </div>}
      {draft && <div className="wideField medicalSubpanel reimbursementPanel">
        <h3>Insurer reimbursement statement</h3>
        <p className="tabular-nums">Billed {money(draft.quote.billedMinor)} · Eligible {money(draft.quote.eligibleMinor)} · Deductible {money(draft.quote.deductibleMinor)} · Insurer share {money(draft.quote.insurerShareMinor)} · Remaining cover {money(draft.quote.remainingCoverMinor)}.</p>
        <p className="tabular-nums"><strong>Payable {money(draft.quote.payableMinor)}</strong></p>
        <p className="cardNote">Filing deadline {draft.quote.filingDeadline} (Bangladesh Standard Time). Preparation does not extend it.</p>
        {!correction && draft.deadlineSoon && <p className="formError" role="alert">The filing deadline is within two days. Submit before it closes.</p>}
        {draft.receipt && <p>Preparation receipt <code>{draft.receipt.id}</code> recorded {formatDateTimeDhaka(draft.receipt.preparedAt)}.</p>}
        <div className="medicalButtonGroup">
          <button type="button" className="primary button" disabled={busy || (!correction && draft.quote.payableMinor <= 0)} aria-busy={busy} onClick={() => run(submit)}>{correction ? "Reconfirm this correction" : "Accept statement and submit claim"}</button>
        </div>
      </div>}
    </div>}
    {status && <p className="statusSuccess" role="status">{status}</p>}
    {error && <p className="formError" role="alert">{error}</p>}
  </article>;
}
