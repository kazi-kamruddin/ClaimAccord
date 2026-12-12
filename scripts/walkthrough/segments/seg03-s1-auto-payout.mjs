import { STAFF_ACCOUNTS } from "../lib/config.mjs";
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

export async function run(ctx) {
  const { plan, checkpoint, browser, evidence, terminal, speed, signal } = ctx;
  const resolved = resolveScenarioFixture(plan, "S1", checkpoint.state.liveE4Report);
  const sc = resolved.active;

  terminal.banner(`SEGMENT 3 (S1): ${sc.scenarioKey} (${plan.customers.kazi.fullName}) — Oracle decision and settlement`);
  if (resolved.usedFallback) {
    console.warn(`Notice: ${resolved.reason}`);
  }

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

  let { view } = await ensureOracleRound1CompleteUI(ctx, {
    claimId,
    label: "S1 Round 1 Oracle consensus",
    timeoutMs: 120_000,
    speed,
    targetPredicate: (v) =>
      v.oracle?.status === "WAITING_PAYMENT" ||
      isOracleFinalized(v.oracle) ||
      ["APPROVED", "MEDICAL_REVIEW_REQUIRED", "SETTLEMENT_AUTHORIZED", "SETTLED"].includes(v.claim.status),
  });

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

  if (plan.profile === "rehearsal" && view.oracle?.decision === "PANEL_REVIEW" &&
      !["APPROVED", "SETTLEMENT_AUTHORIZED", "SETTLED"].includes(view.claim.status)) {
    console.warn("S1 referred to panel. Automatic approval and Bank S-D are not covered.");
    checkpoint.recordScenario("S1", { route: "PANEL_REVIEW", automaticApproval: false });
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
  if (checkpoint.state.scenarios.S1?.automaticApproval === false) {
    await demonstrateHistoricalExample(ctx, "automatic", { segmentId: id, screenshotPrefix: "s1" });
    historicalNote = " (+ verified historical automatic/Bank S-D example)";
  }

  return {
    summary: `S1 claim ${claimId} via ${checkpoint.state.scenarios.S1.route ?? "automatic approval"} -> SETTLED${historicalNote} (dossier saved)`,
  };
}
