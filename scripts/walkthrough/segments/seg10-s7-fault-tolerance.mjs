import { STAFF_ACCOUNTS } from "../lib/config.mjs";
import { isOracleFinalized, reconcileClaimStep } from "../lib/ledger-reconcile.mjs";
import { pause, waitUntilDeadline } from "../lib/pacing.mjs";
import {
  confirmPatientPaymentUI,
  ensureOracleRound1CompleteUI,
  loadMedicalCaseUI,
  navigateWorkspaceSection,
  pollCaseUntilUI,
  runCommonStageAUI,
  runSealedAuditorPanelUI,
  signInCustomerUI,
  signInStaffUI,
} from "../lib/ui-actions.mjs";

export const id = "seg10-s7-fault-tolerance";
export const title = "Segment 10 (S7A & S7B) — Oracle Worker Failover (2/3 Quorum vs 1/3 Timeout + Escalation)";
export const priority = "Essential";

export async function run(ctx) {
  const { plan, checkpoint, browser, evidence, terminal, speed, signal } = ctx;
  const sc7A = plan.scenarios.S7A;
  const sc7B = plan.scenarios.S7B;

  terminal.banner("SEGMENT 10 (S7A & S7B): Oracle Distributed Consensus Fault Tolerance");

  let primaryError = null;
  let summary = "";
  try {
    // --- S7A: Explicit 2/3 topology ([oracle1, oracle2]) ---
    const { claimId: claim7A } = await runCommonStageAUI(ctx, sc7A, {
      customerKey: "sumit",
      skipVerifyAssociation: true,
      runOcrDemo: false,
      segmentId: id,
    });

    const iPage = await browser.getRolePage("insurer", {
      expectedWorkspace: "insurer",
      expectedIdentity: STAFF_ACCOUNTS.insurer.displayName,
      authenticateFn: (p) => signInStaffUI(p, "insurer", speed, signal),
    });
    let view7A = await loadMedicalCaseUI(iPage, "claims", claim7A, speed, signal);
    const step7A = reconcileClaimStep(view7A.claim, view7A.oracle);

    if (["UPLOAD_EVIDENCE_OR_CONFIRM_RECEIPT", "WAIT_ORACLE_PENDING"].includes(step7A)) {
      await terminal.ensureWorkerTopology([1, 2], "s7a-2of3");
      await navigateWorkspaceSection(iPage, "insurer", "verification");
      await iPage.getByRole("button", { name: "Refresh status", exact: true }).click();
      await pause(speed, "afterOracleDecisionMs", signal);
      await evidence.captureScreenshot(iPage, id, "s7a-verification-2of3-workers");

      ({ view: view7A } = await ensureOracleRound1CompleteUI(ctx, {
        claimId: claim7A,
        label: "S7A 2-of-3 Oracle quorum Round 1",
        timeoutMs: 120_000,
        speed,
        targetPredicate: (v) =>
          v.oracle?.status === "WAITING_PAYMENT" ||
          v.claim.status === "MEDICAL_REVIEW_REQUIRED" ||
          isOracleFinalized(v.oracle),
      }));
      await evidence.captureScreenshot(iPage, id, "s7a-2of3-consensus-succeeded");
    }

    if (view7A.oracle?.status === "WAITING_PAYMENT") {
      // Guarantee S7A Round 2 also runs under verified 2/3 topology
      await terminal.ensureWorkerTopology([1, 2], "s7a-round2-2of3");
      const bankPage = await browser.getRolePage("bank", {
        expectedWorkspace: "bank",
        expectedIdentity: STAFF_ACCOUNTS.bank.displayName,
        authenticateFn: (p) => signInStaffUI(p, "bank", speed, signal),
      });
      await confirmPatientPaymentUI(bankPage, { claimId: claim7A, claimVersion: view7A.claim.version }, speed, signal);
      const iPage2 = await browser.getRolePage("insurer", {
        expectedWorkspace: "insurer",
        expectedIdentity: STAFF_ACCOUNTS.insurer.displayName,
        authenticateFn: (p) => signInStaffUI(p, "insurer", speed, signal),
      });
      view7A = await pollCaseUntilUI(
        iPage2,
        "claims",
        claim7A,
        (v) => ["APPROVED", "MEDICAL_REVIEW_REQUIRED", "SETTLED"].includes(v.claim.status),
        { label: "S7A 2-of-3 Round 2 completion", timeoutMs: 120_000, speedKey: speed, signal },
      );
    }
    checkpoint.recordScenario("S7A", { finalStatus: view7A.claim.status });

    // --- S7B: Explicit 1/3 topology ([oracle1]) -> Timeout -> Close Request -> +2m Escalate ---
    const { claimId: claim7B } = await runCommonStageAUI(ctx, sc7B, {
      customerKey: "sadik",
      skipVerifyAssociation: true,
      runOcrDemo: false,
      segmentId: id,
    });

    const iPageB = await browser.getRolePage("insurer", {
      expectedWorkspace: "insurer",
      expectedIdentity: STAFF_ACCOUNTS.insurer.displayName,
      authenticateFn: (p) => signInStaffUI(p, "insurer", speed, signal),
    });
    let view7B = await loadMedicalCaseUI(iPageB, "claims", claim7B, speed, signal);
    const step7B = reconcileClaimStep(view7B.claim, view7B.oracle);

    if (["UPLOAD_EVIDENCE_OR_CONFIRM_RECEIPT", "WAIT_ORACLE_PENDING"].includes(step7B)) {
      await terminal.ensureWorkerTopology([1], "s7b-1of3");
      await navigateWorkspaceSection(iPageB, "insurer", "verification");
      await iPageB.getByRole("button", { name: "Refresh status", exact: true }).click();
      await pause(speed, "afterOracleDecisionMs", signal);
      await evidence.captureScreenshot(iPageB, id, "s7b-verification-1of3-quorum-lost");

      if (step7B === "UPLOAD_EVIDENCE_OR_CONFIRM_RECEIPT") {
        // Start claim processing without waiting for consensus (since 1/3 will intentionally timeout!)
        const { startClaimProcessingUI } = await import("../lib/ui-actions.mjs");
        await startClaimProcessingUI(iPageB, claim7B, speed, signal);
      }
      view7B = await loadMedicalCaseUI(iPageB, "claims", claim7B, speed, signal);
    }

    if (view7B.oracle && ["PENDING", "WAITING_PAYMENT"].includes(view7B.oracle.status)) {
      const revRes = await waitUntilDeadline(view7B.oracle.revealDeadline, {
        label: "S7B Oracle reveal timeout (~45s)",
        signal,
      });
      if (revRes.exceededCap) throw new Error(revRes.reason);

      view7B = await loadMedicalCaseUI(iPageB, "claims", claim7B, speed, signal);
      const closeBtn = iPageB.locator("#medical-review").getByRole("button", { name: "Close timed-out Oracle request", exact: true });
      await closeBtn.waitFor({ state: "visible", timeout: 30_000 });
      const req = iPageB.waitForResponse((r) => new URL(r.url()).pathname === "/api/medical/review" && r.request().method() === "POST");
      await closeBtn.click();
      const resp = await req;
      if (!resp.ok()) throw new Error(`S7B Close timed-out Oracle request failed: ${await resp.text()}`);
      view7B = await loadMedicalCaseUI(iPageB, "claims", claim7B, speed, signal);
      await evidence.captureScreenshot(iPageB, id, "s7b-oracle-timeout-closed");
    }

    // Wait 2 minutes until escalationEligibleAt, then Customer escalates
    if (!view7B.claim.medicalEscalatedAt && !["APPROVED", "SETTLEMENT_AUTHORIZED", "SETTLED"].includes(view7B.claim.status)) {

      const sadik = plan.customers.sadik;
      const cPage = await browser.getRolePage("customer_sadik", {
        expectedWorkspace: "policyholder",
        authenticateFn: (p) =>
          signInCustomerUI(p, sadik.email, sadik.fullName, speed, {
            expectedMemberId: checkpoint.state.customers.sadik?.memberId,
            signal,
          }),
      });
      // Only the policyholder response includes this deadline. Refresh readAt after waiting.
      const claimant = await loadMedicalCaseUI(cPage, "claims", claim7B, speed, signal);
      if (claimant.escalationEligibleAt) {
        const escWait = await waitUntilDeadline(claimant.escalationEligibleAt, {
          label: "S7B claimant escalation cooldown", signal,
        });
        if (escWait.exceededCap) throw new Error(escWait.reason);
        await loadMedicalCaseUI(cPage, "claims", claim7B, speed, signal);
      }
      const escBtn = cPage.locator("#medical-review").getByRole("button", { name: "Escalate after processing deadline", exact: true });
      await escBtn.waitFor({ state: "visible", timeout: 45_000 });
      const escReq = cPage.waitForResponse((r) => new URL(r.url()).pathname === "/api/medical/review" && r.request().method() === "POST");
      await escBtn.click();
      const escResp = await escReq;
      if (!escResp.ok()) throw new Error(`S7B Escalate failed: ${await escResp.text()}`);
      await pause(speed, "afterActionMs", signal);
      await evidence.captureScreenshot(cPage, id, "s7b-claimant-escalated");
    }

    const iPageEscPanel = await browser.getRolePage("insurer", {
      expectedWorkspace: "insurer",
      expectedIdentity: STAFF_ACCOUNTS.insurer.displayName,
      authenticateFn: (p) => signInStaffUI(p, "insurer", speed, signal),
    });
    let escPanelView = await loadMedicalCaseUI(iPageEscPanel, "claims", claim7B, speed, signal);
    if (!["APPROVED", "SETTLEMENT_AUTHORIZED", "SETTLED", "REJECTED"].includes(escPanelView.claim.status)) {
      escPanelView = await runSealedAuditorPanelUI(ctx, {
        claimId: claim7B,
        customerKey: "sadik",
        targetOutcome: "APPROVE",
        reasonCode: "TERMS_AND_EVIDENCE_SUPPORT",
        notes: "Escalated claim after Oracle unavailability verified manually against Hospital 2 intake.",
        defaultPassphrase: sc7B.passphrase,
        escalated: true,
        segmentId: id,
      });
    }
    checkpoint.recordScenario("S7B", { finalStatus: escPanelView.claim.status });

    summary = `S7A (2/3 quorum)=${view7A.claim.status}; S7B (1/3 timeout+escalated)=${escPanelView.claim.status}`;
  } catch (err) {
    primaryError = err;
  } finally {
    // Verified 3/3 restoration ALWAYS runs and propagates any failure loudly
    let restoreErr = null;
    try {
      const postHealth = await terminal.restoreAllWorkersVerified("seg10-restore");
      console.log(`[seg10] Verified 3/3 workers post-restoration: ${postHealth.workers.join(", ")}`);
    } catch (err) {
      restoreErr = err;
      checkpoint.mutate((s) => {
        s.errors.push({ at: new Date().toISOString(), segmentId: id, message: `Worker restoration failed: ${err.message}` });
      });
    }
    if (restoreErr) {
      if (primaryError) {
        throw new Error(`${primaryError.message} | PLUS verified worker restoration failed: ${restoreErr.message}`);
      }
      throw restoreErr;
    }
    if (primaryError) {
      throw primaryError;
    }
  }

  return { summary };
}
