import { readFileSync } from "node:fs";
import path from "node:path";
import { STAFF_ACCOUNTS } from "../lib/config.mjs";
import { presentClick, presentFrameResult, presentSelect, presentType } from "../lib/choreography.mjs";
import { isOracleFinalized } from "../lib/ledger-reconcile.mjs";
import { pause } from "../lib/pacing.mjs";
import {
  authorizeAndConfirmSettlementUI,
  confirmPatientPaymentUI,
  confirmReceiptDetailsUI,
  ensureOracleRound1CompleteUI,
  loadMedicalCaseUI,
  pollCaseUntilUI,
  runSealedAuditorPanelUI,
  signInCustomerUI,
  signInStaffUI,
  uploadEncryptedEvidenceUI,
} from "../lib/ui-actions.mjs";

export const id = "seg06-s3b-appeal-isolation";
export const title = "Segment 6 (S3B) — Immediate Appeal v2 + Unassigned Auditor Access Denial -> Settled";
export const priority = "Essential";

export async function run(ctx) {
  const { plan, checkpoint, browser, terminal, evidence, speed, signal, choreography } = ctx;
  const sc3A = plan.scenarios.S3A;
  const sc3B = plan.scenarios.S3B;
  const cust = plan.customers.abdullah;
  const s3aState = checkpoint.state.scenarios.S3A;
  const claimId = s3aState?.claimId;
  if (!claimId) {
    throw new Error("S3B requires S3A claimId from seg05-s3a-mismatch.");
  }

  await terminal.banner(`SEGMENT 6 (S3B): Immediate Appeal (v2) + Role-Based Access Denial (${claimId})`);

  const cPage = await browser.getRolePage("customer_abdullah", {
    expectedWorkspace: "policyholder",
    authenticateFn: (p) =>
      signInCustomerUI(p, cust.email, cust.fullName, speed, {
        expectedMemberId: checkpoint.state.customers.abdullah?.memberId,
        signal,
      }),
  });
  await choreography?.setStage(cPage, {
    scenario: "S3B · Claim Appeal (Version 2)",
    role: `Customer (${cust.fullName})`,
    action: "Submitting appeal & corrected BDT 12,500.00 invoice",
    progress: "Phase · Appeal Filing",
  });
  let cView = await loadMedicalCaseUI(cPage, "claims", claimId, speed, signal);

  // 1. File appeal if still version 1 REJECTED
  if (cView.claim.version === 1 && cView.claim.status === "REJECTED") {
    const reviewCard = cPage.locator("#medical-review");
    const reasonSelect = reviewCard.getByLabel("Disputed rejection");
    const firstOpt = await reasonSelect.locator("option").nth(1).getAttribute("value");
    if (!firstOpt) throw new Error("No reject decision option available to dispute in S3B.");
    await presentSelect(cPage, reasonSelect, firstOpt, { speedKey: speed, signal, choreography });

    await presentType(
      cPage,
      reviewCard.getByLabel("What changed?"),
      "Verified CMH invoice for BDT 12,500.00 matching Hospital intake.",
      { speedKey: speed, signal, choreography },
    );
    await reviewCard.getByLabel("New appeal document").setInputFiles({
      name: path.basename(sc3B.pdfPath),
      mimeType: "application/pdf",
      buffer: readFileSync(sc3B.pdfPath),
    });

    await choreography?.setWait(cPage, { title: "Filing medical appeal", detail: "Creating claim version 2 on Hyperledger Fabric" });
    const req = cPage.waitForResponse((r) => new URL(r.url()).pathname === "/api/medical/review" && r.request().method() === "POST");
    await presentClick(cPage, reviewCard.getByRole("button", { name: "File medical appeal", exact: true }), {
      speedKey: speed,
      signal,
      choreography,
    });
    const resp = await req;
    await choreography?.clearWait(cPage);
    if (!resp.ok()) throw new Error(`File medical appeal failed: ${await resp.text()}`);
    await pause(speed, "afterActionMs", signal);
    cView = await loadMedicalCaseUI(cPage, "claims", claimId, speed, signal);
    await presentFrameResult(cPage, cPage.locator("#medical-review"), {
      speedKey: speed,
      pauseKind: "afterActionMs",
      signal,
      choreography,
    });
    checkpoint.recordScenario("S3B", {
      claimId,
      customerKey: "abdullah",
      customerName: cust.fullName,
      claimVersion: cView.claim.version,
      invoiceNumber: sc3B.invoiceNumber,
      payableBdt: sc3B.expectedPayableBdt,
    });
  }

  // 2. Upload v2 APPEAL_DOCUMENT & confirm v2 receipt details
  const hasAppealDoc = (cView.documents ?? []).some(
    (d) => d.id === sc3B.evidenceId || (d.documentType === "APPEAL_DOCUMENT" && d.claimVersion === cView.claim.version),
  );
  if (!hasAppealDoc) {
    await uploadEncryptedEvidenceUI(
      cPage,
      {
        claimId,
        evidenceId: sc3B.evidenceId,
        documentType: "APPEAL_DOCUMENT",
        pdfPath: sc3B.pdfPath,
        passphrase: sc3B.passphrase,
      },
      speed,
      signal,
    );
    await confirmReceiptDetailsUI(
      cPage,
      {
        claimId,
        evidenceId: sc3B.evidenceId,
        invoiceNumber: sc3B.invoiceNumber,
        billBdt: sc3B.receiptBillBdt,
      },
      speed,
      signal,
    );
    cView = await loadMedicalCaseUI(cPage, "claims", claimId, speed, signal);
  } else if (cView.claim.status === "APPEAL_SUBMITTED" && (!cView.oracle || cView.oracle.claimVersion !== cView.claim.version)) {
    const receiptPanel = cPage.locator("section.receiptConfirmationPanel");
    if (await receiptPanel.isVisible().catch(() => false)) {
      await confirmReceiptDetailsUI(
        cPage,
        {
          claimId,
          evidenceId: sc3B.evidenceId,
          invoiceNumber: sc3B.invoiceNumber,
          billBdt: sc3B.receiptBillBdt,
        },
        speed,
        signal,
      );
    }
  }

  // 3. Reconciled v2 Oracle Round 1 & Bank S-D Round 2
  let { view: iView } = await ensureOracleRound1CompleteUI(ctx, {
    claimId,
    label: "S3B Round 1 appeal verification",
    timeoutMs: 120_000,
    speed,
    targetPredicate: (v) =>
      v.oracle?.status === "WAITING_PAYMENT" ||
      isOracleFinalized(v.oracle) ||
      ["MEDICAL_REVIEW_REQUIRED", "MEDICAL_REVIEW_PREPARING", "UNDER_REVIEW", "APPROVED", "SETTLEMENT_AUTHORIZED", "SETTLED"].includes(v.claim.status),
  });

  if (iView.oracle?.status === "WAITING_PAYMENT") {
    const bankPage = await browser.getRolePage("bank", {
      expectedWorkspace: "bank",
      expectedIdentity: STAFF_ACCOUNTS.bank.displayName,
      authenticateFn: (p) => signInStaffUI(p, "bank", speed, signal),
    });
    await confirmPatientPaymentUI(bankPage, { claimId, claimVersion: iView.claim.version }, speed, signal);

    const iPage2 = await browser.getRolePage("insurer", {
      expectedWorkspace: "insurer",
      expectedIdentity: STAFF_ACCOUNTS.insurer.displayName,
      authenticateFn: (p) => signInStaffUI(p, "insurer", speed, signal),
    });
    iView = await pollCaseUntilUI(
      iPage2,
      "claims",
      claimId,
      (v) => v.claim.status === "MEDICAL_REVIEW_REQUIRED" || v.claim.status === "APPROVED",
      { label: "S3B Round 2 mandatory appeal panel referral", timeoutMs: 120_000, speedKey: speed, signal },
    );
    await evidence.captureScreenshot(iPage2, id, "s3b-mandatory-appeal-panel");
  }

  // 4. Panel review + explicit Unassigned Auditor Access Denial clip
  if (!["APPROVED", "SETTLEMENT_AUTHORIZED", "SETTLED"].includes(iView.claim.status)) {
    await choreography?.setStage(null, {
      scenario: "S3B · Appeal Panel + Access Control",
      role: "Unassigned / Assigned Auditors",
      action: "Demonstrating 403 access denial & fresh 4-of-6 appeal ballot",
      progress: "Phase · Role Isolation & Voting",
    });
    await runSealedAuditorPanelUI(ctx, {
      claimId,
      customerKey: "abdullah",
      targetOutcome: "APPROVE",
      reasonCode: "TERMS_AND_EVIDENCE_SUPPORT",
      notes: "The corrected appeal invoice of BDT 12,500.00 matches the verified hospital intake and supports the quoted diagnostic benefit.",
      passphraseByEvidenceId: {
        [sc3A.evidenceId]: sc3A.passphrase,
        [sc3B.evidenceId]: sc3B.passphrase,
      },
      defaultPassphrase: sc3B.passphrase,
      demoRoleIsolation: true,
      segmentId: id,
    });
  }

  // 5. Settlement to Abdullah
  await authorizeAndConfirmSettlementUI(ctx, {
    claimId,
    customerKey: "abdullah",
    bankReference: sc3B.bankReference,
    segmentId: id,
    screenshotPrefix: "s3b-appeal",
  });

  checkpoint.recordScenario("S3B", { finalStatus: "SETTLED" });
  return { summary: `S3B Appeal v2 (${claimId}) -> Role-Denial verified + Panel APPROVED -> SETTLED` };
}
