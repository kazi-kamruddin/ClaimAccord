import { STAFF_ACCOUNTS } from "../lib/config.mjs";
import { presentClick, presentFrameResult } from "../lib/choreography.mjs";
import { resolveScenarioFixture } from "../lib/fixtures.mjs";
import { demonstrateHistoricalExample } from "../lib/historical-showcase.mjs";
import { isOracleFinalized } from "../lib/ledger-reconcile.mjs";
import { pause } from "../lib/pacing.mjs";
import {
  authorizeAndConfirmSettlementUI,
  confirmPatientPaymentUI,
  ensureOracleRound1CompleteUI,
  exportClaimDossierUI,
  pollCaseUntilUI,
  runCommonStageAUI,
  runSealedAuditorPanelUI,
  signInStaffUI,
} from "../lib/ui-actions.mjs";

export const id = "seg03-s1-auto-payout";
export const title = "Segment 3 (S1) — Clean Auto-Approval, Real Tesseract OCR, Bank S-D & Settlement";
export const priority = "Essential";

// Exercise failover on the same claim, restoring all workers before voting or payment.
export async function withDefenceQuorum(ctx, execute) {
  const { plan, terminal, checkpoint, signal, speed } = ctx;
  if (!plan.defence || checkpoint.state.scenarios.S1?.quorumAttempted) return execute();
  try {
    await terminal.banner("Oracle resilience", "Taking worker 3 offline for this claim", { showTerminal: true });
    await terminal.ensureWorkerTopology([1, 2], "defence-quorum");
    await pause(speed, "afterTerminalCommandMs", signal);
    checkpoint.recordScenario("S1", { quorumAttempted: true });
    const result = await execute();
    const reveals = result.view.oracle?.revealCount ?? 0;
    checkpoint.recordScenario("S1", { observedReveals: reveals });
    await terminal.writePresenterOutput?.("Oracle round with two workers online",
      "Ledger reveals: " + reveals + " | Decision: " + (result.view.oracle?.decision ?? "unavailable"));
    await pause(speed, "afterOracleDecisionMs", signal);
    return result;
  } finally {
    await terminal.restoreAllWorkersVerified("defence-restore");
  }
}

export async function run(ctx) {
  const { plan, checkpoint, browser, evidence, terminal, speed, signal, choreography } = ctx;
  const resolved = resolveScenarioFixture(plan, "S1", checkpoint.state.liveE4Report);
  const sc = resolved.active;

  await terminal.banner(`SEGMENT 3 (S1): ${sc.scenarioKey} (${plan.customers.kazi.fullName}) — Oracle decision and settlement`);
  if (resolved.usedFallback) {
    console.warn(`Notice: ${resolved.reason}`);
  }

  await choreography?.setStage(null, {
    scenario: "S1 · Clean Reimbursement + Real OCR",
    role: "Hospital / Customer",
    action: "Executing Stage A intake, association, claim, encryption & OCR",
    progress: "Phase · Intake & OCR",
  });

  const { claimId } = await runCommonStageAUI(ctx, sc, {
    customerKey: "kazi",
    runOcrDemo: true,
    segmentId: id,
  });
  checkpoint.recordScenario("S1", {
    claimId,
    scenarioKeyUsed: sc.scenarioKey,
    customerKey: "kazi",
    customerName: plan.customers.kazi.fullName,
    invoiceNumber: sc.invoiceNumber,
    payableBdt: sc.expectedPayableBdt,
    pdfPath: sc.pdfPath,
    evidenceId: sc.evidenceId,
  });

  await choreography?.setStage(null, {
    scenario: "S1 · Clean Reimbursement + Real OCR",
    role: "Insurer Administrator",
    action: plan.defence ? "E4 verification with two Oracle workers online" : "Running Round 1 E4 Oracle consensus",
    progress: "Phase · Oracle Consensus",
  });

  let { view } = await withDefenceQuorum(ctx, () => ensureOracleRound1CompleteUI(ctx, {
    claimId,
    label: "S1 Round 1 Oracle consensus",
    timeoutMs: 120_000,
    speed,
    targetPredicate: (v) =>
      v.oracle?.status === "WAITING_PAYMENT" ||
      isOracleFinalized(v.oracle) ||
      ["APPROVED", "MEDICAL_REVIEW_REQUIRED", "SETTLEMENT_AUTHORIZED", "SETTLED"].includes(v.claim.status),
  }));

  const insurerPage = await browser.getRolePage("insurer", {
    expectedWorkspace: "insurer",
    expectedIdentity: STAFF_ACCOUNTS.insurer.displayName,
    authenticateFn: (p) => signInStaffUI(p, "insurer", speed, signal),
  });

  if (view.oracle?.status === "WAITING_PAYMENT") {
    await evidence.captureScreenshot(insurerPage, id, "s1-waiting-payment-round1");
    const bankPage = await browser.getRolePage("bank", {
      expectedWorkspace: "bank",
      expectedIdentity: STAFF_ACCOUNTS.bank.displayName,
      authenticateFn: (p) => signInStaffUI(p, "bank", speed, signal),
    });
    await confirmPatientPaymentUI(bankPage, { claimId, claimVersion: view.claim.version }, speed, signal);

    const iPage2 = await browser.getRolePage("insurer", {
      expectedWorkspace: "insurer",
      expectedIdentity: STAFF_ACCOUNTS.insurer.displayName,
      authenticateFn: (p) => signInStaffUI(p, "insurer", speed, signal),
    });
    view = await pollCaseUntilUI(
      iPage2,
      "claims",
      claimId,
      (v) => ["APPROVED", "SETTLEMENT_AUTHORIZED", "SETTLED", "MEDICAL_REVIEW_REQUIRED"].includes(v.claim.status),
      { label: "S1 Round 2 AUTO_APPROVE", timeoutMs: 120_000, speedKey: speed, signal },
    );
    await evidence.captureScreenshot(iPage2, id, "s1-auto-approved-cert-v3");
    await pause(speed, "afterCertificateMs", signal);
  }

  // Show the decision explanation panel when available (highlights tariff, receipt & ML rationale)
  const explPage = await browser.getRolePage("insurer", {
    expectedWorkspace: "insurer",
    expectedIdentity: STAFF_ACCOUNTS.insurer.displayName,
    authenticateFn: (p) => signInStaffUI(p, "insurer", speed, signal),
  });
  const explBtn = explPage.getByRole("button", { name: "Read Oracle explanation", exact: true });
  if (await explBtn.isVisible().catch(() => false)) {
    await choreography?.setStage(explPage, {
      scenario: "S1 · Clean Reimbursement + Real OCR",
      role: "Insurer Administrator",
      action: "Inspecting Oracle decision & E4 evidence explanation",
      progress: "Phase · Decision Explanation",
    });
    await presentClick(explPage, explBtn, { speedKey: speed, signal, choreography });
    await presentFrameResult(explPage, explPage.locator(".oracleExplanationPanel"), {
      speedKey: speed,
      pauseKind: "afterOracleDecisionMs",
      signal,
      choreography,
      timeout: 25_000,
    });
    await evidence.captureScreenshot(explPage, id, "s1-oracle-explanation-panel");
  }

  if ((plan.profile === "rehearsal" || plan.allowHistorical) && view.oracle?.decision === "PANEL_REVIEW" &&
      !["APPROVED", "SETTLEMENT_AUTHORIZED", "SETTLED"].includes(view.claim.status)) {
    console.warn("S1 referred to panel. Automatic approval and Bank S-D are not covered.");
    checkpoint.recordScenario("S1", { route: "PANEL_REVIEW", automaticApproval: false });
    await choreography?.setStage(null, {
      scenario: "S1 · Clean Reimbursement (Governed Fallback)",
      role: "Insurer / Auditor Panel",
      action: "Resolving referral via 4-of-6 sealed auditor panel",
      progress: "Phase · Governed Panel",
    });
    view = await runSealedAuditorPanelUI(ctx, {
      claimId, customerKey: "kazi", targetOutcome: "APPROVE",
      reasonCode: "TERMS_AND_EVIDENCE_SUPPORT",
      notes: "Synthetic diagnostic review. The verified intake and matching invoice support the quoted benefit following Oracle referral.",
      defaultPassphrase: sc.passphrase, segmentId: id,
    });
  }
  if (!["APPROVED", "SETTLEMENT_AUTHORIZED", "SETTLED"].includes(view.claim.status)) {
    throw new Error(`S1 did not approve automatically (claim=${claimId}, status=${view.claim.status}).`);
  }

  await choreography?.setStage(null, {
    scenario: "S1 · Clean Reimbursement + Real OCR",
    role: "Insurer / Bank / Customer",
    action: "Authorizing & executing final settlement transfer",
    progress: "Phase · Settlement",
  });
  await authorizeAndConfirmSettlementUI(ctx, {
    claimId,
    customerKey: "kazi",
    bankReference: sc.bankReference,
    segmentId: id,
    screenshotPrefix: "s1",
  });

  const dossierOut = evidence.dossierPath("s1-dossier.json");
  const iExport = await browser.getRolePage("insurer", {
    expectedWorkspace: "insurer",
    expectedIdentity: STAFF_ACCOUNTS.insurer.displayName,
    authenticateFn: (p) => signInStaffUI(p, "insurer", speed, signal),
  });
  await exportClaimDossierUI(iExport, claimId, dossierOut, speed, signal);

  checkpoint.recordScenario("S1", { finalStatus: "SETTLED", dossierPath: dossierOut });

  let historicalNote = "";
  if (!plan.defence && checkpoint.state.scenarios.S1?.automaticApproval === false) {
    await demonstrateHistoricalExample(ctx, "automatic", { segmentId: id, screenshotPrefix: "s1" });
    historicalNote = " (+ verified historical automatic/Bank S-D example)";
  }

  return {
    summary: `S1 claim ${claimId} via ${checkpoint.state.scenarios.S1.route ?? "automatic approval"} -> SETTLED${historicalNote} (dossier saved)`,
  };
}
