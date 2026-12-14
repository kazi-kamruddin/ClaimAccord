import { REPO_ROOT, STAFF_ACCOUNTS } from "../lib/config.mjs";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { hydrateAuditSeedShare, prepareAuditSeedShare } from "../lib/crypto-vault.mjs";
import { presentClick, presentFrameResult, presentType } from "../lib/choreography.mjs";
import { demonstrateHistoricalExample } from "../lib/historical-showcase.mjs";
import { computeMedicalEpisodeId, isOracleFinalized, readBankCenterStrict, readMedicalIntakeStrict } from "../lib/ledger-reconcile.mjs";
import { waitUntilDeadline } from "../lib/pacing.mjs";
import {
  acquireMedicalPolicyUI,
  confirmPatientPaymentUI,
  ensureOracleRound1CompleteUI,
  loadMedicalCaseUI,
  navigateWorkspaceSection,
  payFirstPremiumOtpUI,
  pollCaseUntilUI,
  prepareAndSubmitClaimUI,
  runCommonStageAUI,
  runSealedAuditorPanelUI,
  saveHospitalEpisodeUI,
  signInCustomerUI,
  signInStaffUI,
  verifyOrRevokeAssociationUI,
} from "../lib/ui-actions.mjs";

export const id = "seg12-supplementary";
export const title = "Segment 12 (S8, S9 & Governance) — Audit Sampling, Approval Retirement, Waiting Guard & E4 Governance";
export const priority = "Supplementary";

function toLocalDateTimeInputValue(dateObj) {
  const pad = (n) => String(n).padStart(2, "0");
  return (
    `${dateObj.getFullYear()}-${pad(dateObj.getMonth() + 1)}-${pad(dateObj.getDate())}` +
    `T${pad(dateObj.getHours())}:${pad(dateObj.getMinutes())}`
  );
}

async function openAuditCardAndRead(page, periodId, speed = "fast", signal, choreography = null) {
  const details = page.locator("details.auditPeriodCard");
  const isOpen = await details.getAttribute("open");
  if (isOpen === null) {
    await presentClick(page, details.locator("summary"), { speedKey: speed, signal, choreography });
  }
  await details.getByLabel("Audit period ID", { exact: true }).fill(periodId);
  const readBtn = details.getByRole("button", { name: "Read period", exact: true });
  await presentClick(page, readBtn, { speedKey: speed, signal, choreography });
  return details;
}

export async function run(ctx) {
  const { plan, checkpoint, terminal, choreography } = ctx;
  await terminal.banner("SEGMENT 12: S8 Audit Sampling, S9 Approval Retirement, Waiting Guard & Governance");

  const s8Cust = checkpoint.state.customers.s8Audit ?? {
    ...plan.supplementary.s8AuditSampling,
    status: "ACTIVE",
  };
  const s9Cust = checkpoint.state.customers.s9Retire ?? {
    ...plan.supplementary.s9ApprovalRetire,
    status: "ACTIVE",
  };
  checkpoint.recordCustomer("s8Audit", s8Cust);
  checkpoint.recordCustomer("s9Retire", s9Cust);

  // =========================================================================
  // PART A: S8 Medical Audit Sampling (8 min total: +3m start / +6m end / 2m grace)
  // =========================================================================
  const auditPrediction = checkpoint.state.liveE4Report?.rows?.find(r => r.id.startsWith("S8_"));
  if ((plan.profile === "rehearsal" || plan.allowHistorical) && auditPrediction?.ood && !checkpoint.state.scenarios.S8?.claimId) {
    console.warn("S8 deferred: E4 predicts direct referral, so no auto-approved claim is available for sampling.");
    await demonstrateHistoricalExample(ctx, "audit", { segmentId: id, screenshotPrefix: "s8" });
    checkpoint.recordScenario("S8", {
      finalStatus: "DEFERRED_OOD",
      note: "Deferred due to OOD; verified historical AUDIT_SEED_DEFAULTED example displayed",
    });
  } else {
    await runAudit(ctx);
  }
  if (!checkpoint.state.scenarios.S9?.retiredHash) await runRetirement(ctx, s9Cust);
  return runWaitingAndGovernance(ctx);
}

async function runAudit(ctx) {
  const { plan, checkpoint, browser, evidence, speed, vault, signal, choreography } = ctx;
  await choreography?.setStage(null, {
    scenario: "S8 · Medical Audit Sampling",
    role: "Insurer / Auditor / Hospital",
    action: "Proposing 3-org seed-commit random audit sampling period",
    progress: "Phase · Audit Sampling Setup",
  });
  const sc8 = plan.scenarios.S8;
  const { claimId: claim8 } = await runCommonStageAUI(ctx, sc8, {
    customerKey: "s8Audit",
    runOcrDemo: false,
    segmentId: id,
  });

  const periodId = plan.auditPeriodId;
  const baseMs = Math.ceil(Date.now() / 60_000) * 60_000;
  const startsDate = new Date(baseMs + 3 * 60_000);
  const endsDate = new Date(baseMs + 6 * 60_000);
  const startsAtIso = startsDate.toISOString();
  const endsAtIso = endsDate.toISOString();

  // 1. Insurer proposes period + vault-persisted InsurerMSP seed share commit
  const iPage = await browser.getRolePage("insurer", {
    expectedWorkspace: "insurer",
    expectedIdentity: STAFF_ACCOUNTS.insurer.displayName,
    authenticateFn: (p) => signInStaffUI(p, "insurer", speed, signal),
  });
  await navigateWorkspaceSection(iPage, "insurer", "claims");
  const iAudit = iPage.locator("details.auditPeriodCard");
  if ((await iAudit.getAttribute("open")) === null) await iAudit.locator("summary").click();
  await iAudit.getByLabel("Audit period ID", { exact: true }).fill(periodId);
  await iAudit.locator('input[name="start"]').fill(toLocalDateTimeInputValue(startsDate));
  await iAudit.locator('input[name="end"]').fill(toLocalDateTimeInputValue(endsDate));
  await iAudit.locator('input[name="rate"]').fill("10000");
  await iAudit.locator('input[name="grace"]').fill("2");

  const propReq = iPage.waitForResponse((r) => new URL(r.url()).pathname === "/api/medical/audit-period" && r.request().method() === "POST");
  await iAudit.getByRole("button", { name: "Propose period", exact: true }).click();
  const propResp = await propReq;
  if (!propResp.ok()) throw new Error(`Propose audit period failed: ${await propResp.text()}`);

  if (vault) await prepareAuditSeedShare(vault, iPage, { organization: STAFF_ACCOUNTS.insurer.organization, periodId });
  const commitInsReq = iPage.waitForResponse((r) => new URL(r.url()).pathname === "/api/medical/audit-period" && r.request().method() === "POST");
  await iAudit.getByRole("button", { name: "Commit seed share", exact: true }).click();
  if (!(await commitInsReq).ok()) throw new Error("Insurer commit seed share failed");
  await browser.saveStorage("insurer");

  // 2. Auditor vault-persisted share commit strictly before StartsAt
  const aPage = await browser.getRolePage("auditor1", {
    expectedWorkspace: "auditor",
    expectedIdentity: STAFF_ACCOUNTS.auditor1.displayName,
    authenticateFn: (p) => signInStaffUI(p, "auditor1", "fast", signal),
  });
  await navigateWorkspaceSection(aPage, "auditor", "reviews");
  const aAudit = await openAuditCardAndRead(aPage, periodId, "fast", signal);
  const aCommitBtn = aAudit.getByRole("button", { name: "Commit seed share", exact: true });
  await aCommitBtn.waitFor({ state: "visible", timeout: 25_000 });
  if (vault) await prepareAuditSeedShare(vault, aPage, { organization: STAFF_ACCOUNTS.auditor1.organization, periodId });
  await aCommitBtn.click();
  await aAudit.getByText(/Action confirmed\./).waitFor({ state: "visible", timeout: 25_000 });
  await browser.saveStorage("auditor1");

  // 3. Hospital 2 vault-persisted share commit strictly before StartsAt
  const hPage = await browser.getRolePage("hospital2", {
    expectedWorkspace: "hospital",
    expectedIdentity: STAFF_ACCOUNTS.hospital2.displayName,
    authenticateFn: (p) => signInStaffUI(p, "hospital2", "fast", signal),
  });
  await navigateWorkspaceSection(hPage, "hospital", "registry");
  const hAudit = await openAuditCardAndRead(hPage, periodId, "fast", signal);
  const hCommitBtn = hAudit.getByRole("button", { name: "Commit seed share", exact: true });
  await hCommitBtn.waitFor({ state: "visible", timeout: 25_000 });
  if (vault) await prepareAuditSeedShare(vault, hPage, { organization: STAFF_ACCOUNTS.hospital2.organization, periodId });
  await hCommitBtn.click();
  await hAudit.getByText(/3 of 3 commitments/).waitFor({ state: "visible", timeout: 25_000 });
  await browser.saveStorage("hospital2");
  await evidence.captureScreenshot(hPage, id, "s8-audit-3of3-seed-commits");

  // 4. Wait until StartsAt, then Open period and freeze S8 claim
  const s8StartMs = Date.now();
  await waitUntilDeadline(startsAtIso, {
    label: "S8 audit period start",
    signal,
    onTick: async (remainingMs) => {
      await choreography?.setWait(null, {
        title: "Awaiting S8 audit period start",
        detail: "3-of-3 organization seed commitments locked on Fabric",
        startedAtMs: s8StartMs,
        remainingMs,
      });
    },
  });
  await choreography?.clearWait(null);
  const iPageOpen = await browser.getRolePage("insurer", {
    expectedWorkspace: "insurer",
    expectedIdentity: STAFF_ACCOUNTS.insurer.displayName,
    authenticateFn: (p) => signInStaffUI(p, "insurer", speed, signal),
  });
  const iAuditOpen = await openAuditCardAndRead(iPageOpen, periodId, speed, signal, choreography);
  const openBtn = iAuditOpen.getByRole("button", { name: "Open period and freeze claim versions", exact: true });
  await openBtn.waitFor({ state: "visible", timeout: 25_000 });
  await presentClick(iPageOpen, openBtn, { speedKey: speed, signal, choreography });
  await iAuditOpen.getByText(/Action confirmed\./).waitFor({ state: "visible", timeout: 25_000 });

  // 5. Run S8 through Oracle + Bank S-D -> MEDICAL_AUDIT_PENDING
  let { view: s8View } = await ensureOracleRound1CompleteUI(ctx, {
    claimId: claim8,
    label: "S8 Round 1 REQUEST_EVIDENCE",
    timeoutMs: 120_000,
    speed,
    targetPredicate: (v) =>
      v.oracle?.status === "WAITING_PAYMENT" ||
      v.claim.status === "MEDICAL_AUDIT_PENDING" ||
      isOracleFinalized(v.oracle),
  });
  if (s8View.oracle?.status === "WAITING_PAYMENT") {
    const bankPage = await browser.getRolePage("bank", {
      expectedWorkspace: "bank",
      expectedIdentity: STAFF_ACCOUNTS.bank.displayName,
      authenticateFn: (p) => signInStaffUI(p, "bank", speed, signal),
    });
    await confirmPatientPaymentUI(bankPage, { claimId: claim8, claimVersion: s8View.claim.version }, speed, signal);
    const iCheck = await browser.getRolePage("insurer", {
      expectedWorkspace: "insurer",
      expectedIdentity: STAFF_ACCOUNTS.insurer.displayName,
      authenticateFn: (p) => signInStaffUI(p, "insurer", speed, signal),
    });
    s8View = await pollCaseUntilUI(
      iCheck,
      "claims",
      claim8,
      (v) => v.claim.status === "MEDICAL_AUDIT_PENDING" || v.claim.status === "MEDICAL_REVIEW_REQUIRED",
      { label: "S8 MEDICAL_AUDIT_PENDING hold", timeoutMs: 120_000, speedKey: speed, signal },
    );
  }
  if (s8View.claim.status !== "MEDICAL_AUDIT_PENDING") {
    throw new Error(`Expected S8 claim ${claim8} in MEDICAL_AUDIT_PENDING, got ${s8View.claim.status}`);
  }
  await evidence.captureScreenshot(
    await browser.getRolePage("insurer", {
      expectedWorkspace: "insurer",
      expectedIdentity: STAFF_ACCOUNTS.insurer.displayName,
      authenticateFn: (p) => signInStaffUI(p, "insurer", speed, signal),
    }),
    id,
    "s8-claim-held-audit-pending",
  );

  // 6. Wait until EndsAt, hydrate & reveal all 3 shares, finalize, and resolve S8 claim
  const s8EndMs = Date.now();
  await waitUntilDeadline(endsAtIso, {
    label: "S8 audit period end (for seed reveal)",
    signal,
    onTick: async (remainingMs) => {
      await choreography?.setWait(null, {
        title: "Audit sampling window open",
        detail: "Waiting for period end before revealing 3 organization seed shares",
        startedAtMs: s8EndMs,
        remainingMs,
      });
    },
  });
  await choreography?.clearWait(null);
  for (const [roleKey, sec, ws, org] of [
    ["insurer", "claims", "insurer", STAFF_ACCOUNTS.insurer.organization],
    ["auditor1", "reviews", "auditor", STAFF_ACCOUNTS.auditor1.organization],
    ["hospital2", "registry", "hospital", STAFF_ACCOUNTS.hospital2.organization],
  ]) {
    const p = await browser.getRolePage(roleKey, {
      expectedWorkspace: ws,
      expectedIdentity: STAFF_ACCOUNTS[roleKey].displayName,
      authenticateFn: (pg) => signInStaffUI(pg, roleKey, "fast", signal),
    });
    await navigateWorkspaceSection(p, ws, sec);
    const card = await openAuditCardAndRead(p, periodId, "fast", signal);
    const revBtn = card.getByRole("button", { name: "Reveal seed share", exact: true });
    if (await revBtn.isVisible().catch(() => false)) {
      if (vault) await hydrateAuditSeedShare(vault, p, { organization: org, periodId });
      await revBtn.click();
      await card.getByText(/Action confirmed\./).waitFor({ state: "visible", timeout: 25_000 });
      await browser.saveStorage(roleKey);
    }
  }

  const iPageFin = await browser.getRolePage("insurer", {
    expectedWorkspace: "insurer",
    expectedIdentity: STAFF_ACCOUNTS.insurer.displayName,
    authenticateFn: (p) => signInStaffUI(p, "insurer", speed, signal),
  });
  const iAuditFin = await openAuditCardAndRead(iPageFin, periodId, speed, signal);
  await iAuditFin.getByRole("button", { name: "Finalize audit period", exact: true }).click();
  await iAuditFin.getByText(/Action confirmed\./).waitFor({ state: "visible", timeout: 25_000 });
  await iAuditFin.getByLabel("Held claim ID", { exact: true }).fill(claim8);
  await iAuditFin.getByRole("button", { name: "Resolve audit selection", exact: true }).click();
  await iAuditFin.getByText(/Audit selection resolved/).waitFor({ state: "visible", timeout: 25_000 });
  s8View = await loadMedicalCaseUI(iPageFin, "claims", claim8, speed, signal);
  if (s8View.claim.status === "MEDICAL_AUDIT_PENDING") {
    throw new Error(`Expected S8 claim ${claim8} to resolve out of MEDICAL_AUDIT_PENDING.`);
  }
  await evidence.captureScreenshot(iPageFin, id, "s8-audit-resolved");
  checkpoint.recordScenario("S8", { finalStatus: s8View.claim.status });
}

async function runRetirement(ctx, s9Cust) {
  const { plan, checkpoint, browser, evidence, speed, signal, choreography } = ctx;

  // =========================================================================
  // PART B: S9 Unpaid Approval Retirement (on s9Retire)
  // =========================================================================
  await choreography?.setStage(null, {
    scenario: "S9 · Unpaid Approval Retirement",
    role: "Hospital / Customer / Insurer",
    action: "Demonstrating association revocation & unpaid approval retirement",
    progress: "Phase · Governance Retirement",
  });
  const sc9 = plan.scenarios.S9;
  const prior = checkpoint.state.scenarios.S9;
  const { claimId: claim9, episodeId: ep9 } = prior?.revocationStarted ? prior : await runCommonStageAUI(ctx, sc9, {
    customerKey: "s9Retire",
    runOcrDemo: false,
    segmentId: id,
  });

  let { view: s9View } = await ensureOracleRound1CompleteUI(ctx, {
    claimId: claim9,
    label: "S9 Round 1",
    timeoutMs: 120_000,
    speed,
    targetPredicate: (v) =>
      v.oracle?.status === "WAITING_PAYMENT" ||
      ["APPROVED", "MEDICAL_REVIEW_REQUIRED"].includes(v.claim.status) ||
      isOracleFinalized(v.oracle),
  });
  if (s9View.oracle?.status === "WAITING_PAYMENT") {
    const bankPage = await browser.getRolePage("bank", {
      expectedWorkspace: "bank",
      expectedIdentity: STAFF_ACCOUNTS.bank.displayName,
      authenticateFn: (p) => signInStaffUI(p, "bank", speed, signal),
    });
    await confirmPatientPaymentUI(bankPage, { claimId: claim9, claimVersion: s9View.claim.version }, speed, signal);
    const iPage9b = await browser.getRolePage("insurer", {
      expectedWorkspace: "insurer",
      expectedIdentity: STAFF_ACCOUNTS.insurer.displayName,
      authenticateFn: (p) => signInStaffUI(p, "insurer", speed, signal),
    });
    s9View = await pollCaseUntilUI(
      iPage9b,
      "claims",
      claim9,
      (v) => ["APPROVED", "MEDICAL_REVIEW_REQUIRED"].includes(v.claim.status),
      { label: "S9 APPROVED (unpaid)", timeoutMs: 120_000, speedKey: speed, signal },
    );
  }
  if (s9View.claim.medicalRetirementHash) {
    checkpoint.recordScenario("S9", { finalStatus: s9View.claim.status, retiredHash: s9View.claim.medicalRetirementHash });
    return;
  }
  if ((plan.profile === "rehearsal" || plan.allowHistorical) && s9View.oracle?.decision === "PANEL_REVIEW" && s9View.claim.status !== "APPROVED") {
    s9View = await runSealedAuditorPanelUI(ctx, {
      claimId: claim9, customerKey: "s9Retire", targetOutcome: "APPROVE",
      reasonCode: "TERMS_AND_EVIDENCE_SUPPORT",
      notes: "The synthetic diagnostic invoice matches the verified hospital intake and the policy terms support reimbursement.",
      defaultPassphrase: sc9.passphrase, segmentId: id,
    });
  }
  if (s9View.claim.status !== "APPROVED") {
    throw new Error(`Expected S9 claim ${claim9} to reach unpaid APPROVED prior to retirement, got ${s9View.claim.status}.`);
  }

  const resolvedS9 = checkpoint.state.customers.s9Retire ?? s9Cust;
  const insurer = await browser.getRolePage("insurer", {
    expectedWorkspace: "insurer",
    expectedIdentity: STAFF_ACCOUNTS.insurer.displayName,
    authenticateFn: (p) => signInStaffUI(p, "insurer", speed, signal),
  });
  const episode = (await readMedicalIntakeStrict(insurer)).episodes.find(e => e.id === ep9);
  if (!episode || (episode.associationStatus === "VERIFIED" && episode.beneficiaryId !== resolvedS9.memberId)) {
    throw new Error("Cannot reconcile S9 patient association");
  }
  checkpoint.recordScenario("S9", {revocationStarted: true});
  if (episode.associationStatus === "VERIFIED") await verifyOrRevokeAssociationUI(
    insurer,
    {
      episodeId: ep9,
      memberId: resolvedS9.memberId,
      decision: "REVOKE",
      decisionBasis: "Simulated clerical association revocation prior to payout transfer",
    },
    speed,
    signal,
  );
  const iPage9c = await browser.getRolePage("insurer", {
    expectedWorkspace: "insurer",
    expectedIdentity: STAFF_ACCOUNTS.insurer.displayName,
    authenticateFn: (p) => signInStaffUI(p, "insurer", speed, signal),
  });
  s9View = await loadMedicalCaseUI(iPage9c, "claims", claim9, speed, signal);
  const retireDetails = iPage9c.locator("#medical-review details").filter({ hasText: "Retire an invalidated approval" });
  await retireDetails.waitFor({ state: "visible", timeout: 25_000 });
  await presentClick(iPage9c, retireDetails.locator("summary"), { speedKey: speed, signal, choreography });
  await presentType(
    iPage9c,
    retireDetails.getByLabel("Retirement reason"),
    "Association revoked before any settlement transfer occurred.",
    { speedKey: speed, signal, choreography },
  );
  const retReq = iPage9c.waitForResponse((r) => new URL(r.url()).pathname === "/api/medical/review" && r.request().method() === "POST");
  await presentClick(iPage9c, retireDetails.getByRole("button", { name: "Retire approval and release cover", exact: true }), {
    speedKey: speed,
    signal,
    choreography,
  });
  const retResp = await retReq;
  if (!retResp.ok()) throw new Error(`Retire approval failed: ${await retResp.text()}`);
  s9View = await loadMedicalCaseUI(iPage9c, "claims", claim9, speed, signal);
  if (!s9View.claim.medicalRetirementHash) {
    throw new Error(`Expected S9 claim ${claim9} to record medicalRetirementHash after retirement.`);
  }
  await presentFrameResult(iPage9c, iPage9c.locator("#medical-review"), {
    speedKey: speed,
    pauseKind: "afterCertificateMs",
    signal,
    choreography,
  });
  await evidence.captureScreenshot(iPage9c, id, "s9-approval-retired");
  checkpoint.recordScenario("S9", { finalStatus: s9View.claim.status, retiredHash: s9View.claim.medicalRetirementHash });
}

export function waitingPeriodRefusal(text, logDir = path.join(REPO_ROOT, "data/dev-lite/logs")) {
  const reason = /waiting period|outside paid eligible coverage/i;
  if (reason.test(text)) return true;
  const ref = /^Ledger rejected the request \(ref ([a-f0-9-]{36})\)$/i.exec(text.trim())?.[1];
  if (!ref) return false;
  // The web client shows only a reference for unlisted peer errors. Match that
  // exact event locally and never copy other log details into the run report.
  for (const file of readdirSync(logDir).filter(name => name.endsWith("-web.err.log")).sort().reverse()) {
    const log = readFileSync(path.join(logDir, file), "utf8");
    const event = log.split("Ledger rejected request {").slice(1)
      .map(block => block.split(/\r?\n\}/, 1)[0])
      .find(block => block.includes("reference: '" + ref + "'"));
    if (event) return reason.test(event);
  }
  return false;
}

async function runWaitingAndGovernance(ctx) {
  const { plan, checkpoint, browser, evidence, speed, signal, choreography } = ctx;

  // =========================================================================
  // PART C: Waiting-Period Enforcement (HLT-SRG-2026 Surgical Shield on Rakibul)
  // =========================================================================
  await choreography?.setStage(null, {
    scenario: "Governance · Waiting-Period Guard",
    role: "Customer (Rakibul)",
    action: "Verifying on-chain 30-day Surgery waiting-period enforcement",
    progress: "Phase · Coverage Guard",
  });
  const rakibul = plan.customers.rakibul;
  const savedRak = checkpoint.state.customers.rakibul ?? rakibul;
  if (savedRak?.memberId && !checkpoint.state.scenarios.WAITING_PERIOD?.rejectedAsExpected) {
    const cRak = await browser.getRolePage("customer_rakibul", {
      expectedWorkspace: "policyholder",
      authenticateFn: (p) =>
        signInCustomerUI(p, rakibul.email, rakibul.fullName, speed, {
          expectedMemberId: savedRak.memberId,
          signal,
        }),
    });
    const endDateObj = new Date(Date.parse(plan.serviceDate + "T00:00:00Z"));
    endDateObj.setUTCFullYear(endDateObj.getUTCFullYear() + 1);
    endDateObj.setUTCDate(endDateObj.getUTCDate() - 1);
    const policies = (await readBankCenterStrict(cRak)).policies.filter(p => p.packageId === "HLT-SRG-2026" && p.startDate === plan.serviceDate);
    if (policies.length > 1) throw new Error("Ambiguous surgery policy");
    const srgPolicyId = policies[0]?.id ?? await acquireMedicalPolicyUI(
      cRak,
      { packageId: "HLT-SRG-2026", startDate: plan.serviceDate, endDate: endDateObj.toISOString().slice(0, 10) },
      speed,
      signal,
    );
    await payFirstPremiumOtpUI(cRak, srgPolicyId, speed, signal);

    const inspect = await browser.getRolePage("insurer", {
      expectedWorkspace: "insurer",
      expectedIdentity: STAFF_ACCOUNTS.insurer.displayName,
      authenticateFn: (p) => signInStaffUI(p, "insurer", speed, signal),
    });
    const ref = `CMH-SRG-${plan.dateCompact}-${plan.tag}`;
    const existing = (await readMedicalIntakeStrict(inspect)).episodes.find(
      (e) => e.id === computeMedicalEpisodeId(STAFF_ACCOUNTS.hospital2.hospitalId, ref),
    );
    const hospSurg = await browser.getRolePage("hospital2", {
      expectedWorkspace: "hospital",
      expectedIdentity: STAFF_ACCOUNTS.hospital2.displayName,
      authenticateFn: (p) => signInStaffUI(p, "hospital2", speed, signal),
    });
    const surgEp = existing ?? await saveHospitalEpisodeUI(
      hospSurg,
      {
        episodeReference: ref,
        memberId: savedRak.memberId,
        service: "SURGERY",
        serviceDate: plan.serviceDate,
        billBdt: "45000.00",
        diagnosisCode: "K80.2",
      },
      speed,
      signal,
    );
    await verifyOrRevokeAssociationUI(
      await browser.getRolePage("insurer", {
        expectedWorkspace: "insurer",
        expectedIdentity: STAFF_ACCOUNTS.insurer.displayName,
        authenticateFn: (p) => signInStaffUI(p, "insurer", speed, signal),
      }),
      {
        episodeId: surgEp.id,
        memberId: savedRak.memberId,
        decision: "VERIFY",
        decisionBasis: "Same-day SURGERY intake to verify 30-day waiting period guard",
      },
      speed,
      signal,
    );

    const cRak2 = await browser.getRolePage("customer_rakibul", {
      expectedWorkspace: "policyholder",
      authenticateFn: (p) =>
        signInCustomerUI(p, rakibul.email, rakibul.fullName, speed, {
          expectedMemberId: savedRak.memberId,
          signal,
        }),
    });
    const waitRes = await prepareAndSubmitClaimUI(
      cRak2,
      { policyId: srgPolicyId, episodeId: surgEp.id, expectError: true },
      speed,
      signal,
    );
    if (!waitingPeriodRefusal(waitRes.errorText ?? "")) {
      throw new Error(`Expected waiting-period rejection text, got: ${waitRes.errorText}`);
    }
    await evidence.captureScreenshot(cRak2, id, "waiting-period-rejected");
    checkpoint.recordScenario("WAITING_PERIOD", waitRes);
    await browser.closeContext("customer_rakibul");
  }

  // =========================================================================
  // PART D: Read-Only Governance & Premiums Inspection (no E4 hold)
  // =========================================================================
  const iGov = await browser.getRolePage("insurer", {
    expectedWorkspace: "insurer",
    expectedIdentity: STAFF_ACCOUNTS.insurer.displayName,
    authenticateFn: (p) => signInStaffUI(p, "insurer", speed, signal),
  });
  await choreography?.setStage(iGov, {
    scenario: "Governance · E4 Model & Premiums",
    role: "Insurer Administrator",
    action: "Inspecting committed E4 release governance & premium schedule",
    progress: "Phase · Read-Only Governance",
  });
  await navigateWorkspaceSection(iGov, "insurer", "verification", speed, signal);
  await presentFrameResult(iGov, iGov.locator("main"), {
    speedKey: speed,
    pauseKind: "afterOracleDecisionMs",
    signal,
    choreography,
  }).catch(() => undefined);
  await evidence.captureScreenshot(iGov, id, "governance-e4-release-readonly");
  await navigateWorkspaceSection(iGov, "insurer", "premiums", speed, signal);
  await presentFrameResult(iGov, iGov.locator("main"), {
    speedKey: speed,
    pauseKind: "afterActionMs",
    signal,
    choreography,
  }).catch(() => undefined);
  await evidence.captureScreenshot(iGov, id, "premiums-operations-readonly");

  return {
    summary: `S8=${checkpoint.state.scenarios.S8.finalStatus}, S9=${checkpoint.state.scenarios.S9.finalStatus} (retired), HLT-SRG-2026 waiting-period guard verified`,
  };
}
