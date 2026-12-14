import { STAFF_ACCOUNTS } from "../lib/config.mjs";
import { presentClick, presentFrameResult } from "../lib/choreography.mjs";
import { demonstrateHistoricalExample } from "../lib/historical-showcase.mjs";
import { isOracleFinalized } from "../lib/ledger-reconcile.mjs";
import { pause, waitUntilDeadline } from "../lib/pacing.mjs";
import {
  ensureOracleRound1CompleteUI,
  loadMedicalCaseUI,
  navigateWorkspaceSection,
  runCommonStageAUI,
  runSealedAuditorPanelUI,
  signInCustomerUI,
  signInStaffUI,
} from "../lib/ui-actions.mjs";

export const id = "seg04-s2-timeout-reject";
export const title = "Segment 4 (S2) — Super-Clean ML [0] -> 180s Bank Timeout -> Panel Rejection";
export const priority = "Essential";

export async function run(ctx) {
  const { plan, checkpoint, browser, evidence, terminal, speed, signal, choreography } = ctx;
  const sc = plan.scenarios.S2;
  await terminal.banner(`SEGMENT 4 (S2): ${sc.scenarioKey} — Missing independent payment evidence`);
  await choreography?.setStage(null, {
    scenario: "S2 · Missing Payment Evidence",
    role: "Hospital / Customer",
    action: "Submitting second diagnostic claim without Bank S-D payment",
    progress: "Phase · Intake & Claim",
  });

  const { claimId } = await runCommonStageAUI(ctx, sc, {
    customerKey: "sumit",
    runOcrDemo: false,
    segmentId: id,
  });

  let { view } = await ensureOracleRound1CompleteUI(ctx, {
    claimId,
    label: "S2 Round 1 Oracle decision",
    timeoutMs: 120_000,
    speed,
    targetPredicate: (v) =>
      v.oracle?.status === "WAITING_PAYMENT" ||
      isOracleFinalized(v.oracle) ||
      ["MEDICAL_REVIEW_REQUIRED", "MEDICAL_REVIEW_PREPARING", "UNDER_REVIEW", "REJECTED"].includes(v.claim.status),
  });

  const insurerPage = await browser.getRolePage("insurer", {
    expectedWorkspace: "insurer",
    expectedIdentity: STAFF_ACCOUNTS.insurer.displayName,
    authenticateFn: (p) => signInStaffUI(p, "insurer", speed, signal),
  });

  if (view.oracle?.status === "WAITING_PAYMENT") {
    checkpoint.recordScenario("S2", { paymentWindow: true });
    const deadlineIso = view.oracle.evidenceDeadline || view.oracle.revealDeadline;
    await evidence.captureScreenshot(insurerPage, id, "s2-waiting-payment-countdown");
    await pause(speed, "afterOracleDecisionMs", signal);

    // Zero-dead-time choreography (HANDS-ON-GUIDE §2.1) while 180s Bank window ticks
    if (Date.parse(deadlineIso) - Date.now() > 25_000) {
      await navigateWorkspaceSection(insurerPage, "insurer", "verification");
      const refBtn = insurerPage.getByRole("button", { name: "Refresh status", exact: true });
      if (await refBtn.isVisible().catch(() => false)) await refBtn.click();
      await pause(speed, "afterOracleDecisionMs", signal);
    }
    if (Date.parse(deadlineIso) - Date.now() > 25_000) {
      const bankPage = await browser.getRolePage("bank", {
        expectedWorkspace: "bank",
        expectedIdentity: STAFF_ACCOUNTS.bank.displayName,
        authenticateFn: (p) => signInStaffUI(p, "bank", speed, signal),
      });
      await navigateWorkspaceSection(bankPage, "bank", "accounts");
      await evidence.captureScreenshot(bankPage, id, "bank-least-privilege-during-wait");
      await pause(speed, "afterOracleDecisionMs", signal);
    }
    const s1ClaimId = checkpoint.state.scenarios.S1?.claimId;
    if (s1ClaimId && Date.parse(deadlineIso) - Date.now() > 20_000) {
      const iPage = await browser.getRolePage("insurer", {
        expectedWorkspace: "insurer",
        expectedIdentity: STAFF_ACCOUNTS.insurer.displayName,
        authenticateFn: (p) => signInStaffUI(p, "insurer", speed, signal),
      });
      await loadMedicalCaseUI(iPage, "claims", s1ClaimId, speed, signal);
      await pause(speed, "afterCertificateMs", signal);
    }
    const kaziInfo = plan.customers.kazi;
    if (kaziInfo && Date.parse(deadlineIso) - Date.now() > 18_000) {
      const kPage = await browser.getRolePage("customer_kazi", {
        expectedWorkspace: "policyholder",
        authenticateFn: (p) =>
          signInCustomerUI(p, kaziInfo.email, kaziInfo.fullName, speed, {
            expectedMemberId: checkpoint.state.customers.kazi?.memberId,
            signal,
          }),
      });
      await navigateWorkspaceSection(kPage, "policyholder", "payments");
      await pause(speed, "afterSettlementMs", signal);
      await browser.closeContext("customer_kazi");
    }

    const iBack = await browser.getRolePage("insurer", {
      expectedWorkspace: "insurer",
      expectedIdentity: STAFF_ACCOUNTS.insurer.displayName,
      authenticateFn: (p) => signInStaffUI(p, "insurer", speed, signal),
    });
    await choreography?.setStage(iBack, {
      scenario: "S2 · 180s Payment Window Expiry",
      role: "Insurer Administrator",
      action: "Awaiting genuine Bank S-D payment window timeout",
      progress: "Phase · Payment Window Countdown",
    });
    await loadMedicalCaseUI(iBack, "claims", claimId, speed, signal);
    const waitStartMs = Date.now();
    const waitRes = await waitUntilDeadline(deadlineIso, {
      label: "S2 180s Bank S-D payment window",
      signal,
      onTick: async (remainingMs) => {
        await choreography?.setWait(iBack, {
          title: "180s Bank S-D window active",
          detail: "No independent payment attestation submitted; closing fail-closed on expiry",
          startedAtMs: waitStartMs,
          remainingMs,
        });
      },
    });
    await choreography?.clearWait(iBack);
    if (waitRes.exceededCap) throw new Error(waitRes.reason);

    view = await loadMedicalCaseUI(iBack, "claims", claimId, speed, signal);
    const closeBtn = iBack.locator("#medical-review").getByRole("button", { name: "Close timed-out Oracle request", exact: true });
    if (await closeBtn.isVisible().catch(() => false)) {
      const req = iBack.waitForResponse((r) => new URL(r.url()).pathname === "/api/medical/review" && r.request().method() === "POST");
      await presentClick(iBack, closeBtn, { speedKey: speed, signal, choreography });
      const resp = await req;
      if (!resp.ok()) throw new Error(`Close timed-out Oracle request failed: ${await resp.text()}`);
      view = await loadMedicalCaseUI(iBack, "claims", claimId, speed, signal);
      await presentFrameResult(iBack, iBack.locator("#medical-review"), {
        speedKey: speed,
        pauseKind: "afterOracleDecisionMs",
        signal,
        choreography,
      });
    }
  }

  const direct = view.oracle?.decision === "PANEL_REVIEW" && !checkpoint.state.scenarios.S2?.paymentWindow;
  if (direct && !plan.allowHistorical && plan.profile !== "rehearsal") throw new Error("S2 referred directly; payment timeout unavailable.");
  checkpoint.recordScenario("S2", { directReferral: direct });
  let finalView = view;
  if (view.claim.status !== "REJECTED") {
    finalView = await runSealedAuditorPanelUI(ctx, {
      claimId,
      customerKey: "sumit",
      targetOutcome: "REJECT",
      reasonCode: "INSUFFICIENT_REQUIRED_EVIDENCE",
      notes: "The invoice alone does not establish payment. Independent Bank S-D payment attestation is missing from this synthetic case.",
      defaultPassphrase: sc.passphrase,
      segmentId: id,
    });
  }

  if (finalView.claim.status !== "REJECTED") {
    throw new Error(`Expected S2 claim ${claimId} to finish REJECTED, got ${finalView.claim.status}.`);
  }

  checkpoint.recordScenario("S2", {
    finalStatus: finalView.claim.status,
    closedAt: finalView.review?.closedAt ?? new Date().toISOString(),
    appealEligibleUntil: finalView.review?.appealEligibleUntil ?? "",
  });

  let historicalNote = "";
  if (direct) {
    await demonstrateHistoricalExample(ctx, "timeout", { segmentId: id, screenshotPrefix: "s2" });
    historicalNote = " + verified historical 180s Bank S-D timeout example";
  }

  return {
    summary: `S2 claim ${claimId} -> REJECTED (${direct ? "direct referral, no live payment timeout" : "missing payment evidence"}${historicalNote})`,
  };
}
