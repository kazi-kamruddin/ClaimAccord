import { STAFF_ACCOUNTS } from "../lib/config.mjs";
import { presentClick, presentFrameResult } from "../lib/choreography.mjs";
import { isOracleFinalized } from "../lib/ledger-reconcile.mjs";
import { pause } from "../lib/pacing.mjs";
import { resolveScenarioFixture } from "../lib/fixtures.mjs";
import {
  authorizeAndConfirmSettlementUI,
  ensureOracleRound1CompleteUI,
  exportClaimDossierUI,
  runCommonStageAUI,
  runSealedAuditorPanelUI,
  signInStaffUI,
} from "../lib/ui-actions.mjs";

export const id = "seg07-s5-ml-override";
export const title = "Segment 7 (S5) — E4 referral and human review";
export const priority = "Essential";

export async function run(ctx) {
  const { plan, checkpoint, browser, evidence, terminal, speed, signal, choreography } = ctx;
  const resolved = resolveScenarioFixture(plan, "S5", checkpoint.state.liveE4Report);
  const sc = resolved.active;
  await terminal.banner(`SEGMENT 7 (S5): ${sc.scenarioKey} — E4 referral and human review`);
  await choreography?.setStage(null, {
    scenario: "S5 · E4 Referral & Human Review",
    role: "Hospital / Customer",
    action: "Submitting claim for E4 assessment",
    progress: "Phase · Intake & Claim",
  });

  const { claimId } = await runCommonStageAUI(ctx, sc, {
    customerKey: "rakibul",
    runOcrDemo: false,
    segmentId: id,
  });
  checkpoint.recordScenario("S5", {
    claimId,
    scenarioKeyUsed: sc.scenarioKey,
    customerKey: "rakibul",
    customerName: plan.customers.rakibul.fullName,
    invoiceNumber: sc.invoiceNumber,
    payableBdt: sc.expectedPayableBdt,
  });

  const { view, startedProcessing, recoveredPending } = await ensureOracleRound1CompleteUI(ctx, {
    claimId,
    label: "S5 E4 referral",
    timeoutMs: 120_000,
    speed,
    targetPredicate: (v) =>
      ["MEDICAL_REVIEW_REQUIRED", "ORACLE_FAILED", "MEDICAL_REVIEW_PREPARING", "UNDER_REVIEW", "APPROVED", "SETTLEMENT_AUTHORIZED", "SETTLED"].includes(
        v.claim.status,
      ) || isOracleFinalized(v.oracle),
  });

  const insurerPage = await browser.getRolePage("insurer", {
    expectedWorkspace: "insurer",
    expectedIdentity: STAFF_ACCOUNTS.insurer.displayName,
    authenticateFn: (p) => signInStaffUI(p, "insurer", speed, signal),
  });

  if (startedProcessing || recoveredPending) {
    const explBtn = insurerPage.getByRole("button", { name: "Read Oracle explanation", exact: true });
    if (await explBtn.isVisible().catch(() => false)) {
      await choreography?.setStage(insurerPage, {
        scenario: "S5 · E4 Referral & Human Review",
        role: "Insurer Administrator",
        action: "Inspecting E4 risk score & Oracle explanation",
        progress: "Phase · ML Explanation",
      });
      await presentClick(insurerPage, explBtn, { speedKey: speed, signal, choreography });
      await presentFrameResult(insurerPage, insurerPage.locator(".oracleExplanationPanel"), {
        speedKey: speed,
        pauseKind: "afterOracleDecisionMs",
        signal,
        choreography,
        timeout: 25_000,
      });
    }
    await evidence.captureScreenshot(insurerPage, id, "s5-ml-explanation-panel");

    const s5Dossier = evidence.dossierPath("s5-dossier.json");
    await exportClaimDossierUI(insurerPage, claimId, s5Dossier, speed, signal);
    await terminal.inspectOracleProof(s5Dossier, "s5-ml-override");
    await pause(speed, "afterProofMs", signal);
  }

  if (!["APPROVED", "SETTLEMENT_AUTHORIZED", "SETTLED"].includes(view.claim.status)) {
    await choreography?.setStage(null, {
      scenario: "S5 · E4 Referral & Human Review",
      role: "Auditors (4-of-6 Panel)",
      action: "Performing corroborated human review override -> Approve",
      progress: "Phase · Governed Override",
    });
    await runSealedAuditorPanelUI(ctx, {
      claimId,
      customerKey: "rakibul",
      targetOutcome: "APPROVE",
      reasonCode: "TERMS_AND_EVIDENCE_SUPPORT",
      notes: "Corroborated Hospital intake, diagnostic invoice, and clinical narrative justify reimbursement following E4 referral.",
      defaultPassphrase: sc.passphrase,
      segmentId: id,
    });
  }

  await choreography?.setStage(null, {
    scenario: "S5 · E4 Referral & Human Review",
    role: "Insurer / Bank / Customer",
    action: "Executing payout settlement after human panel override",
    progress: "Phase · Settlement",
  });

  await authorizeAndConfirmSettlementUI(ctx, {
    claimId,
    customerKey: "rakibul",
    bankReference: sc.bankReference,
    segmentId: id,
    screenshotPrefix: "s5-override",
  });

  checkpoint.recordScenario("S5", { finalStatus: "SETTLED", dossierPath: evidence.dossierPath("s5-dossier.json") });
  return { summary: `S5 E4 Referral (${claimId}) -> Panel APPROVED override -> SETTLED` };
}
