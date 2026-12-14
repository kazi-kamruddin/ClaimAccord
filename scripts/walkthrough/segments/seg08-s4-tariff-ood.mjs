import { STAFF_ACCOUNTS } from "../lib/config.mjs";
import { presentClick, presentFrameResult } from "../lib/choreography.mjs";
import { isOracleFinalized } from "../lib/ledger-reconcile.mjs";
import { pause } from "../lib/pacing.mjs";
import {
  ensureOracleRound1CompleteUI,
  exportClaimDossierUI,
  runCommonStageAUI,
  signInStaffUI,
} from "../lib/ui-actions.mjs";

export const id = "seg08-s4-tariff-ood";
export const title = "Segment 8 (S4) — Tariff Breach (FAR_ABOVE) + Mahalanobis OOD Proof";
export const priority = "High";

export async function run(ctx) {
  const { plan, checkpoint, browser, evidence, terminal, speed, signal, choreography } = ctx;
  const sc = plan.scenarios.S4;
  await terminal.banner(`SEGMENT 8 (S4): ${sc.scenarioKey} (${plan.customers.sadik.fullName}) -> FAR_ABOVE + OOD=true`);
  await choreography?.setStage(null, {
    scenario: "S4 · Tariff Breach + OOD Detection",
    role: "Hospital / Customer",
    action: "Submitting high-charge diagnostic claim to trigger FAR_ABOVE + OOD=true",
    progress: "Phase · Tariff & OOD Check",
  });

  const { claimId } = await runCommonStageAUI(ctx, sc, {
    customerKey: "sadik",
    runOcrDemo: false,
    segmentId: id,
  });

  const { view, startedProcessing, recoveredPending } = await ensureOracleRound1CompleteUI(ctx, {
    claimId,
    label: "S4 direct PANEL_REVIEW (FAR_ABOVE + OOD)",
    timeoutMs: 120_000,
    speed,
    targetPredicate: (v) =>
      v.claim.status === "MEDICAL_REVIEW_REQUIRED" || isOracleFinalized(v.oracle),
  });

  if (startedProcessing || recoveredPending) {
    const insurerPage = await browser.getRolePage("insurer", {
      expectedWorkspace: "insurer",
      expectedIdentity: STAFF_ACCOUNTS.insurer.displayName,
      authenticateFn: (p) => signInStaffUI(p, "insurer", speed, signal),
    });
    const explBtn = insurerPage.getByRole("button", { name: "Read Oracle explanation", exact: true });
    if (await explBtn.isVisible().catch(() => false)) {
      await choreography?.setStage(insurerPage, {
        scenario: "S4 · Tariff Breach + OOD Detection",
        role: "Insurer Administrator",
        action: "Inspecting tariff FAR_ABOVE breach & OOD referral explanation",
        progress: "Phase · Decision Explanation",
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
    await evidence.captureScreenshot(insurerPage, id, "s4-tariff-far-above-ood");

    const s4Dossier = evidence.dossierPath("s4-dossier.json");
    await exportClaimDossierUI(insurerPage, claimId, s4Dossier, speed, signal);
    await terminal.inspectOracleProof(s4Dossier, "s4-tariff-ood");
    await pause(speed, "afterProofMs", signal);
  }

  checkpoint.recordScenario("S4", {
    finalStatus: view.claim.status,
    dossierPath: evidence.dossierPath("s4-dossier.json"),
  });
  return { summary: `S4 claim ${claimId} -> ${view.claim.status} (FAR_ABOVE + OOD=true inspected)` };
}
