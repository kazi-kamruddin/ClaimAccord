import { STAFF_ACCOUNTS } from "../lib/config.mjs";
import { isOracleFinalized } from "../lib/ledger-reconcile.mjs";
import { pause } from "../lib/pacing.mjs";
import {
  ensureOracleRound1CompleteUI,
  runCommonStageAUI,
  runSealedAuditorPanelUI,
  signInStaffUI,
} from "../lib/ui-actions.mjs";

export const id = "seg05-s3a-mismatch";
export const title = "Segment 5 (S3A) — Inflated Receipt (15,800 vs 12,500) -> Mismatch -> Panel Rejected";
export const priority = "Essential";

export async function run(ctx) {
  const { plan, checkpoint, browser, evidence, terminal, speed, signal } = ctx;
  const sc = plan.scenarios.S3A;
  terminal.banner(`SEGMENT 5 (S3A): ${sc.scenarioKey} (${plan.customers.abdullah.fullName}) -> MISMATCH -> REJECTED`);

  const { claimId } = await runCommonStageAUI(ctx, sc, {
    customerKey: "abdullah",
    runOcrDemo: false,
    segmentId: id,
  });

  const { view, startedProcessing, recoveredPending } = await ensureOracleRound1CompleteUI(ctx, {
    claimId,
    label: "S3A direct PANEL_REVIEW (Mismatch)",
    timeoutMs: 120_000,
    speed,
    targetPredicate: (v) =>
      ["MEDICAL_REVIEW_REQUIRED", "ORACLE_FAILED", "MEDICAL_REVIEW_PREPARING", "UNDER_REVIEW", "REJECTED"].includes(
        v.claim.status,
      ) || isOracleFinalized(v.oracle),
  });

  if (startedProcessing || recoveredPending) {
    const insurerPage = await browser.getRolePage("insurer", {
      expectedWorkspace: "insurer",
      expectedIdentity: STAFF_ACCOUNTS.insurer.displayName,
      authenticateFn: (p) => signInStaffUI(p, "insurer", speed, signal),
    });
    await evidence.captureScreenshot(insurerPage, id, "s3a-oracle-mismatch");
    await pause(speed, "afterOracleDecisionMs", signal);
  }

  let finalView = view;
  if (view.claim.status !== "REJECTED") {
    finalView = await runSealedAuditorPanelUI(ctx, {
      claimId,
      customerKey: "abdullah",
      targetOutcome: "REJECT",
      reasonCode: "EPISODE_FACTS_CONFLICT",
      notes: "Claimant-submitted receipt total BDT 15,800.00 conflicts with Hospital 2 intake BDT 12,500.00.",
      defaultPassphrase: sc.passphrase,
      segmentId: id,
    });
  }

  if (finalView.claim.status !== "REJECTED") {
    throw new Error(`Expected S3A claim ${claimId} to finish REJECTED, got ${finalView.claim.status}.`);
  }

  const rejectedDecision = (finalView.decisions ?? []).find((d) => d.outcome === "REJECT");
  checkpoint.recordScenario("S3A", {
    finalStatus: finalView.claim.status,
    rejectedDecisionId: rejectedDecision?.id ?? "",
    previousAssignedAuditors: finalView.review?.assignedAuditorIds ?? [],
  });

  return { summary: `S3A claim ${claimId} -> REJECTED on mismatch` };
}
