"use client";

import { useEffect, useState } from "react";
import { StatusBadge } from "@/components/status-badge";
import { MedicalTimeline } from "@/components/medical-timeline";
import { MedicalRevisionProof } from "@/components/medical-revision-proof";
import type { ReceiptEpisodeFacts } from "@/components/receipt-review";
import { bindReviewReason, ReviewReasonReceipts, saveReviewReason, type ReasonAttempt } from "@/components/review-reason-receipts";
import { sha256Hex } from "@/lib/evidence/browser-crypto";
import { medicalReasonLabels, medicalReleaseAvailableAt, medicalReviewCommand, readMedicalAppealWindow, type MedicalReviewCommand, type MedicalReviewView } from "@/lib/fabric/medical-review";
import { canonicalProtocolInput } from "@/lib/fabric/canonical-protocol";
import { MedicalOracleV2 } from "./medical-oracle-v2";
import type { MedicalQuote } from "@/lib/fabric/medical";
import { formatBdt } from "@/lib/money";
import { researchFindings } from "@/lib/fabric/research-finding";
import { formatActorLabel, formatDateTimeDhaka, formatEnumLabel } from "@/lib/ui/labels";

const later = (hours: number) => new Date(Date.now() + hours * 3_600_000).toISOString();
const id = (prefix: string) => prefix + "-" + crypto.randomUUID();
const textHash = (text: string) => sha256Hex(new TextEncoder().encode(text));
const fileHash = async (file: File | null) => file ? sha256Hex(new Uint8Array(await file.arrayBuffer())) : "";
type ReasonCode = keyof typeof medicalReasonLabels;

export function MedicalReview({ role, onEvidence, investigationEnabled = false }: {
  role: "insurerAdmin" | "policyholder" | "auditor";
  investigationEnabled?: boolean;
  onEvidence: (evidenceId: string, grantId: string, facts: ReceiptEpisodeFacts) => void;
}) {
  const [claimId, setClaimId] = useState("");
  const [view, setView] = useState<MedicalReviewView>();
  const [retireReason, setRetireReason] = useState("");
  const [duplicateExplanation, setDuplicateExplanation] = useState("");
  const [clarificationText, setClarificationText] = useState("");
  const [appealText, setAppealText] = useState("");
  const [voteReasonText, setVoteReasonText] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [mode, setMode] = useState<"ANSWER" | "UNAVAILABLE" | "MATERIAL">("ANSWER");
  const [reason, setReason] = useState<ReasonCode>("TERMS_AND_EVIDENCE_SUPPORT");
  const [reasonEvidence, setReasonEvidence] = useState<string[]>([]);
  const [reasonAttempt, setReasonAttempt] = useState<ReasonAttempt>();
  const [decisionId, setDecisionId] = useState("");
  const [revision, setRevision] = useState("");
  const [quote, setQuote] = useState<MedicalQuote>();
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [finding, setFinding] = useState<keyof typeof researchFindings>("INCONCLUSIVE");
  const [findingBasis, setFindingBasis] = useState("");
  const review = view?.review;
  const facts = view?.facts;
  const sealed = review?.ballotVersion === "panel-vote-v1";
  const revealReady = sealed && ((review.commitmentsCast ?? 0) === review.assignedAuditorIds.length ||
    (view?.readAt ?? 0) >= Date.parse(review.commitDeadline ?? ""));
  const ballotKey = `block-insure:panel-vote-v1:${view?.viewerSubjectId}:${review?.id}:${review?.round}`;
  const clarification = view?.clarification;
  const preparing = review?.status === "PREPARING";
  const approveVotes = view?.decisions.filter(decision => decision.outcome === "APPROVE").length ?? 0;
  const rejectVotes = view?.decisions.filter(decision => decision.outcome === "REJECT").length ?? 0;
  const appealWindow = review?.status === "REJECTED" ? readMedicalAppealWindow(view?.ledgerTime, review.closedAt, review.appealEligibleUntil) : null;
  const newDeadlinesOnLedger = view?.activeTimingProfile !== undefined;
  const prepareBy = () => newDeadlinesOnLedger ? "" : later(48);
  const voteDeadline = () => newDeadlinesOnLedger ? "" : later(24);
  const pinnedObject = view?.certificate ?? review ?? view?.oracle;
  const timingProfile = pinnedObject ? pinnedObject.timingProfile ?? "REAL" : view?.activeTimingProfile;
  const escalationEligibleAt = Date.parse(view?.escalationEligibleAt ?? "");
  const oraclePendingClaimId = view?.oracle?.status === "PENDING" ? view.claim.id : undefined;

  useEffect(() => {
    const claim = oraclePendingClaimId;
    if (!claim || busy) return;
    const url = "/api/medical/review?" + new URLSearchParams({ claim });
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      try {
        const response = await fetch(url, { cache: "no-store", signal: controller.signal });
        if (response.ok) {
          const next = await response.json() as MedicalReviewView;
          if (!controller.signal.aborted) setView(next);
          if (next.oracle?.status !== "PENDING" || (next.readAt ?? 0) > Date.parse(next.oracle.revealDeadline)) return;
        }
      } catch {
        // Keep the last successful ledger read when the next poll fails.
      }
      if (!controller.signal.aborted) timer = setTimeout(refresh, 5_000);
    }
    timer = setTimeout(refresh, 5_000);
    return () => { controller.abort(); clearTimeout(timer); };
  }, [oraclePendingClaimId, busy]);

  async function load() {
    const response = await fetch("/api/medical/review?" + new URLSearchParams({ claim: claimId.trim() }), { cache: "no-store" });
    const body = await response.json();
    if (!response.ok) { setView(undefined); throw new Error(body.message); }
    setView(body);
  }

  async function work(callback: () => Promise<void>) {
    setBusy(true);
    setStatus("");
    setError("");
    try { await callback(); } catch (failure) { setError(failure instanceof Error ? failure.message : "Refresh the case and try again."); }
    finally { setBusy(false); }
  }

  async function send(command: MedicalReviewCommand, afterCommit?: () => Promise<void>) {
    const response = await fetch("/api/medical/review", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(command) });
    const body = await response.json();
    if (!response.ok) throw new Error(body.message);
    if (afterCommit) await afterCommit();
    setRetireReason("");
    setDuplicateExplanation("");
    setClarificationText("");
    setAppealText("");
    setVoteReasonText("");
    setFile(null); setQuote(undefined); setRevision(""); setDecisionId("");
    await load();
    setStatus("Action confirmed.");
  }

  async function castReasonedVote() {
    if (!review || !view) return;
    const decisionId = id("decision");
    const text = voteReasonText.trim();
    const vote = { action: "vote" as const, reviewId: review.id, decisionId,
      outcome: reason === "TERMS_AND_EVIDENCE_SUPPORT" ? "APPROVE" as const : "REJECT" as const,
      reasonCode: reason, reasonHash: await textHash(text) };
    if (!view.devLite) return send(vote);
    const attempt = { reviewId: review.id, round: review.round, attemptId: decisionId, decisionId };
    await saveReviewReason({ reviewId: attempt.reviewId, round: attempt.round, attemptId: attempt.attemptId, text, evidenceRefs: reasonEvidence });
    if (sealed && view.viewerSubjectId) {
      const salt = Array.from(crypto.getRandomValues(new Uint8Array(32)), byte => byte.toString(16).padStart(2, "0")).join("");
      const boundReason = await textHash(canonicalProtocolInput("medical-reason-v1", vote.reasonCode, vote.reasonHash));
      const commitment = await textHash(canonicalProtocolInput("panel-vote-v1", review.id, review.round,
        view.claim.version, view.viewerSubjectId, vote.outcome, boundReason, salt));
      const reveal = { ...vote, action: "revealVote", round: review.round, salt } as const;
      localStorage.setItem(ballotKey, JSON.stringify({ reveal, commitment }));
      return send({ action: "commitVote", reviewId: review.id, round: review.round, commitment });
    }
    setReasonAttempt(attempt);
    await send(vote, async () => {
      try {
        await bindReviewReason(attempt);
      } catch {
        throw new Error("Vote confirmed. Retry attaching the saved reason.");
      }
      setReasonAttempt(undefined);
      setReasonEvidence([]);
    });
  }

  async function revealBallot() {
    const packet = JSON.parse(localStorage.getItem(ballotKey) ?? "null");
    const parsed = medicalReviewCommand.safeParse(packet?.reveal);
    if (!view?.viewerCommitment || packet?.commitment !== view.viewerCommitment || !parsed.success || parsed.data.action !== "revealVote") {
      throw new Error("This browser has no matching sealed ballot.");
    }
    const ballot = parsed.data;
    const attempt = { reviewId: ballot.reviewId, round: ballot.round, attemptId: ballot.decisionId, decisionId: ballot.decisionId };
    await send(ballot, async () => {
      localStorage.removeItem(ballotKey);
      setReasonAttempt(attempt);
      try { await bindReviewReason(attempt); }
      catch { throw new Error("Vote revealed. Retry attaching the saved reason."); }
      setReasonAttempt(undefined);
      setReasonEvidence([]);
    });
  }

  async function saveFinding() {
    if (!view || !findingBasis.trim()) return;
    const response = await fetch("/api/medical/investigation", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ claimId: view.claim.id, version: view.claim.version, outcome: finding, basisHash: await textHash(findingBasis.trim()) }),
    });
    const body = await response.json();
    if (!response.ok) throw new Error(body.message);
    setFindingBasis("");
    setStatus("Investigation finding recorded for this claim version.");
  }

  async function loadQuote() {
    const response = await fetch("/api/medical/review?" + new URLSearchParams({ claim: claimId.trim(), revision }), { cache: "no-store" });
    const body = await response.json();
    if (!response.ok) throw new Error(body.message);
    setQuote(body.quote);
  }

  function reservationPanel() {
    if (!view || !review) return null;
    const reserved = formatBdt(view.claim.amountMinor);
    if (view.claim.medicalReservationReleasedAt) {
      return <div className="medicalSubpanel"><p>{reserved} of reserved cover was returned to the policy on {new Date(view.claim.medicalReservationReleasedAt).toLocaleString()}. This rejection is final.</p></div>;
    }
    const availableAt = medicalReleaseAvailableAt(view.claim, review);
    const waiting = availableAt !== null && availableAt.getTime() > (view.readAt ?? 0);
    return <div className="medicalSubpanel">
      <p>{reserved} of policy cover stays reserved while an appeal or procedural recovery can still change this rejection.
        {waiting ? ` It can be returned after ${availableAt.toLocaleString()}.` : " No further appeal or recovery is available, so it can be returned now."}</p>
      {!waiting && <div className="medicalButtonGroup">
        <button type="button" className="secondary button" disabled={busy} aria-busy={busy} onClick={() => work(() => send({ action: "release", claimId: view.claim.id }))}>Return reserved cover to the policy</button>
      </div>}
    </div>;
  }

  return <article className="workCard workCardWide medicalReviewCard" id="medical-review">
    <h2>Medical review and appeal</h2>
    <p className="authorityDistinction">
      A panel decision requires three approvals or two rejections from the four assigned auditors. Offline model scores never authorize payment.
    </p>
    <form className="auditExport" onSubmit={event => { event.preventDefault(); void work(load); }}>
      <label>Medical claim ID<input value={claimId} disabled={busy} spellCheck={false} autoComplete="off" placeholder="e.g. medical-..." onChange={event => {
        setClaimId(event.target.value); setView(undefined); setQuote(undefined);
        setRetireReason(""); setDuplicateExplanation(""); setClarificationText(""); setAppealText(""); setVoteReasonText("");
        setFile(null); setReasonAttempt(undefined); setReasonEvidence([]);
        setFindingBasis(""); setFinding("INCONCLUSIVE"); setError(""); setStatus("");
      }} /></label>
      <button type="submit" className="primary button" disabled={busy || !claimId.trim()} aria-busy={busy}>Load medical case</button>
    </form>
    {view && <div className="medicalSubpanel medicalCase">
      <div className="reviewSummaryRow">
        <strong>Claim version {view.claim.version}</strong>
        <StatusBadge status={view.claim.status} />
        {timingProfile === "DEMO" && <StatusBadge status="ACCELERATED" label="Accelerated schedule" tone="oracle" />}
      </div>
      {facts ? <p>Recorded service {formatEnumLabel(facts.service)} on {facts.serviceDate} · episode revision {view.claim.episodeRevision}</p>
        : <p>Review disclosure is awaiting preparation.</p>}
      {facts?.duplicateExplanation && <p>Claimant explanation: {facts.duplicateExplanation}</p>}
      {view.r2 && role !== "auditor" && ["APPROVED", "SETTLEMENT_AUTHORIZED"].includes(view.claim.status) && !view.claim.medicalRetirementHash &&
        <details><summary>Retire an invalidated approval</summary>
          <p>Use this when the hospital revision or patient association has changed and no money was transferred.</p>
          <label>Retirement reason<input value={retireReason} disabled={busy} onChange={event => setRetireReason(event.target.value)} maxLength={500} /></label>
          <button type="button" className="secondary button" disabled={busy || !retireReason.trim()} aria-busy={busy} onClick={() => work(async () =>
            send({ action: "retire", claimId: view.claim.id, reasonHash: await textHash(retireReason.trim()) }))}>Retire approval and release cover</button>
        </details>}
      {role === "policyholder" && view.claim.medicalDuplicateReason === "CROSS_HOSPITAL_OVERLAP" &&
        !view.claim.medicalDuplicateExplanationHash && ["SUBMITTED", "ORACLE_FAILED", "MEDICAL_REVIEW_REQUIRED"].includes(view.claim.status) &&
        <details><summary>Explain overlapping care at different hospitals</summary>
          <label>Private explanation<textarea value={duplicateExplanation} disabled={busy} onChange={event => setDuplicateExplanation(event.target.value)} maxLength={1000} /></label>
          <button type="button" className="secondary button" disabled={busy || !duplicateExplanation.trim()} aria-busy={busy} onClick={() => work(() =>
            send({ action: "explainDuplicate", claimId: view.claim.id, message: duplicateExplanation.trim() }))}>Send explanation to reviewers</button>
        </details>}
      {view.certificate?.certificateVersion === 3 && <dl className="planFacts">
        <div><dt>Certificate</dt><dd>Version 3</dd></div>
        <div><dt>Decided</dt><dd>{formatDateTimeDhaka(view.certificate.decidedAt)}</dd></div>
        <div><dt>Issued</dt><dd>{formatDateTimeDhaka(view.certificate.issuedAt)}</dd></div>
        <div><dt>Review transcript</dt><dd><code>{view.certificate.reviewTranscriptHash}</code></dd></div>
        {view.certificate.samplingRecordHash && <div><dt>Sampling record</dt><dd><code>{view.certificate.samplingRecordHash}</code></dd></div>}
      </dl>}
      {view.timeline && <MedicalTimeline timeline={view.timeline} />}
      <MedicalOracleV2 view={view} isClaimant={role === "policyholder"} busy={busy} onAction={command => work(() => send(command))} />
      {Number.isFinite(escalationEligibleAt) && (view.readAt ?? 0) < escalationEligibleAt &&
        <p className="cardNote">Escalation opens at {new Date(escalationEligibleAt).toLocaleString()}.</p>}
      {view.devLite && role === "policyholder" && !review && !view.claim.medicalEscalatedAt &&
        (!newDeadlinesOnLedger || (view.readAt ?? 0) >= escalationEligibleAt) &&
        (view.oracleV2 ? ["SUBMITTED", "APPEAL_SUBMITTED", "ORACLE_PENDING", "ORACLE_FAILED", "MEDICAL_REVIEW_REQUIRED", "MEDICAL_AUDIT_PENDING"] :
          ["SUBMITTED", "APPEAL_SUBMITTED", "ORACLE_PENDING"]).includes(view.claim.status) &&
        <button type="button" className="secondary button" disabled={busy} aria-busy={busy} onClick={() => work(() => send({ action: "escalate", claimId: view.claim.id }))}>
          Escalate after processing deadline
        </button>}
      {role === "auditor" && preparing && review && view.claim.medicalEscalatedAt &&
        <button type="button" className="primary button" disabled={busy} aria-busy={busy} onClick={() => work(() => send({ action: "open", reviewId: review.id, deadline: voteDeadline() }))}>Open escalated voting</button>}
      {facts && <dl className="planFacts">
        <div><dt>Billed</dt><dd className="tabular-nums">{formatBdt(facts.quote.billedMinor)}</dd></div>
        <div><dt>Eligible</dt><dd className="tabular-nums">{formatBdt(facts.quote.eligibleMinor)}</dd></div>
        <div><dt>Deductible</dt><dd className="tabular-nums">{formatBdt(facts.quote.deductibleMinor)}</dd></div>
        <div><dt>Insurer share</dt><dd className="tabular-nums">{formatBdt(facts.quote.insurerShareMinor)}{view.issuedTerms && ` (${view.issuedTerms.insurerShareBps / 100}%)`}</dd></div>
        {view.issuedTerms && <div><dt>Service sublimit</dt><dd className="tabular-nums">{formatBdt(view.issuedTerms.sublimitMinor)}</dd></div>}
        <div><dt>Remaining cover at submission</dt><dd className="tabular-nums">{formatBdt(facts.quote.remainingCoverMinor)}</dd></div>
        <div><dt>Payable</dt><dd className="tabular-nums">{formatBdt(facts.quote.payableMinor)}</dd></div>
      </dl>}
      {role === "auditor" && <MedicalRevisionProof proof={view.revisionProof} />}
      {view.appeal && <p className="reviewSummaryRow"><span>Appeal</span> <StatusBadge status={view.appeal.status} /> <span>· Disputed decision {view.appeal.disputedDecisionId}</span></p>}
      {view.appealExplanation && <p>Appeal explanation: {view.appealExplanation}</p>}
      {review && <div className="quorumCard">
        <div className="reviewSummaryRow">
          <span>Assigned reviewers: {review.assignedAuditorIds.map(formatActorLabel).join(", ")}. Three approvals or two rejections decide the round.</span>
          <StatusBadge status={review.status} />
        </div>
        <p className="cardNote">{preparing ? "Prepare by " + formatDateTimeDhaka(review.prepareBy) : review.deadline ? "Voting deadline " + formatDateTimeDhaka(review.deadline) : "Voting has not opened"}</p>
        <div className="medicalButtonGroup">
          {sealed && preparing && role === "insurerAdmin" && !review.disclosureIssuedAt &&
            <button type="button" className="secondary button" disabled={busy} aria-busy={busy} onClick={() => work(() => send({ action: "disclose", reviewId: review.id }))}>Disclose facts to the audit panel</button>}
          {sealed && preparing && role === "auditor" && facts && view.viewerSubjectId && !review.acknowledgedAuditorIds?.includes(view.viewerSubjectId) &&
            <button type="button" className="secondary button" disabled={busy} aria-busy={busy} onClick={() => work(() => send({ action: "acknowledge", reviewId: review.id }))}>Acknowledge review facts</button>}
          {sealed && preparing && (view.readAt ?? 0) >= Date.parse(review.prepareBy ?? "") && Boolean(review.standbyAuditorIds?.length) &&
            review.assignedAuditorIds.filter(auditor => !review.acknowledgedAuditorIds?.includes(auditor) &&
              !review.replacements?.some(change => change.newAuditorId === auditor)).map(auditor =>
              <button key={auditor} type="button" className="secondary button" disabled={busy} aria-busy={busy} onClick={() => work(() => send({ action: "replace", reviewId: review.id, auditorId: auditor }))}>Replace absent {formatActorLabel(auditor)}</button>)}
          {view.oracleV2 && role !== "insurerAdmin" && ["PREPARING", "OPEN"].includes(review.status) &&
            (view.readAt ?? 0) > Date.parse((preparing ? review.prepareBy : review.deadline) ?? "") &&
            <button type="button" className="secondary button" disabled={busy} aria-busy={busy} onClick={() => work(() => send({ action: "expire", reviewId: review.id }))}>Close expired review</button>}
        </div>
        {review.status === "OPEN" ? <p>{sealed ? `Commitments ${review.commitmentsCast ?? 0} of 4. ${revealReady ? "Reveal your ballot before the voting deadline." : `Reveal opens at ${formatDateTimeDhaka(review.commitDeadline)} or after all four commitments.`}` : "Votes shown after the round closes"}</p> : <div className="quorumMeters">
          <div className="quorumMeterRow">
            <div className="quorumMeterRowHeader"><span>Approvals</span><span className="tabular-nums">{approveVotes} / 3</span></div>
            <div className="quorumTrack" aria-hidden="true">
              <div className="quorumFill quorumFill-approved" style={{ width: `${Math.min(100, Math.round((approveVotes / 3) * 100))}%` }} />
            </div>
          </div>
          <div className="quorumMeterRow">
            <div className="quorumMeterRowHeader"><span>Rejections</span><span className="tabular-nums">{rejectVotes} / 2</span></div>
            <div className="quorumTrack" aria-hidden="true">
              <div className="quorumFill quorumFill-rejected" style={{ width: `${Math.min(100, Math.round((rejectVotes / 2) * 100))}%` }} />
            </div>
          </div>
        </div>}
        {view.documents.length > 0 ? <ul style={{ marginTop: 14 }}>{view.documents.map(doc => <li key={doc.id}>
          {formatEnumLabel(doc.documentType)} · <code>{doc.id}</code>
          {preparing && role !== "auditor" && <span> · {view.checks.filter(check => check.evidenceId === doc.id).length} of 4 reviewers confirmed decryption</span>}
          {role === "auditor" && facts && view.grants.filter(grant => grant.evidenceId === doc.id && grant.status === "ACTIVE").map(grant =>
            <button key={grant.id} type="button" className="secondary button" style={{ marginLeft: 10 }} disabled={busy}
              onClick={() => onEvidence(doc.id, grant.id, { billedMinor: facts.quote.billedMinor, serviceDate: facts.serviceDate, hospital: view.hospitalName })}>Open granted evidence</button>)}
        </li>)}</ul> : <p className="cardNote" style={{ marginTop: 12 }}>No attachments. Review the structured episode and issued terms.</p>}
        {view.decisions.length > 0 && <ul>{view.decisions.map(decision => <li key={decision.id}>
          <StatusBadge status={decision.outcome} /> · {medicalReasonLabels[decision.reasonCode as ReasonCode] ?? "Reason recorded"} · <code>{decision.id}</code>
        </li>)}</ul>}
      </div>}
      {clarification && <div className="medicalSubpanel">
        <div className="reviewSummaryRow">
          <strong>Clarification</strong>
          <StatusBadge status={clarification.status} />
        </div>
        <p>{clarification.question}</p>
        <p className="cardNote">Response due {formatDateTimeDhaka(clarification.deadline)}</p>
        {clarification.answer && <p>Response: {clarification.answer}</p>}
      </div>}
      {role === "insurerAdmin" && <>
        {investigationEnabled && ["SETTLED", "REJECTED"].includes(view.claim.status) && <section className="medicalSubpanel" key={view.claim.id}>
          <h3>Investigation finding</h3>
          <label>Investigation outcome<select value={finding} disabled={busy} onChange={event => setFinding(event.target.value as keyof typeof researchFindings)}>
            {Object.entries(researchFindings).map(([code, label]) => <option key={code} value={code}>{label}</option>)}
          </select></label>
          <label>Independent investigation reference<input value={findingBasis} maxLength={200} disabled={busy} spellCheck={false} autoComplete="off" onChange={event => setFindingBasis(event.target.value)} /></label>
          <div className="medicalButtonGroup">
            <button type="button" className="primary button" disabled={busy || !findingBasis.trim()} aria-busy={busy} onClick={() => work(saveFinding)}>Record investigation finding</button>
          </div>
        </section>}
        {!review && ["ORACLE_FAILED", "MEDICAL_REVIEW_REQUIRED"].includes(view.claim.status) &&
          <div className="medicalButtonGroup"><button type="button" className="primary button" disabled={busy} aria-busy={busy} onClick={() => work(() => send({ action: "prepare", claimId: view.claim.id, reviewId: id("review"), prepareBy: prepareBy() }))}>Prepare four-auditor review</button></div>}
        {preparing && review && <>
          {!clarification && <div className="medicalSubpanel">
            <label>Clarification question and requested evidence<textarea value={clarificationText} disabled={busy} maxLength={2000} onChange={event => setClarificationText(event.target.value)} /></label>
            <div className="medicalButtonGroup">
              <button type="button" className="primary button" disabled={busy || !clarificationText.trim()} aria-busy={busy} onClick={() => work(() => send({ action: "ask", reviewId: review.id, id: id("question"),
                deadline: newDeadlinesOnLedger ? "" : new Date(Math.min(Date.parse(review.prepareBy!), Date.parse(later(24)))).toISOString(), message: clarificationText }))}>Send clarification</button>
            </div>
          </div>}
          <div className="medicalButtonGroup">
            {clarification?.status === "PENDING" && <button type="button" className="secondary button" disabled={busy} aria-busy={busy} onClick={() => work(() => send({ action: "respond", id: clarification.id, response: "EXPIRED", message: "", evidenceHash: "" }))}>Close expired clarification</button>}
            <button type="button" className="primary button" disabled={busy || clarification?.status === "PENDING"} aria-busy={busy} onClick={() => work(() => send({ action: "open", reviewId: review.id, deadline: voteDeadline() }))}>{newDeadlinesOnLedger ? "Open voting" : "Open voting for 24 hours"}</button>
          </div>
        </>}
        <div className="medicalButtonGroup">
          {review && (preparing || review.status === "OPEN") &&
            <button type="button" className="secondary button" disabled={busy} aria-busy={busy} onClick={() => work(() => send({ action: "expire", reviewId: review.id }))}>Finalize expired review</button>}
          {review && ["ACCESS_FAILED", "TIMED_OUT"].includes(review.status) && !view.claim.medicalRecoveryUsed &&
            <button type="button" className="secondary button" disabled={busy} aria-busy={busy} onClick={() => work(() => send({ action: "recover", reviewId: review.id, newId: id("review"), prepareBy: prepareBy() }))}>Use one procedural recovery</button>}
        {review?.status === "PROCEDURAL_FAILURE" &&
          <button type="button" className="secondary button" disabled={busy} aria-busy={busy} onClick={() => work(() => send({ action: "recover", reviewId: review.id, newId: id("review"), prepareBy: prepareBy() }))}>Restart review preparation</button>}
        </div>
      </>}
      {role === "policyholder" && <>
        {preparing && clarification?.status === "PENDING" && <div className="medicalSubpanel">
          <label>Response type<select value={mode} disabled={busy} onChange={event => setMode(event.target.value as typeof mode)}>
            <option value="ANSWER">Answer without new material</option><option value="MATERIAL">New material or evidence</option><option value="UNAVAILABLE">Requested material unavailable</option>
          </select></label>
          <label>Clarification response<textarea value={clarificationText} disabled={busy} maxLength={2000} onChange={event => setClarificationText(event.target.value)} /></label>
          {mode === "MATERIAL" && <label>New clarification document<input type="file" disabled={busy} onChange={event => setFile(event.target.files?.[0] ?? null)} /></label>}
          <div className="medicalButtonGroup">
            <button type="button" className="primary button" disabled={busy || !clarificationText.trim() || (mode === "MATERIAL" && !file)} aria-busy={busy} onClick={() => work(async () => send({ action: "respond", id: clarification.id,
              response: mode, message: clarificationText, evidenceHash: mode === "MATERIAL" ? await fileHash(file) : "" }))}>Send response</button>
          </div>
        </div>}
        {preparing && review && view.documents.length > 0 &&
          <div className="medicalButtonGroup"><button type="button" className="primary button" disabled={busy} aria-busy={busy} onClick={() => work(() => send({ action: "share", reviewId: review.id, expiresAt: later(96) }))}>Grant listed evidence to these four reviewers</button></div>}
        {view.devLite && review?.status === "REJECTED" && !view.claim.appealCount && !appealWindow?.canAppeal &&
          <p>{view.ledgerTime && appealWindow?.endsAt ? `Appeal window closed at ${new Date(appealWindow.endsAt).toLocaleString()}.`
            : "Appeal availability requires a current ledger timestamp."}</p>}
        {review?.status === "REJECTED" && !view.claim.appealCount && (!view.devLite || appealWindow?.canAppeal) && <div className="medicalSubpanel">
          {appealWindow?.canAppeal && appealWindow.endsAt !== null && view.devLite &&
            <p className="cardNote">Appeal before {new Date(appealWindow.endsAt).toLocaleString()}.</p>}
          <label>Disputed rejection<select value={decisionId} disabled={busy} onChange={event => setDecisionId(event.target.value)}>
            <option value="">Choose a reason</option>
            {view.decisions.filter(decision => decision.outcome === "REJECT").map(decision =>
              <option key={decision.id} value={decision.id}>{medicalReasonLabels[decision.reasonCode as ReasonCode] ?? decision.id}</option>)}
          </select></label>
          <label>What changed?<textarea value={appealText} disabled={busy} maxLength={2000} onChange={event => setAppealText(event.target.value)} /></label>
          <label>New appeal document<input type="file" disabled={busy} onChange={event => setFile(event.target.files?.[0] ?? null)} /></label>
          <label>Corrected episode revision (optional)<input type="number" min="1" step="1" inputMode="numeric" disabled={busy} value={revision} onChange={event => { setRevision(event.target.value); setQuote(undefined); }} /></label>
          {quote && <p className="cardNote">Corrected payable amount {formatBdt(quote.payableMinor)}. Filing this appeal accepts this revised calculation.</p>}
          <div className="medicalButtonGroup">
            {revision && <button type="button" className="secondary button" disabled={busy} aria-busy={busy} onClick={() => work(loadQuote)}>Calculate corrected reimbursement</button>}
            <button type="button" className="primary button" disabled={busy || !decisionId || !appealText.trim() || (revision ? !quote : !file)} aria-busy={busy} onClick={() => work(async () => send({
              action: "appeal", id: id("appeal"), claimId: view.claim.id, decisionId, message: appealText, evidenceHash: await fileHash(file),
              revision: Number(revision || 0), acceptedStatementHash: quote?.statementHash ?? "",
            }))}>File medical appeal</button>
          </div>
        </div>}
        {view.claim.medicalSupplementHash && view.claim.status === "SUBMITTED" && <p className="evidenceWarning">Upload the committed clarification file on the Documents page as <code>CLARIFICATION_DOCUMENT</code> before re-verification.</p>}
        {view.appeal?.evidenceHash && view.claim.status === "APPEAL_SUBMITTED" && <p className="evidenceWarning">Upload the committed appeal file on the Documents page as <code>APPEAL_DOCUMENT</code> before re-verification.</p>}
        {view.claim.medicalSupplementHash && view.claim.status === "APPEAL_SUBMITTED" && <p className="evidenceWarning">Also upload the committed <code>CLARIFICATION_DOCUMENT</code> on the Documents page for the new response.</p>}
      </>}
      {view.devLite && role !== "auditor" && review && view.claim.status === "REJECTED" && reservationPanel()}
      {view.devLite && review?.closedAt && <ReviewReasonReceipts key={review.id} reviewId={review.id} />}
      {role === "auditor" && reasonAttempt?.reviewId === review?.id && reasonAttempt && <div className="medicalSubpanel">
        <button type="button" className="secondary button" disabled={busy} aria-busy={busy} onClick={() => work(async () => {
          await bindReviewReason(reasonAttempt);
          setReasonAttempt(undefined); setReasonEvidence([]); setVoteReasonText("");
          await load();
          setStatus("Reason attached to the vote.");
        })}>Retry attaching the saved reason</button>
      </div>}
      {role === "auditor" && review?.status === "OPEN" && sealed && view.viewerCommitment && !view.viewerHasVoted &&
        <button type="button" className="primary button" disabled={busy || !revealReady} aria-busy={busy} onClick={() => work(revealBallot)}>Reveal sealed ballot</button>}
      {role === "auditor" && review?.status === "OPEN" && !view.viewerHasVoted && (!sealed || (!view.viewerCommitment && !revealReady)) && <div className="medicalSubpanel">
        <label>Decision reason<select value={reason} disabled={busy} onChange={event => setReason(event.target.value as ReasonCode)}>
          {(Object.keys(medicalReasonLabels) as ReasonCode[]).map(code => <option key={code} value={code}>{medicalReasonLabels[code]}</option>)}
        </select></label>
        <label>Decision notes<textarea maxLength={2000} disabled={busy} value={voteReasonText} onChange={event => setVoteReasonText(event.target.value)} /></label>
        {view.devLite && <>
          <p className="cardNote">Review notes are encrypted in storage and bound to the claim record.</p>
          {view.documents.length > 0 && <fieldset><legend>Evidence referenced in this reason</legend>
            {view.documents.map(doc => <label className="checkboxLabel" key={doc.id}>
              <input type="checkbox" disabled={busy} checked={reasonEvidence.includes(doc.id)} onChange={event => {
                const checked = event.target.checked;
                setReasonEvidence(previous => checked ? [...previous, doc.id] : previous.filter(ref => ref !== doc.id));
              }} /> {formatEnumLabel(doc.documentType)} · {doc.id}
            </label>)}
          </fieldset>}
        </>}
        <div className="medicalButtonGroup">
          <button type="button" className="primary button" disabled={busy || !voteReasonText.trim()} aria-busy={busy} onClick={() => work(castReasonedVote)}>{sealed ? "Commit sealed ballot" : "Record reasoned vote"}</button>
        </div>
        {sealed && <p className="cardNote">Return to this browser to reveal the ballot. An unrevealed vote counts as an abstention.</p>}
      </div>}
    </div>}
    {status && <p className="statusSuccess" role="status">{status}</p>}
    {error && <p className="formError" role="alert">{error}</p>}
  </article>;
}
