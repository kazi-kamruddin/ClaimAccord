import { STAFF_ACCOUNTS } from "../lib/config.mjs";
import { presentFrameResult } from "../lib/choreography.mjs";
import { demonstrateHistoricalExample } from "../lib/historical-showcase.mjs";
import { isOracleFinalized } from "../lib/ledger-reconcile.mjs";
import {
  confirmPatientPaymentUI,
  ensureOracleRound1CompleteUI,
  pollCaseUntilUI,
  runCommonStageAUI,
  signInStaffUI,
} from "../lib/ui-actions.mjs";

export const id = "seg09-s6-duplicate";
export const title = "Segment 9 (S6) — Same-Date Duplicate Screening Override (Already Associated)";
export const priority = "High";

export async function run(ctx) {
  const { plan, checkpoint, browser, evidence, terminal, speed, signal, choreography } = ctx;
  const sc = plan.scenarios.S6;
  await terminal.banner(`SEGMENT 9 (S6): ${sc.scenarioKey} — Same-day overlapping claim`);
  await choreography?.setStage(null, {
    scenario: "S6 · Duplicate Screening Guard",
    role: "Hospital / Customer",
    action: "Submitting same-date overlapping diagnostic claim",
    progress: "Phase · Duplicate Check",
  });

  const { claimId } = await runCommonStageAUI(ctx, sc, {
    customerKey: "kazi",
    skipVerifyAssociation: true,
    runOcrDemo: false,
    segmentId: id,
  });

  let { view } = await ensureOracleRound1CompleteUI(ctx, {
    claimId,
    label: "S6 Round 1 REQUEST_EVIDENCE",
    timeoutMs: 120_000,
    speed,
    targetPredicate: (v) =>
      v.oracle?.status === "WAITING_PAYMENT" ||
      v.claim.status === "MEDICAL_REVIEW_REQUIRED" ||
      isOracleFinalized(v.oracle),
  });

  if (view.oracle?.status === "WAITING_PAYMENT") {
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
      (v) => v.claim.status === "MEDICAL_REVIEW_REQUIRED",
      { label: "S6 Round 2 duplicate override to MEDICAL_REVIEW_REQUIRED", timeoutMs: 120_000, speedKey: speed, signal },
    );
    await presentFrameResult(iPage2, iPage2.locator("#medical-review"), {
      speedKey: speed,
      pauseKind: "afterOracleDecisionMs",
      signal,
      choreography,
    });
    await evidence.captureScreenshot(iPage2, id, "s6-duplicate-screening-override");
  }

  if (view.claim.status !== "MEDICAL_REVIEW_REQUIRED") {
    throw new Error(`Expected S6 duplicate claim ${claimId} to be MEDICAL_REVIEW_REQUIRED, got ${view.claim.status}.`);
  }

  checkpoint.recordScenario("S6", { finalStatus: view.claim.status });

  let historicalNote = "";
  if (view.oracle?.decision !== "AUTO_APPROVE") {
    await demonstrateHistoricalExample(ctx, "duplicate", { segmentId: id, screenshotPrefix: "s6" });
    historicalNote = " + verified historical v2 AUTO_APPROVE duplicate override example";
  }

  return {
    summary: `S6 overlapping claim ${claimId} -> ${view.claim.status} (Oracle decision: ${view.oracle?.decision ?? "unavailable"}${historicalNote})`,
  };
}
