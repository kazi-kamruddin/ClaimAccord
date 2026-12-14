import { readFileSync } from "node:fs";
import path from "node:path";
import { freemem } from "node:os";
import { resolveMemoryProfile, resolveMemoryProfileFromEnv } from "../../lib/memory-profile.mjs";
import { STAFF_ACCOUNTS, auditorRoleKeyFromSubjectId } from "./config.mjs";
import {
  hydrateSealedBallot,
  installCommitVoteVaultGuard,
  sealedBallotStorageKey,
} from "./crypto-vault.mjs";
import {
  computeMedicalEpisodeId,
  computePatientReferenceHash,
  parseBdtToPoisha,
  readBankCenterStrict,
  readBrowserRecoveryState,
  readCustomerProfileStrict,
  readCustomersStrict,
  readEvidenceReferencesStrict,
  readMedicalIntakeStrict,
  readMedicalReviewStrict,
  readSettlementTimelineStrict,
  reconcileClaimStep,
  reconcileCustomerOnboarding,
  reconcileFinancialAction,
  sha256Hex,
  verifyPayableStatementAmount,
} from "./ledger-reconcile.mjs";
import {
  pause,
  resolveSpeed,
  sleepAbortable,
  smoothScrollIntoView,
  throwIfAborted,
} from "./pacing.mjs";
import {
  formatOracleWaitDetail,
  frameElement,
  presentCheck,
  presentClick,
  presentFrameResult,
  presentSelect,
  presentType,
} from "./choreography.mjs";

let activeTelemetry = null;
export function setActiveWalkthroughTelemetry(telemetry) {
  activeTelemetry = telemetry ?? null;
}

let activeChoreography = null;
export function setActiveWalkthroughChoreography(choreography) {
  activeChoreography = choreography ?? null;
}

export function getActiveWalkthroughChoreography() {
  return activeChoreography;
}

export function isTransientMemoryFloorRejection(status, body) {
  const msg = typeof body === "string" ? body : body?.message ?? "";
  const code = typeof body === "object" && body !== null ? String(body.code ?? "") : "";
  return (
    ((status >= 400 && status < 500) || status === 503) &&
    (!body?.state || body.state === "REJECTED") &&
    (/at least \d+\s*Mi?B/i.test(msg) ||
      /below the \d+\s*Mi?B business-write floor/i.test(msg) ||
      /available \d+\s*Mi?B\s*<\s*required \d+\s*Mi?B/i.test(msg) ||
      /PUBLISHER_MEMORY_FLOOR|ORACLE_MEMORY_FLOOR/i.test(`${msg} ${code}`))
  );
}

async function submitWorkflowWithMemoryGuard(
  page,
  { operation, submitAttemptFn, maxRetries = 2, signal, memoryProfile, telemetry },
) {
  const profile = typeof memoryProfile === "string"
    ? resolveMemoryProfile(memoryProfile)
    : (memoryProfile ?? resolveMemoryProfileFromEnv());
  const tel = telemetry ?? activeTelemetry;
  for (let attempt = 0; ; attempt++) {
    await recoverSavedWorkflowActionIfPresent(page, [operation]);
    await waitForWriteMemory(signal, freemem, sleepAbortable, {
      memoryProfile: profile,
      telemetry: tel,
      label: operation,
      component: `Workflow:${operation}`,
    });
    const { resp, body } = await submitAttemptFn();
    if (resp.ok()) {
      return { resp, body };
    }
    if (attempt < maxRetries && isTransientMemoryFloorRejection(resp.status(), body)) {
      const availMiB = body?.availableMiB ?? Math.floor(freemem() / 1048576);
      const reqMiB = body?.requiredMiB ?? profile.writeMemoryFloorMiB;
      console.warn(
        `[memory-retry] ${operation} hit ${reqMiB} MiB host RAM floor (observed ${availMiB} MiB, profile=${profile.id}, attempt ${attempt + 1}/${maxRetries}); clearing rejected saved action and waiting...`,
      );
      tel?.recordRefusal({
        component: body?.component ?? `Workflow:${operation}`,
        availableMiB: availMiB,
        requiredMiB: reqMiB,
        detail: body?.message ?? String(resp.status()),
        retried: true,
      });
      await recoverSavedWorkflowActionIfPresent(page, [operation]);
      await sleepAbortable(4000, signal);
      continue;
    }
    if (isTransientMemoryFloorRejection(resp.status(), body)) {
      tel?.recordRefusal({
        component: body?.component ?? `Workflow:${operation}`,
        availableMiB: body?.availableMiB ?? Math.floor(freemem() / 1048576),
        requiredMiB: body?.requiredMiB ?? profile.writeMemoryFloorMiB,
        detail: body?.message ?? String(resp.status()),
        retried: false,
      });
    }
    return { resp, body };
  }
}

async function postMedicalReviewWithMemoryGuard(
  page,
  clickFn,
  { label, deadlineIso, maxRetries = 2, signal, memoryProfile, telemetry },
) {
  const profile = typeof memoryProfile === "string"
    ? resolveMemoryProfile(memoryProfile)
    : (memoryProfile ?? resolveMemoryProfileFromEnv());
  const tel = telemetry ?? activeTelemetry;
  for (let attempt = 0; ; attempt++) {
    const remainingMs = deadlineIso ? Date.parse(deadlineIso) - Date.now() : Infinity;
    if (!Number.isFinite(remainingMs) || remainingMs >= 30_000) {
      await waitForWriteMemory(signal, freemem, sleepAbortable, {
        memoryProfile: profile,
        telemetry: tel,
        label,
        component: "MedicalReview",
      });
    }
    const req = page.waitForResponse((r) => new URL(r.url()).pathname === "/api/medical/review" && r.request().method() === "POST");
    await clickFn();
    const resp = await req;
    const rawText = await resp.text();
    let body = null;
    try {
      body = JSON.parse(rawText);
    } catch {
      body = rawText;
    }
    if (resp.ok()) {
      return { resp, body, rawText };
    }
    const leftAfter = deadlineIso ? Date.parse(deadlineIso) - Date.now() : Infinity;
    if (attempt < maxRetries && isTransientMemoryFloorRejection(resp.status(), body) && (!Number.isFinite(leftAfter) || leftAfter >= 15_000)) {
      const availMiB = body?.availableMiB ?? Math.floor(freemem() / 1048576);
      const reqMiB = body?.requiredMiB ?? profile.writeMemoryFloorMiB;
      console.warn(
        `[memory-retry] ${label} hit ${reqMiB} MiB host RAM floor (observed ${availMiB} MiB, profile=${profile.id}, attempt ${attempt + 1}/${maxRetries}); waiting...`,
      );
      tel?.recordRefusal({
        component: body?.component ?? `MedicalReview:${label}`,
        availableMiB: availMiB,
        requiredMiB: reqMiB,
        detail: typeof body === "string" ? body : body?.message ?? rawText,
        retried: true,
      });
      await sleepAbortable(4000, signal);
      continue;
    }
    if (isTransientMemoryFloorRejection(resp.status(), body)) {
      tel?.recordRefusal({
        component: body?.component ?? `MedicalReview:${label}`,
        availableMiB: body?.availableMiB ?? Math.floor(freemem() / 1048576),
        requiredMiB: body?.requiredMiB ?? profile.writeMemoryFloorMiB,
        detail: typeof body === "string" ? body : body?.message ?? rawText,
        retried: false,
      });
    }
    return { resp, body, rawText };
  }
}

// Wait before the click, never retry an uncertain financial submission.
export async function waitForWriteMemory(
  signal,
  available = freemem,
  wait = sleepAbortable,
  { memoryProfile, telemetry, label = "ledger write", component = "Walkthrough write guard" } = {},
) {
  const profile = typeof memoryProfile === "string"
    ? resolveMemoryProfile(memoryProfile)
    : (memoryProfile ?? resolveMemoryProfileFromEnv());
  const tel = telemetry ?? activeTelemetry;
  const floor = profile.writeMemoryFloorMiB;
  const startedAt = Date.now();
  let initialMiB = null;
  for (let attempt = 0; attempt <= 20; attempt++) {
    throwIfAborted(signal);
    const mb = Math.floor(available() / 1048576);
    if (initialMiB === null) initialMiB = mb;
    if (mb >= floor + 64 || (attempt >= 11 && mb >= floor + 32)) {
      if (attempt > 0) {
        tel?.recordWait({
          component,
          label,
          waitedMs: Date.now() - startedAt,
          initialMiB,
          finalMiB: mb,
          requiredMiB: floor,
        });
      }
      return mb;
    }
    if (!attempt) {
      console.warn(`Waiting for write memory (${mb} MiB available, ${profile.id} floor ${floor} MiB) [${label}].`);
    }
    if (attempt === 20) {
      tel?.recordWait({
        component,
        label,
        waitedMs: Date.now() - startedAt,
        initialMiB,
        finalMiB: mb,
        requiredMiB: floor,
      });
      tel?.recordRefusal({
        component,
        availableMiB: mb,
        requiredMiB: floor,
        detail: `Pre-submit memory guard timed out at ${mb} MiB < ${floor} MiB (${profile.id})`,
        retried: false,
      });
      throw new Error(`Only ${mb} MiB available (${profile.id} floor ${floor} MiB). Paused before submitting ${label}.`);
    }
    await wait(1000, signal);
  }
}

async function presentFrameConfirmation(page, primaryLocator, fallbackLocator, { speedKey, pauseKind = "afterActionMs", signal, choreography }) {
  const hasPrimary = await primaryLocator.isVisible().catch(() => false);
  const target = hasPrimary ? primaryLocator : fallbackLocator;
  if (!target) {
    await pause(speedKey, pauseKind, signal);
    return;
  }
  await presentFrameResult(page, target, { speedKey, pauseKind, signal, choreography }).catch(() =>
    pause(speedKey, pauseKind, signal),
  );
}

async function expectVisible(locator, label, timeout = 30_000) {
  await locator.waitFor({ state: "visible", timeout }).catch((err) => {
    throw new Error(`Expected visible "${label}": ${err.message}`);
  });
}

async function waitForEnabled(locator, label, timeout = 45_000, signal) {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    throwIfAborted(signal);
    if ((await locator.isVisible().catch(() => false)) && (await locator.isEnabled().catch(() => false))) {
      return;
    }
    await sleepAbortable(250, signal);
  }
  throw new Error(`Timed out waiting for "${label}" to become enabled.`);
}

export async function navigateWorkspaceSection(page, workspace, section, speedKey = "fast", signal) {
  const targetPath = section === "overview" ? `/workspace/${workspace}` : `/workspace/${workspace}/${section}`;
  const currentPath = (() => {
    try {
      return new URL(page.url()).pathname;
    } catch {
      return "";
    }
  })();
  if (currentPath !== targetPath) {
    const navLink = page.locator(`nav[aria-label="Workspace pages"] a[href="${targetPath}"]`);
    if (await navLink.count()) {
      await presentClick(page, navLink.first(), {
        speedKey,
        signal,
        choreography: activeChoreography,
      });
    } else {
      await page.goto(targetPath);
    }
    await page.waitForURL((url) => url.pathname === targetPath, { timeout: 30_000 });
    await activeChoreography?.syncToPage(page);
  }
  await expectVisible(page.locator("#workspace-page-title"), `page title (${targetPath})`);
}

export async function signInStaffUI(page, roleKey, speedKey = "fast", signal) {
  const acct = STAFF_ACCOUNTS[roleKey];
  if (!acct) throw new Error(`Unknown staff role key: ${roleKey}`);

  await activeChoreography?.setStage(page, {
    scenario: activeChoreography?.stage?.scenario || "Staff Authentication",
    role: acct.displayName,
    action: `Signing in to ${acct.displayName} workspace`,
  });

  await page.goto("/workspace");
  await activeChoreography?.syncToPage(page);
  const signInBtn = page.getByRole("button", { name: `Sign in as ${acct.displayName}`, exact: true });
  await expectVisible(signInBtn, `Sign in as ${acct.displayName}`);
  await presentClick(page, signInBtn, { speedKey, signal, choreography: activeChoreography });

  await page.waitForURL((url) => url.pathname.startsWith(`/workspace/${acct.workspace}`), { timeout: 45_000 });
  const sidebar = page.getByRole("complementary", { name: "Workspace" });
  await expectVisible(sidebar.getByText(acct.displayName, { exact: true }), `Sidebar ${acct.displayName}`);
  await activeChoreography?.syncToPage(page);
  return acct;
}

export async function signUpCustomerUI(page, customer, speedKey = "fast", signal) {
  await activeChoreography?.setStage(page, {
    scenario: "Stage 0 · Customer Onboarding",
    role: "New Customer",
    action: "Submitting KYC profile & identity verification",
  });

  await page.goto("/signup");
  await activeChoreography?.syncToPage(page);
  const heading = page.getByRole("heading", { name: "Sign up for an insurance account" });
  await expectVisible(heading, "Signup heading");
  await frameElement(page, heading, { speedKey, signal, choreography: activeChoreography });

  await presentType(page, page.getByLabel("Email address", { exact: true }), customer.email, {
    speedKey,
    signal,
    choreography: activeChoreography,
  });
  await presentClick(page, page.getByRole("button", { name: "Send code", exact: true }), {
    speedKey,
    signal,
    choreography: activeChoreography,
  });

  const codeEl = page.locator('output[aria-label="One-time verification code"] strong');
  await expectVisible(codeEl, "Signup verification code");
  const otp = (await codeEl.textContent())?.trim() ?? "";
  if (!/^\d{6}$/.test(otp)) throw new Error("Signup demo OTP was not rendered.");

  await presentType(page, page.getByLabel("Verification code", { exact: true }), otp, {
    speedKey,
    signal,
    choreography: activeChoreography,
    fastFill: true,
  });
  await presentClick(page, page.getByRole("button", { name: "Verify code", exact: true }), {
    speedKey,
    signal,
    choreography: activeChoreography,
  });

  await expectVisible(page.getByLabel("Full name"), "KYC Full name");
  await presentType(page, page.getByLabel("Full name"), customer.fullName, { speedKey, signal, choreography: activeChoreography });
  await presentType(page, page.getByLabel("Phone"), customer.phone, { speedKey, signal, choreography: activeChoreography });
  await presentType(page, page.getByLabel("Date of birth"), customer.dob, { speedKey, signal, choreography: activeChoreography, fastFill: true });
  await presentType(page, page.getByLabel("National ID"), customer.nid, { speedKey, signal, choreography: activeChoreography, fastFill: true });
  await presentType(page, page.getByLabel("Address (optional)"), customer.address, { speedKey, signal, choreography: activeChoreography });
  await presentCheck(page, page.locator('input[name="consent"]'), { speedKey, signal, choreography: activeChoreography });

  await activeChoreography?.setWait(page, { title: "Submitting KYC profile", detail: "Recording customer onboarding on Hyperledger Fabric" });
  await presentClick(page, page.getByRole("button", { name: "Submit profile", exact: true }), {
    speedKey,
    signal,
    choreography: activeChoreography,
  });

  const confEl = page.getByText("Profile submitted. The insurer will review it before you can sign in.");
  await expectVisible(confEl, "Profile submitted confirmation", 45_000);
  await activeChoreography?.clearWait(page);
  await presentFrameResult(page, confEl, {
    speedKey,
    pauseKind: "afterActionMs",
    signal,
    choreography: activeChoreography,
  });
}

export async function signInCustomerUI(
  page,
  email,
  expectedName,
  speedKey = "fast",
  { expectedMemberId, verifyFullName = true, signal } = {},
) {
  await activeChoreography?.setStage(page, {
    scenario: activeChoreography?.stage?.scenario || "Customer Sign-In",
    role: expectedName ? `Customer (${expectedName})` : "Customer",
    action: "Authenticating with one-time verification code",
  });

  await page.goto("/signin");
  await activeChoreography?.syncToPage(page);
  await expectVisible(page.getByRole("heading", { name: "Customer sign-in" }), "Customer sign-in heading");

  await presentType(page, page.getByLabel("Email address", { exact: true }), email, {
    speedKey,
    signal,
    choreography: activeChoreography,
  });
  await presentClick(page, page.getByRole("button", { name: "Send code", exact: true }), {
    speedKey,
    signal,
    choreography: activeChoreography,
  });

  const codeEl = page.locator('output[aria-label="One-time verification code"] strong');
  await expectVisible(codeEl, "Login OTP");
  if (activeChoreography?.enabled && speedKey === "presentation") {
    await presentFrameResult(page, codeEl, {
      speedKey,
      pauseKind: "beforeActionMs",
      signal,
      choreography: activeChoreography,
    });
  }
  const otp = (await codeEl.textContent())?.trim() ?? "";
  if (!/^\d{6}$/.test(otp)) throw new Error("Customer login OTP was not rendered.");

  await presentType(page, page.getByLabel("Verification code", { exact: true }), otp, {
    speedKey,
    signal,
    choreography: activeChoreography,
    fastFill: true,
  });
  await presentClick(page, page.getByRole("button", { name: "Sign in", exact: true }), {
    speedKey,
    signal,
    choreography: activeChoreography,
  });

  await page.waitForURL((url) => url.pathname.startsWith("/workspace/policyholder"), { timeout: 45_000 });
  const sidebar = page.getByRole("complementary", { name: "Workspace" });
  await expectVisible(sidebar, "Customer sidebar");
  await activeChoreography?.syncToPage(page);

  const profile = await readCustomerProfileStrict(page);
  if ((profile.email ?? "").toLowerCase() !== email.toLowerCase()) {
    throw new Error(`Signed-in customer email mismatch: expected "${email}", got "${profile.email}".`);
  }
  if (profile.status !== "ACTIVE") {
    throw new Error(`Expected customer "${email}" to be ACTIVE, got "${profile.status}".`);
  }
  if (expectedMemberId && profile.memberId !== expectedMemberId) {
    throw new Error(`Customer memberId mismatch: expected "${expectedMemberId}", got "${profile.memberId}".`);
  }
  if (verifyFullName && expectedName && profile.fullName !== expectedName) {
    throw new Error(`Customer fullName mismatch: expected "${expectedName}", got "${profile.fullName}".`);
  }

  const card = page.locator("#insurance-card");
  await expectVisible(card, "Insurance card", 30_000);
  const cardText = await card.innerText();
  if (!cardText.includes(profile.memberId)) {
    throw new Error(`Insurance card does not display authoritative member ID "${profile.memberId}".`);
  }
  if (activeChoreography?.enabled && speedKey === "presentation") {
    await presentFrameResult(page, card, {
      speedKey,
      pauseKind: "afterActionMs",
      signal,
      choreography: activeChoreography,
    });
  }
  return { memberId: profile.memberId, customer: profile };
}

export async function approveCustomerKYCUI(page, customerEmail, speedKey = "fast", signal) {
  await activeChoreography?.setStage(page, {
    scenario: "Stage 0 · Customer Onboarding",
    role: "Insurer Administrator",
    action: "Reviewing and approving customer KYC registration",
  });
  await navigateWorkspaceSection(page, "insurer", "customers", speedKey, signal);
  const refreshBtn = page.getByRole("button", { name: "Refresh customers", exact: true });
  await expectVisible(refreshBtn, "Refresh customers");
  const queueResp = page.waitForResponse((r) => new URL(r.url()).pathname === "/api/insurer/customers" && r.request().method() === "GET");
  await presentClick(page, refreshBtn, { speedKey, signal, choreography: activeChoreography });
  await queueResp;

  const entry = page.locator("article.customerQueueEntry").filter({ hasText: customerEmail }).first();
  await expectVisible(entry, `Customer queue entry ${customerEmail}`, 30_000);
  await frameElement(page, entry, { speedKey, signal, choreography: activeChoreography });
  const memberId = (await entry.getAttribute("aria-label")) ?? "";

  const approveBtn = entry.getByRole("button", { name: "Approve customer", exact: true });
  if (await approveBtn.isVisible().catch(() => false)) {
    await activeChoreography?.setWait(page, { title: "Approving customer KYC", detail: "Writing active member status to Fabric" });
    const respPromise = page.waitForResponse(
      (r) => new URL(r.url()).pathname === "/api/insurer/customers" && r.request().method() === "POST",
      { timeout: 120_000 },
    );
    await presentClick(page, approveBtn, { speedKey, signal, choreography: activeChoreography });
    const resp = await respPromise;
    await activeChoreography?.clearWait(page);
    if (!resp.ok()) {
      throw new Error(`Approve customer failed (${resp.status()}): ${await resp.text()}`);
    }
    const body = await resp.json();
    if (body.customer?.status !== "ACTIVE") {
      throw new Error(`Approve customer returned unexpected status: ${body.customer?.status}`);
    }
    await presentFrameResult(page, page.getByText("Customer approved.", { exact: true }), {
      speedKey,
      pauseKind: "afterActionMs",
      signal,
      choreography: activeChoreography,
    });
  }
  return memberId;
}

export async function requestBankLinkUI(page, { accountLabel, lastDigits }, speedKey = "fast", signal) {
  await activeChoreography?.setStage(page, {
    scenario: "Stage 0 · Bank Account Linking",
    role: "Customer",
    action: "Requesting commercial bank payout account link",
  });
  await navigateWorkspaceSection(page, "policyholder", "payments", speedKey, signal);
  const center = page.locator("#premium-center");
  await expectVisible(center, "Premium center");

  const nickInput = center.getByLabel("Account nickname", { exact: true });
  const digitsInput = center.getByLabel("Last digits of the account", { exact: true });
  await presentType(page, nickInput, accountLabel, { speedKey, signal, choreography: activeChoreography });
  await presentType(page, digitsInput, lastDigits, { speedKey, signal, choreography: activeChoreography });
  await waitForWriteMemory(signal);

  await activeChoreography?.setWait(page, { title: "Submitting bank link request", detail: "Recording pending bank link on ledger" });
  const respPromise = page.waitForResponse((r) => new URL(r.url()).pathname === "/api/workflows" && r.request().method() === "POST");
  await presentClick(page, center.getByRole("button", { name: "Request account link", exact: true }), {
    speedKey,
    signal,
    choreography: activeChoreography,
  });
  const resp = await respPromise;
  await activeChoreography?.clearWait(page);
  if (!resp.ok()) throw new Error(`Request account link failed: ${await resp.text()}`);
  await presentFrameResult(page, center.getByText("Link request submitted for bank verification."), {
    speedKey,
    pauseKind: "afterActionMs",
    signal,
    choreography: activeChoreography,
  });
}

export async function verifyBankLinkUI(page, { memberId, openingBalanceBdt = "60000.00" }, speedKey = "fast", signal) {
  await activeChoreography?.setStage(page, {
    scenario: "Stage 0 · Bank Account Linking",
    role: "Bangladesh Commercial Bank",
    action: "Verifying customer account & opening balance endorsement",
  });
  await navigateWorkspaceSection(page, "bank", "accounts", speedKey, signal);
  const desk = page.locator("#bank-desk");
  await expectVisible(desk, "Bank desk");
  await presentClick(page, desk.getByRole("button", { name: "Refresh", exact: true }), {
    speedKey,
    signal,
    choreography: activeChoreography,
  });

  const item = desk.locator(".queueItem").filter({ hasText: memberId }).first();
  await expectVisible(item, `Pending link request for ${memberId}`, 30_000);
  await frameElement(page, item, { speedKey, signal, choreography: activeChoreography });

  const balInput = item.getByLabel("Verified balance (BDT)");
  await presentType(page, balInput, openingBalanceBdt, { speedKey, signal, choreography: activeChoreography, fastFill: true });
  await waitForWriteMemory(signal);
  await activeChoreography?.setWait(page, { title: "Endorsing bank link", detail: "Co-signing bank-insurer private link on Fabric" });
  const respPromise = page.waitForResponse((r) => new URL(r.url()).pathname === "/api/workflows" && r.request().method() === "POST");
  await presentClick(page, item.getByRole("button", { name: "Verify and link", exact: true }), {
    speedKey,
    signal,
    choreography: activeChoreography,
  });
  const resp = await respPromise;
  await activeChoreography?.clearWait(page);
  if (!resp.ok()) throw new Error(`Verify and link failed: ${await resp.text()}`);
  await presentFrameResult(page, desk.locator(".statusSuccess"), {
    speedKey,
    pauseKind: "afterActionMs",
    signal,
    choreography: activeChoreography,
  });
}

export async function acquireMedicalPolicyUI(page, { packageId, policyId, startDate, endDate }, speedKey = "fast", signal) {
  await activeChoreography?.setStage(page, {
    scenario: "Stage 0 · Policy Acquisition",
    role: "Customer",
    action: "Selecting medical coverage package & accepting terms",
  });
  await navigateWorkspaceSection(page, "policyholder", "policies", speedKey, signal);
  const card = page.locator("#guided-workflow");
  await expectVisible(card, "Policy workflow card");

  const selector = card.getByLabel("Workflow action");
  if ((await selector.count()) && (await selector.inputValue()) !== "acquireMedicalPolicy") {
    await presentSelect(page, selector, "acquireMedicalPolicy", { speedKey, signal, choreography: activeChoreography });
  }

  const offersPromise = page.waitForResponse((r) => new URL(r.url()).pathname === "/api/medical/offers");
  await presentClick(page, card.getByRole("button", { name: "Load published packages", exact: true }), {
    speedKey,
    signal,
    choreography: activeChoreography,
  });
  await offersPromise;

  await presentSelect(page, card.getByLabel("Medical package"), packageId, {
    speedKey,
    signal,
    choreography: activeChoreography,
  });
  const termsCheck = card.getByLabel("I accept these published terms");
  await expectVisible(termsCheck, "Terms checkbox");
  await presentCheck(page, termsCheck, { speedKey, signal, choreography: activeChoreography });

  if (policyId) await card.locator('[name="id"]').fill(policyId);
  if (startDate) await card.locator('[name="startDate"]').fill(startDate);
  if (endDate) await card.locator('[name="endDate"]').fill(endDate);

  const chosenPolicyId = (await card.locator('[name="id"]').inputValue()).trim();
  await activeChoreography?.setWait(page, { title: "Issuing medical policy", detail: "Recording pending-payment policy contract" });
  const respPromise = page.waitForResponse((r) => new URL(r.url()).pathname === "/api/workflows" && r.request().method() === "POST");
  await presentClick(page, card.getByRole("button", { name: "Submit verified transaction", exact: true }), {
    speedKey,
    signal,
    choreography: activeChoreography,
  });
  const resp = await respPromise;
  await activeChoreography?.clearWait(page);
  const body = await resp.json();
  if (!resp.ok()) throw new Error(`Acquire medical policy failed: ${JSON.stringify(body)}`);
  const finalPolicyId = body.result?.id ?? chosenPolicyId;
  if (body.result?.status && body.result.status !== "PENDING_PAYMENT") {
    throw new Error(`Unexpected acquired policy status: ${body.result.status}`);
  }
  await pause(speedKey, "afterActionMs", signal);
  return finalPolicyId;
}

export async function payFirstPremiumOtpUI(page, policyId, speedKey = "fast", signal) {
  await activeChoreography?.setStage(page, {
    scenario: "Stage 0 · Policy Activation",
    role: "Customer",
    action: "Authorizing first premium payment via OTP",
  });
  await navigateWorkspaceSection(page, "policyholder", "payments", speedKey, signal);
  const centerBefore = await readBankCenterStrict(page);
  const existingPolicy = (centerBefore.policies ?? []).find((p) => p.id === policyId);
  if (!existingPolicy) {
    throw new Error(`Policy "${policyId}" was not found in /api/banking/premium-center before payment.`);
  }

  const recovery = await readBrowserRecoveryState(page);
  const decision = reconcileFinancialAction({
    committedStatus: existingPolicy.status,
    pendingPremiumIntent: recovery.hasPendingPremiumIntent,
    expectedFinalStatuses: ["ACTIVE"],
    pendingStatuses: ["GRACE", "LAPSED", "CANCELLED", "EXPIRED"],
  });

  if (decision.action === "SKIP_ALREADY_COMMITTED") {
    if (!existingPolicy.coverStartDate || !existingPolicy.paidThroughDate) {
      throw new Error(`Policy ${policyId} is ACTIVE but lacks coverStartDate/paidThroughDate.`);
    }
    return { skipped: true, status: "ACTIVE", policy: existingPolicy };
  }
  if (decision.action === "ABORT_CONFLICT") {
    throw new Error(`Cannot pay first premium for ${policyId}: ${decision.reason}`);
  }

  if (decision.action === "RECOVER_SAVED_PAYMENT") {
    const manual = page.locator("#manual-premium");
    await frameElement(page, manual, { speedKey, signal, choreography: activeChoreography });
    const recoverBtn = manual.getByRole("button", { name: "Recover saved payment", exact: true });
    await expectVisible(recoverBtn, "Recover saved payment button");
    const recReq = page.waitForResponse((r) => new URL(r.url()).pathname === "/api/banking/premium-payment" && r.request().method() === "POST");
    await presentClick(page, recoverBtn, { speedKey, signal, choreography: activeChoreography });
    const recResp = await recReq;
    const recBody = await recResp.json();
    if (!recResp.ok()) throw new Error(`Recover saved payment failed: ${JSON.stringify(recBody)}`);
    const recoveredStatus = recBody.result?.status ?? recBody.status;
    if (recoveredStatus !== "SETTLED") {
      throw new Error(`Recovered premium payment did not settle: status=${recoveredStatus}`);
    }
  } else {
    const center = page.locator("#premium-center");
    await expectVisible(center, "Premium center");
    await presentClick(page, center.getByRole("button", { name: "Refresh", exact: true }), {
      speedKey,
      signal,
      choreography: activeChoreography,
    });

    const row = center.locator(".premiumPolicy").filter({ hasText: policyId }).first();
    await expectVisible(row, `Policy row ${policyId}`, 30_000);
    await frameElement(page, row, { speedKey, signal, choreography: activeChoreography });
    await presentClick(page, row.getByRole("button", { name: /Pay first premium now|Pay next installment by OTP/ }), {
      speedKey,
      signal,
      choreography: activeChoreography,
    });

    const manual = page.locator("#manual-premium");
    await frameElement(page, manual, { speedKey, signal, choreography: activeChoreography });
    const otpReq = page.waitForResponse((r) => new URL(r.url()).pathname === "/api/banking/otp" && r.request().method() === "POST");
    await presentClick(page, manual.getByRole("button", { name: "Email OTP", exact: true }), {
      speedKey,
      signal,
      choreography: activeChoreography,
    });
    const otpResp = await otpReq;
    if (!otpResp.ok()) throw new Error(`Premium OTP request failed: ${await otpResp.text()}`);

    const otpDisplay = manual.locator(".statusSuccess strong");
    await expectVisible(otpDisplay, "Premium demo OTP");
    const otpVal = (await otpDisplay.textContent())?.trim() ?? "";
    const otpInput = manual.getByLabel("Six-digit OTP");
    if ((await otpInput.inputValue()).trim().length !== 6) {
      await presentType(page, otpInput, otpVal, {
        speedKey,
        signal,
        choreography: activeChoreography,
        fastFill: true,
      });
    }

    await waitForWriteMemory(signal);
    await activeChoreography?.setWait(page, { title: "Collecting first premium", detail: "Settling private transfer & activating policy" });
    const payReq = page.waitForResponse((r) => new URL(r.url()).pathname === "/api/banking/premium-payment" && r.request().method() === "POST");
    await presentClick(page, manual.getByRole("button", { name: "Authorize premium", exact: true }), {
      speedKey,
      signal,
      choreography: activeChoreography,
    });
    const payResp = await payReq;
    await activeChoreography?.clearWait(page);
    const payBody = await payResp.json();
    if (!payResp.ok()) throw new Error(`Authorize premium failed: ${JSON.stringify(payBody)}`);
    const txStatus = payBody.result?.status ?? payBody.status;
    if (txStatus !== "SETTLED") {
      throw new Error(`First premium payment returned non-SETTLED status "${txStatus}" for policy ${policyId}.`);
    }
  }

  // Authoritative postcondition check against ledger readback
  const centerAfter = await readBankCenterStrict(page);
  const updatedPolicy = (centerAfter.policies ?? []).find((p) => p.id === policyId);
  if (!updatedPolicy || updatedPolicy.status !== "ACTIVE" || !updatedPolicy.coverStartDate || !updatedPolicy.paidThroughDate) {
    throw new Error(
      `Authoritative check failed after premium payment for ${policyId}: ${JSON.stringify(updatedPolicy ?? null)}`,
    );
  }
  await pause(speedKey, "afterActionMs", signal);
  return { skipped: decision.action === "RECOVER_SAVED_PAYMENT", recovered: decision.action === "RECOVER_SAVED_PAYMENT", status: "ACTIVE", policy: updatedPolicy };
}

export async function saveHospitalEpisodeUI(
  page,
  { episodeReference, memberId, service = "DIAGNOSTIC", serviceDate, billBdt, diagnosisCode = "" },
  speedKey = "fast",
  signal,
) {
  await activeChoreography?.setStage(page, {
    scenario: activeChoreography?.stage?.scenario || "Hospital Intake",
    role: "Chattogram Metropolitan Hospital",
    action: "Recording verified hospital billing episode",
  });
  await navigateWorkspaceSection(page, "hospital", "intake", speedKey, signal);
  await recoverSavedWorkflowActionIfPresent(page, ["saveMedicalEpisode"]);
  const card = page.locator("#guided-workflow");
  await expectVisible(card, "Hospital intake form");
  await frameElement(page, card, { speedKey, signal, choreography: activeChoreography });

  await presentType(page, card.locator('[name="episodeReference"]'), episodeReference, { speedKey, signal, choreography: activeChoreography });
  await card.locator('[name="expectedRevision"]').fill("0");
  await presentType(page, card.locator('[name="patientReference"]'), memberId, { speedKey, signal, choreography: activeChoreography });
  await presentSelect(page, card.locator('[name="service"]'), service, { speedKey, signal, choreography: activeChoreography });
  await card.locator('[name="admissionDate"]').fill(serviceDate);
  await card.locator('[name="dischargeDate"]').fill(serviceDate);
  await card.locator('[name="serviceDate"]').fill(serviceDate);
  await presentType(page, card.locator('[name="billBdt"]'), billBdt, { speedKey, signal, choreography: activeChoreography });
  await card.locator('[name="invoiceDate"]').fill(serviceDate);
  if (diagnosisCode) {
    await presentType(page, card.locator('[name="diagnosisCode"]'), diagnosisCode, { speedKey, signal, choreography: activeChoreography });
  } else {
    await card.locator('[name="diagnosisCode"]').fill("");
  }

  await waitForWriteMemory(signal);
  await activeChoreography?.setWait(page, {
    title: "Submitting hospital intake",
    detail: "Recording signed episode commitment on Hyperledger Fabric",
  });
  const respPromise = page.waitForResponse((r) => new URL(r.url()).pathname === "/api/workflows" && r.request().method() === "POST");
  await presentClick(page, card.getByRole("button", { name: "Save intake", exact: true }), {
    speedKey,
    signal,
    choreography: activeChoreography,
  });
  const resp = await respPromise;
  await activeChoreography?.clearWait(page);
  const body = await resp.json();
  if (!resp.ok() || !body.result?.id) throw new Error(`Save patient intake failed: ${JSON.stringify(body)}`);
  await presentFrameConfirmation(page, card.locator(".statusSuccess"), card, {
    speedKey,
    pauseKind: "afterActionMs",
    signal,
    choreography: activeChoreography,
  });
  return body.result;
}

export async function verifyOrRevokeAssociationUI(
  page,
  { episodeId, memberId, decision = "VERIFY", decisionBasis },
  speedKey = "fast",
  signal,
) {
  await activeChoreography?.setStage(page, {
    scenario: activeChoreography?.stage?.scenario || "Association Verification",
    role: "Insurer Administrator",
    action: decision === "REVOKE" ? "Revoking hospital patient association" : "Verifying hospital episode against member card",
  });
  await navigateWorkspaceSection(page, "insurer", "customers", speedKey, signal);
  await recoverSavedWorkflowActionIfPresent(page, ["verifyMedicalAssociation"]);
  const intakeCard = page.locator(".medicalIntakeCard");
  await expectVisible(intakeCard, "Episode association queue");

  const apiPromise = page.waitForResponse((r) => new URL(r.url()).pathname === "/api/medical/intake" && r.request().method() === "GET");
  await presentClick(page, intakeCard.getByRole("button", { name: "Refresh episodes", exact: true }), {
    speedKey,
    signal,
    choreography: activeChoreography,
  });
  const intakeResp = await apiPromise;
  if (!intakeResp.ok()) throw new Error(`GET /api/medical/intake failed: ${await intakeResp.text()}`);
  const intakeData = await intakeResp.json();
  const targetEp = (intakeData.episodes ?? []).find((e) => e.id === episodeId);
  if (!targetEp) throw new Error(`Episode ${episodeId} not returned in Insurer /api/medical/intake.`);

  if (decision === "VERIFY" && targetEp.associationStatus === "VERIFIED") {
    return { alreadyVerified: true, episode: targetEp };
  }

  if (decision === "REVOKE" && targetEp.associationStatus === "VERIFIED") {
    const showVerifiedBtn = intakeCard.getByRole("button", { name: "Show verified", exact: true });
    if (await showVerifiedBtn.isVisible().catch(() => false)) {
      await presentClick(page, showVerifiedBtn, { speedKey, signal, choreography: activeChoreography });
    }
  }

  const row = intakeCard
    .locator(".queueItem")
    .filter({ hasText: targetEp.patientReferenceHash })
    .filter({ hasText: targetEp.serviceDate })
    .first();
  await expectVisible(row, `Association row for episode ${episodeId}`);
  await presentClick(page, row.getByRole("button", { name: /^(Resolve association|Review association)$/ }), {
    speedKey,
    signal,
    choreography: activeChoreography,
  });

  const card = page.locator("#guided-workflow");
  // A customer lookup remounts the form. Don't edit an older episode during the transition.
  await page.waitForFunction(id => document.querySelector('#guided-workflow [name="episodeId"]')?.value === id, episodeId, {timeout: 15000});
  await frameElement(page, card, { speedKey, signal, choreography: activeChoreography });
  await card.locator('[name="episodeId"]').fill(episodeId);
  await card.locator('[name="revision"]').fill(String(targetEp.revision));
  await card.locator('[name="beneficiaryId"]').fill(memberId);
  await presentType(page, card.locator('[name="decisionBasis"]'), decisionBasis, {
    speedKey,
    signal,
    choreography: activeChoreography,
  });
  await presentSelect(page, card.locator('[name="associationDecision"]'), decision, {
    speedKey,
    signal,
    choreography: activeChoreography,
  });

  await waitForWriteMemory(signal);
  await activeChoreography?.setWait(page, {
    title: decision === "REVOKE" ? "Revoking association" : "Verifying patient association",
    detail: "Updating episode linkage on Hyperledger Fabric",
  });
  const respPromise = page.waitForResponse((r) => new URL(r.url()).pathname === "/api/workflows" && r.request().method() === "POST");
  await presentClick(page, card.getByRole("button", { name: "Submit verified transaction", exact: true }), {
    speedKey,
    signal,
    choreography: activeChoreography,
  });
  const resp = await respPromise;
  await activeChoreography?.clearWait(page);
  const body = await resp.json();
  if (!resp.ok()) throw new Error(`Association ${decision} failed: ${JSON.stringify(body)}`);
  await presentFrameConfirmation(page, card.locator(".statusSuccess"), card, {
    speedKey,
    pauseKind: "afterActionMs",
    signal,
    choreography: activeChoreography,
  });
  return { alreadyVerified: false, result: body.result };
}

export async function prepareAndSubmitClaimUI(
  page,
  { policyId, episodeId, expectedPayableBdt, expectError = false },
  speedKey = "fast",
  signal,
) {
  await activeChoreography?.setStage(page, {
    scenario: activeChoreography?.stage?.scenario || "Medical Claim Submission",
    role: "Customer",
    action: expectError
      ? "Testing waiting-period claim guard against Surgery policy"
      : "Calculating deductible, share & submitting reimbursement claim",
  });
  await navigateWorkspaceSection(page, "policyholder", "claims", speedKey, signal);
  if (!expectError) {
    await recoverSavedWorkflowActionIfPresent(page, ["prepareMedicalClaim", "submitMedicalClaim"]);
  }
  const card = page.locator(".medicalIntakeCard");
  await expectVisible(card, "Your medical episodes");

  const intakeReq = page.waitForResponse((r) => new URL(r.url()).pathname === "/api/medical/intake" && r.request().method() === "GET");
  await presentClick(page, card.getByRole("button", { name: "Refresh episodes", exact: true }), {
    speedKey,
    signal,
    choreography: activeChoreography,
  });
  const intakeResp = await intakeReq;
  if (!intakeResp.ok()) throw new Error(`Customer /api/medical/intake failed: ${await intakeResp.text()}`);

  await presentSelect(page, card.getByLabel("Medical policy"), policyId, { speedKey, signal, choreography: activeChoreography });
  await presentSelect(page, card.getByLabel("Verified episode"), episodeId, { speedKey, signal, choreography: activeChoreography });

  const prepBtn = card.getByRole("button", { name: "Prepare claim and calculate reimbursement", exact: true });
  await expectVisible(prepBtn, "Prepare claim button");

  if (expectError) {
    await waitForWriteMemory(signal);
    await activeChoreography?.setWait(page, { title: "Computing deterministic benefit quote", detail: "Applying deductible, coinsurance & remaining cover" });
    await presentClick(page, prepBtn, { speedKey, signal, choreography: activeChoreography });
    const errEl = card.getByRole("alert");
    await expectVisible(errEl, "Expected waiting-period or eligibility error", 25_000);
    await activeChoreography?.clearWait(page);
    const errorText = (await errEl.textContent()) ?? "";
    await presentFrameResult(page, errEl, {
      speedKey,
      pauseKind: "afterQuoteMs",
      signal,
      choreography: activeChoreography,
    });
    return { rejectedAsExpected: true, errorText };
  }

  const { resp: prepResp, body: prepBody } = await submitWorkflowWithMemoryGuard(page, {
    operation: "prepareMedicalClaim",
    signal,
    submitAttemptFn: async () => {
      await activeChoreography?.setWait(page, { title: "Computing deterministic benefit quote", detail: "Applying deductible, coinsurance & remaining cover" });
      const reqPromise = page.waitForResponse(
        (r) => new URL(r.url()).pathname === "/api/workflows" && r.request().method() === "POST",
      );
      await presentClick(page, prepBtn, { speedKey, signal, choreography: activeChoreography });
      const resp = await reqPromise;
      const body = await resp.json().catch(() => ({}));
      return { resp, body };
    },
  });
  if (!prepResp.ok()) {
    await activeChoreography?.clearWait(page);
    throw new Error(`Prepare medical claim failed (${prepResp.status()}): ${JSON.stringify(prepBody)}`);
  }

  const panel = card.locator(".reimbursementPanel");
  await expectVisible(panel, "Reimbursement statement panel", 30_000);
  await activeChoreography?.clearWait(page);
  if (expectedPayableBdt) {
    const payableEl = panel.locator("strong").filter({ hasText: /^Payable\b/i }).first();
    const statementText = (await payableEl.isVisible().catch(() => false))
      ? await payableEl.innerText()
      : await panel.innerText();
    verifyPayableStatementAmount(statementText, expectedPayableBdt);
  }
  await presentFrameResult(page, panel, {
    speedKey,
    pauseKind: "afterQuoteMs",
    signal,
    choreography: activeChoreography,
  });

  const { resp, body } = await submitWorkflowWithMemoryGuard(page, {
    operation: "submitMedicalClaim",
    signal,
    submitAttemptFn: async () => {
      await activeChoreography?.setWait(page, { title: "Submitting medical claim", detail: "Reserving benefit amount on Fabric ledger" });
      const respPromise = page.waitForResponse((r) => new URL(r.url()).pathname === "/api/workflows" && r.request().method() === "POST");
      await presentClick(page, panel.getByRole("button", { name: "Accept statement and submit claim", exact: true }), {
        speedKey,
        signal,
        choreography: activeChoreography,
      });
      const resp = await respPromise;
      const body = await resp.json().catch(() => ({}));
      return { resp, body };
    },
  });
  await activeChoreography?.clearWait(page);
  if (!resp.ok() || !body.result?.id) throw new Error(`Submit medical claim failed: ${JSON.stringify(body)}`);
  await presentFrameConfirmation(page, card.locator(".statusSuccess"), card, {
    speedKey,
    pauseKind: "afterActionMs",
    signal,
    choreography: activeChoreography,
  });
  return body.result;
}

export async function uploadEncryptedEvidenceUI(
  page,
  { claimId, evidenceId, documentType = "INVOICE", pdfPath, passphrase },
  speedKey = "fast",
  signal,
) {
  await activeChoreography?.setStage(page, {
    scenario: activeChoreography?.stage?.scenario || "Encrypted Evidence",
    role: "Customer",
    action: "Encrypting medical invoice in browser (AES-256-GCM)",
  });
  await navigateWorkspaceSection(page, "policyholder", "documents", speedKey, signal);
  const card = page.locator(".evidenceUploadCard");
  await expectVisible(card, "Encrypt and upload card");
  await frameElement(page, card, { speedKey, signal, choreography: activeChoreography });

  await presentType(page, card.getByLabel("Claim ID", { exact: true }), claimId, { speedKey, signal, choreography: activeChoreography });
  await presentType(page, card.getByLabel("Evidence ID", { exact: true }), evidenceId, { speedKey, signal, choreography: activeChoreography });
  await card.getByLabel("Document type", { exact: true }).fill(documentType);

  const fileBytes = readFileSync(pdfPath);
  await card.getByLabel("Original file", { exact: true }).setInputFiles({
    name: path.basename(pdfPath),
    mimeType: "application/pdf",
    buffer: fileBytes,
  });

  await card.getByLabel("Evidence passphrase", { exact: true }).fill(passphrase);
  await card.getByLabel("Confirm passphrase", { exact: true }).fill(passphrase);
  await presentClick(page, card.getByRole("button", { name: "Encrypt in browser", exact: true }), {
    speedKey,
    signal,
    choreography: activeChoreography,
  });
  const cipherReadyEl = card.getByText("Ciphertext ready", { exact: true });
  await presentFrameResult(page, cipherReadyEl, {
    speedKey,
    pauseKind: "afterActionMs",
    signal,
    choreography: activeChoreography,
  });

  await activeChoreography?.setStage(page, {
    scenario: activeChoreography?.stage?.scenario || "Encrypted Evidence",
    role: "Customer",
    action: "Storing ciphertext & anchoring SHA-256 commitment on Fabric",
  });
  await waitForWriteMemory(signal);
  await activeChoreography?.setWait(page, { title: "Uploading encrypted evidence", detail: "Writing content hash reference to claim version" });
  const respPromise = page.waitForResponse((r) => new URL(r.url()).pathname === "/api/evidence" && r.request().method() === "POST");
  await presentClick(page, card.getByRole("button", { name: "Store ciphertext and record reference", exact: true }), {
    speedKey,
    signal,
    choreography: activeChoreography,
  });
  const resp = await respPromise;
  await activeChoreography?.clearWait(page);
  const body = await resp.json();
  if (!resp.ok() || resp.status() === 202 || body.status === "PENDING_RECONCILIATION") {
    throw new Error(
      `Store ciphertext did not complete cleanly (HTTP ${resp.status()}, status=${body.status ?? "unknown"}): ${JSON.stringify(body)}`,
    );
  }
  if (!body.result?.id || body.result.id !== evidenceId) {
    throw new Error(`Store ciphertext returned unexpected evidence reference result: ${JSON.stringify(body)}`);
  }
  await presentFrameResult(
    page,
    card.getByText("Ciphertext is linked to the current claim version on the ledger."),
    { speedKey, pauseKind: "afterActionMs", signal, choreography: activeChoreography },
  );
  return body.result;
}

export async function retrieveDecryptAndOcrUI(
  page,
  { evidenceId, passphrase, downloadDir, expectFields },
  speedKey = "fast",
  signal,
) {
  await activeChoreography?.setStage(page, {
    scenario: activeChoreography?.stage?.scenario || "Decryption & Local OCR",
    role: "Customer",
    action: "Retrieving ciphertext & decrypting original PDF locally",
  });
  await navigateWorkspaceSection(page, "policyholder", "documents", speedKey, signal);
  const card = page.locator(".evidenceRetrieveCard");
  await expectVisible(card, "Retrieve evidence card");
  await frameElement(page, card, { speedKey, signal, choreography: activeChoreography });

  await presentType(page, card.getByLabel("Evidence ID", { exact: true }), evidenceId, {
    speedKey,
    signal,
    choreography: activeChoreography,
  });
  await card.getByLabel("Evidence passphrase", { exact: true }).fill(passphrase);

  const retPromise = page.waitForResponse(
    (r) => new URL(r.url()).pathname === `/api/evidence/${encodeURIComponent(evidenceId)}` && r.request().method() === "POST",
  );
  await presentClick(page, card.getByRole("button", { name: "Retrieve and decrypt", exact: true }), {
    speedKey,
    signal,
    choreography: activeChoreography,
  });
  const retResp = await retPromise;
  if (!retResp.ok()) throw new Error(`Evidence retrieve failed: ${await retResp.text()}`);
  await presentFrameResult(page, card.getByRole("link", { name: "Download verified plaintext", exact: true }), {
    speedKey,
    pauseKind: "afterActionMs",
    signal,
    choreography: activeChoreography,
  });

  await activeChoreography?.setStage(page, {
    scenario: activeChoreography?.stage?.scenario || "Decryption & Local OCR",
    role: "Customer",
    action: "Running local browser Tesseract OCR on decrypted invoice",
  });
  const ocrPanel = card.locator(".ocrPanel");
  await expectVisible(ocrPanel, "Medical OCR panel");
  await frameElement(page, ocrPanel, { speedKey, signal, choreography: activeChoreography });
  await activeChoreography?.setWait(page, {
    title: "Browser OCR in progress",
    detail: "Rendering invoice page via PDF.js and running Tesseract locally",
  });
  await presentClick(page, ocrPanel.getByRole("button", { name: "Extract invoice fields", exact: true }), {
    speedKey,
    signal,
    choreography: activeChoreography,
  });

  await expectVisible(ocrPanel.getByLabel("Invoice number", { exact: true }), "Extracted Invoice number", 120_000);
  await activeChoreography?.clearWait(page);
  const extracted = {
    invoiceNumber: await ocrPanel.getByLabel("Invoice number", { exact: true }).inputValue(),
    serviceDate: await ocrPanel.getByLabel("Documented service date", { exact: true }).inputValue(),
    totalBdt: await ocrPanel.getByLabel("Invoice total in BDT", { exact: true }).inputValue(),
    hospital: await ocrPanel.getByLabel("Hospital on receipt", { exact: true }).inputValue(),
  };

  await activeChoreography?.setStage(page, {
    scenario: activeChoreography?.stage?.scenario || "Decryption & Local OCR",
    role: "Customer",
    action: "Comparing invoice preview with extracted OCR fields & confidence",
  });
  await presentFrameResult(page, ocrPanel, {
    speedKey,
    pauseKind: "afterOcrMs",
    signal,
    choreography: activeChoreography,
  });

  const dlPromise = page.waitForEvent("download", { timeout: 60_000 });
  const recPromise = page.waitForResponse(
    (r) => new URL(r.url()).pathname === "/api/medical/review" && r.request().method() === "POST",
  );
  await presentClick(page, ocrPanel.getByRole("button", { name: "Confirm fields and download private receipt", exact: true }), {
    speedKey,
    signal,
    choreography: activeChoreography,
  });
  const [download, recResp] = await Promise.all([dlPromise, recPromise]);
  if (!recResp.ok()) throw new Error(`Record OCR failed: ${await recResp.text()}`);
  const receiptPath = path.join(downloadDir, download.suggestedFilename());
  await download.saveAs(receiptPath);

  await presentFrameConfirmation(page, ocrPanel.getByRole("status"), ocrPanel, {
    speedKey,
    pauseKind: "afterActionMs",
    signal,
    choreography: activeChoreography,
  });

  let totalMatches = !expectFields;
  if (expectFields) {
    let totalsEqual = extracted.totalBdt === expectFields.totalBdt;
    if (!totalsEqual) {
      try {
        totalsEqual = parseBdtToPoisha(extracted.totalBdt) === parseBdtToPoisha(expectFields.totalBdt);
      } catch {
        totalsEqual = false;
      }
    }
    totalMatches =
      extracted.invoiceNumber === expectFields.invoiceNumber &&
      extracted.serviceDate === expectFields.serviceDate &&
      totalsEqual;
  }

  return {
    extracted,
    matchesExpected: totalMatches,
    receiptPath,
  };
}

export async function loadMedicalCaseUI(page, section, claimId, speedKey = "fast", signal, { skipScroll = false } = {}) {
  throwIfAborted(signal);
  const workspace = section === "reviews" ? "auditor" : new URL(page.url()).pathname.split("/")[2];
  await navigateWorkspaceSection(page, workspace, section, skipScroll ? "fast" : speedKey, signal);
  const reviewCard = page.locator("#medical-review");
  await expectVisible(reviewCard, "Medical review card");

  const input = reviewCard.getByLabel("Medical claim ID", { exact: true });
  const loadBtn = reviewCard.getByRole("button", { name: "Load medical case", exact: true });
  await input.fill(claimId);
  await waitForEnabled(loadBtn, "Load medical case", 45_000, signal);

  const respPromise = page.waitForResponse(
    (r) => new URL(r.url()).pathname === "/api/medical/review" && r.request().method() === "GET",
  );
  if (!skipScroll) {
    await frameElement(page, reviewCard, { speedKey, signal, choreography: activeChoreography });
    await presentClick(page, loadBtn, { speedKey, signal, choreography: activeChoreography, skipScroll: true });
  } else {
    await loadBtn.click();
  }
  const resp = await respPromise;
  const body = await resp.json();
  if (!resp.ok()) throw new Error(`Load medical case failed (${resp.status()}): ${JSON.stringify(body)}`);
  await expectVisible(reviewCard.getByText(`Claim version ${body.claim.version}`), "Claim version header", 15_000);
  return body;
}

export async function confirmReceiptDetailsUI(page, { claimId, evidenceId, invoiceNumber, billBdt }, speedKey = "fast", signal) {
  await activeChoreography?.setStage(page, {
    scenario: activeChoreography?.stage?.scenario || "Confirm Receipt",
    role: "Customer",
    action: "Attesting receipt invoice number & billed total for Oracle check",
  });
  await loadMedicalCaseUI(page, "claims", claimId, speedKey, signal);
  const panel = page.locator("section.receiptConfirmationPanel");
  await expectVisible(panel, "Confirm receipt details panel");
  await frameElement(page, panel, { speedKey, signal, choreography: activeChoreography });

  await presentSelect(page, panel.locator('select[name="evidenceId"]'), evidenceId, { speedKey, signal, choreography: activeChoreography });
  await presentType(page, panel.locator('input[name="invoiceNumber"]'), invoiceNumber, { speedKey, signal, choreography: activeChoreography });
  await presentType(page, panel.locator('input[name="amountBdt"]'), billBdt, { speedKey, signal, choreography: activeChoreography });

  await waitForWriteMemory(signal);
  await activeChoreography?.setWait(page, { title: "Submitting receipt attestation", detail: "Recording claimant receipt facts in private data" });
  const respPromise = page.waitForResponse((r) => new URL(r.url()).pathname === "/api/medical/review" && r.request().method() === "POST");
  await presentClick(page, panel.getByRole("button", { name: "Confirm receipt details", exact: true }), {
    speedKey,
    signal,
    choreography: activeChoreography,
  });
  const resp = await respPromise;
  await activeChoreography?.clearWait(page);
  const body = await resp.json();
  if (!resp.ok()) throw new Error(`Confirm receipt details failed: ${JSON.stringify(body)}`);
  await presentFrameResult(page, page.locator("#medical-review").getByText("Action confirmed.", { exact: true }), {
    speedKey,
    pauseKind: "afterActionMs",
    signal,
    choreography: activeChoreography,
  });
  return body.result;
}

export async function startClaimProcessingUI(page, claimId, speedKey = "fast", signal) {
  await activeChoreography?.setStage(page, {
    scenario: activeChoreography?.stage?.scenario || "Oracle Verification",
    role: "Insurer Administrator",
    action: "Dispatching claim to 3 independent E4 Oracle nodes",
  });
  await navigateWorkspaceSection(page, "insurer", "claims", speedKey, signal);
  const { resp, body } = await submitWorkflowWithMemoryGuard(page, {
    operation: "startClaimProcessing",
    signal,
    submitAttemptFn: async () => {
      const card = page.locator("#guided-workflow");
      await expectVisible(card, "Insurer Claim actions card");
      const selector = card.getByLabel("Workflow action");
      if ((await selector.count()) && (await selector.inputValue()) !== "startClaimProcessing") {
        await presentSelect(page, selector, "startClaimProcessing", { speedKey, signal, choreography: activeChoreography });
      }
      await presentType(page, card.locator('[name="claimId"]'), claimId, { speedKey, signal, choreography: activeChoreography });
      await activeChoreography?.setWait(page, {
        title: "Opening Oracle consensus round",
        detail: "Publishing V3 verification request to oracle1, oracle2, oracle3",
      });
      const respPromise = page.waitForResponse((r) => new URL(r.url()).pathname === "/api/workflows" && r.request().method() === "POST");
      await presentClick(page, card.getByRole("button", { name: "Submit verified transaction", exact: true }), {
        speedKey,
        signal,
        choreography: activeChoreography,
      });
      const r = await respPromise;
      return { resp: r, body: await r.json() };
    },
  });
  await activeChoreography?.clearWait(page);
  if (!resp.ok()) throw new Error(`Start claim processing failed: ${JSON.stringify(body)}`);
  await pause(speedKey, "afterActionMs", signal);
  return body.result;
}

export async function pollCaseUntilUI(
  page,
  section,
  claimId,
  predicate,
  { label = "oracle condition", timeoutMs = 120_000, intervalMs = 4_000, speedKey = "fast", signal } = {},
) {
  const started = Date.now();
  let firstPoll = true;
  await activeChoreography?.setStage(page, {
    scenario: activeChoreography?.stage?.scenario || "Oracle Verification",
    role: "Insurer Administrator",
    action: `Monitoring ${label}`,
    progress: "Phase · Oracle Consensus",
  });
  while (Date.now() - started < timeoutMs) {
    throwIfAborted(signal);
    const view = await loadMedicalCaseUI(page, section, claimId, firstPoll ? speedKey : "fast", signal, {
      skipScroll: !firstPoll,
    });
    if (firstPoll) {
      firstPoll = false;
      await frameElement(page, page.locator("#medical-review"), {
        speedKey: "fast",
        signal,
        choreography: activeChoreography,
      });
    }
    if (predicate(view)) {
      await activeChoreography?.clearWait(page);
      await presentFrameResult(page, page.locator("#medical-review"), {
        speedKey,
        pauseKind: "afterOracleDecisionMs",
        signal,
        choreography: activeChoreography,
      });
      return view;
    }
    await activeChoreography?.setWait(page, {
      title: "Oracle verification in progress",
      detail: formatOracleWaitDetail(view.oracle),
      startedAtMs: started,
    });
    await sleepAbortable(intervalMs, signal);
  }
  await activeChoreography?.clearWait(page);
  throw new Error(`Timed out after ${Math.round(timeoutMs / 1000)}s waiting for ${label} on ${claimId}.`);
}

/**
 * Reconciles claim + Oracle state cleanly so an interrupted Round 1 ORACLE_PENDING
 * claim recovers and polls without re-calling startClaimProcessing.
 */
export async function ensureOracleRound1CompleteUI(
  ctx,
  { claimId, targetPredicate, timeoutMs = 120_000, label = "Oracle Round 1", speed },
) {
  const { browser, signal } = ctx;
  for (const k of [...(browser.contexts?.keys?.() ?? [])]) {
    if (k !== "insurer") await browser.closeContext?.(k);
  }
  const insurerPage = await browser.getRolePage("insurer", {
    expectedWorkspace: "insurer",
    expectedIdentity: STAFF_ACCOUNTS.insurer.displayName,
    authenticateFn: (p) => signInStaffUI(p, "insurer", speed, signal),
  });
  await navigateWorkspaceSection(insurerPage, "insurer", "claims");
  await recoverSavedWorkflowActionIfPresent(insurerPage, ["startClaimProcessing"]);
  let view = await loadMedicalCaseUI(insurerPage, "claims", claimId, speed, signal);
  const step = reconcileClaimStep(view.claim, view.oracle);

  if (step === "UPLOAD_EVIDENCE_OR_CONFIRM_RECEIPT") {
    await startClaimProcessingUI(insurerPage, claimId, speed, signal);
    view = await pollCaseUntilUI(insurerPage, "claims", claimId, targetPredicate, {
      label,
      timeoutMs,
      speedKey: speed,
      signal,
    });
    return { view, startedProcessing: true, recoveredPending: false };
  }

  if (step === "WAIT_ORACLE_PENDING") {
    console.log(`[reconcile] Claim ${claimId} already has pending Oracle request; waiting without duplicate submission.`);
    view = await pollCaseUntilUI(insurerPage, "claims", claimId, targetPredicate, {
      label: `${label} (recovered pending)`,
      timeoutMs,
      speedKey: speed,
      signal,
    });
    return { view, startedProcessing: false, recoveredPending: true };
  }

  return { view, startedProcessing: false, recoveredPending: false };
}

export async function confirmPatientPaymentUI(page, { claimId, claimVersion = 1 }, speedKey = "fast", signal) {
  await activeChoreography?.setStage(page, {
    scenario: activeChoreography?.stage?.scenario || "Bank S-D Attestation",
    role: "Bangladesh Commercial Bank",
    action: "Publishing independent Bank S-D patient payment confirmation",
  });
  await navigateWorkspaceSection(page, "bank", "payouts", speedKey, signal);
  const { resp, body } = await submitWorkflowWithMemoryGuard(page, {
    operation: "confirmPatientPayment",
    signal,
    submitAttemptFn: async () => {
      const card = page.locator("#guided-workflow");
      await expectVisible(card, "Bank Payout instruction card");
      await frameElement(page, card, { speedKey, signal, choreography: activeChoreography });
      const selector = card.getByLabel("Workflow action");
      if ((await selector.count()) && (await selector.inputValue()) !== "confirmPatientPayment") {
        await presentSelect(page, selector, "confirmPatientPayment", { speedKey, signal, choreography: activeChoreography });
      }
      await presentType(page, card.locator('[name="claimId"]'), claimId, { speedKey, signal, choreography: activeChoreography });
      await card.locator('[name="claimVersion"]').fill(String(claimVersion));
      await activeChoreography?.setWait(page, {
        title: "Signing Bank S-D attestation",
        detail: "Recording independent patient payment proof for Oracle Round 2",
      });
      const respPromise = page.waitForResponse((r) => new URL(r.url()).pathname === "/api/workflows" && r.request().method() === "POST");
      await presentClick(page, card.getByRole("button", { name: "Submit bank instruction", exact: true }), {
        speedKey,
        signal,
        choreography: activeChoreography,
      });
      const r = await respPromise;
      return { resp: r, body: await r.json() };
    },
  });
  await activeChoreography?.clearWait(page);
  if (!resp.ok()) throw new Error(`Confirm patient payment failed: ${JSON.stringify(body)}`);
  const wf = page.locator("#guided-workflow");
  await presentFrameConfirmation(page, wf.locator(".statusSuccess"), wf, {
    speedKey,
    pauseKind: "afterActionMs",
    signal,
    choreography: activeChoreography,
  });
  return body.result;
}

export async function recoverSavedWorkflowActionIfPresent(page, expectedOperations = []) {
  const recovery = await readBrowserRecoveryState(page);
  if (!recovery.hasSavedAction) {
    return { action: "NONE", recovered: false };
  }
  const savedOp = recovery.savedAction?.command?.operation;
  const decision = reconcileFinancialAction({
    hasSavedAction: recovery.hasSavedAction,
    savedActionState: recovery.savedActionState,
    expectedFinalStatuses: [],
  });
  if (
    decision.action !== "CLEAR_FAILED_SAVED_ACTION" &&
    expectedOperations.length > 0 &&
    savedOp &&
    !expectedOperations.includes(savedOp)
  ) {
    throw new Error(
      `Browser holds unresolved saved action "${savedOp}", incompatible with expected [${expectedOperations.join(", ")}].`,
    );
  }
  const savedPanel = page.locator('article[aria-label="Saved workflow action"]');
  if (decision.action === "RECOVER_SAVED_ACTION") {
    await expectVisible(savedPanel, "Recover saved action card");
    const req = page.waitForResponse((r) => new URL(r.url()).pathname === "/api/workflows" && r.request().method() === "POST");
    await savedPanel.getByRole("button", { name: "Check saved action", exact: true }).click();
    const resp = await req;
    const body = await resp.json();
    if (!resp.ok()) {
      throw new Error(`Recover saved action failed (${resp.status()}): ${JSON.stringify(body)}`);
    }
    return { action: "RECOVERED", recovered: true, body };
  }
  if (decision.action === "CLEAR_FAILED_SAVED_ACTION") {
    await expectVisible(savedPanel, "Failed saved action card");
    const clearBtn = savedPanel.getByRole("button", { name: "Review failed action for a new attempt", exact: true });
    if (await clearBtn.isVisible().catch(() => false)) {
      await clearBtn.click();
    }
    return { action: "CLEARED", recovered: false };
  }
  throw new Error(`Unhandled saved workflow action state: ${decision.reason}`);
}

export async function authorizeAndConfirmSettlementUI(
  ctx,
  { claimId, customerKey, bankReference, segmentId, screenshotPrefix = "settled" },
) {
  const { browser, checkpoint, evidence, speed, signal } = ctx;

  // 1. Insurer authorizes settlement (fail-safe reconciliation first)
  const insurerPage = await browser.getRolePage("insurer", {
    expectedWorkspace: "insurer",
    expectedIdentity: STAFF_ACCOUNTS.insurer.displayName,
    authenticateFn: (p) => signInStaffUI(p, "insurer", speed, signal),
  });
  let view = await loadMedicalCaseUI(insurerPage, "claims", claimId, speed, signal);
  if (!["APPROVED", "SETTLEMENT_AUTHORIZED", "SETTLED"].includes(view.claim.status)) {
    throw new Error(
      `Cannot authorize/settle claim ${claimId}: unexpected status "${view.claim.status}".`,
    );
  }

  let settlementId = view.claim.medicalSettlementId ?? view.timeline?.payout?.id ?? "";
  const insRecovery = await readBrowserRecoveryState(insurerPage);
  const authDecision = reconcileFinancialAction({
    committedStatus: view.claim.status,
    hasSavedAction: insRecovery.hasSavedAction && insRecovery.savedAction?.command?.operation === "authorizeSettlement",
    savedActionState: insRecovery.savedAction?.command?.operation === "authorizeSettlement" ? insRecovery.savedActionState : null,
    expectedFinalStatuses: ["SETTLEMENT_AUTHORIZED", "SETTLED"],
    pendingStatuses: [],
  });

  if (authDecision.action === "RECOVER_SAVED_ACTION") {
    await recoverSavedWorkflowActionIfPresent(insurerPage, ["authorizeSettlement"]);
    view = await loadMedicalCaseUI(insurerPage, "claims", claimId, speed, signal);
    settlementId = view.claim.medicalSettlementId ?? view.timeline?.payout?.id ?? settlementId;
  } else if (authDecision.action === "CLEAR_FAILED_SAVED_ACTION") {
    await recoverSavedWorkflowActionIfPresent(insurerPage, ["authorizeSettlement"]);
  }

  if (view.claim.status === "APPROVED" && !settlementId) {
    await activeChoreography?.setStage(insurerPage, {
      scenario: activeChoreography?.stage?.scenario || "Claim Settlement",
      role: "Insurer Administrator",
      action: "Looking up settlement accounts & authorizing payout certificate",
    });
    const { resp: authResp, body: authBody } = await submitWorkflowWithMemoryGuard(insurerPage, {
      operation: "authorizeSettlement",
      signal,
      submitAttemptFn: async () => {
        const wf = insurerPage.locator("#guided-workflow");
        await frameElement(insurerPage, wf, { speedKey: speed, signal, choreography: activeChoreography });
        const selector = wf.getByLabel("Workflow action");
        if ((await selector.count()) && (await selector.inputValue()) !== "authorizeSettlement") {
          await presentSelect(insurerPage, selector, "authorizeSettlement", { speedKey: speed, signal, choreography: activeChoreography });
        }
        await wf.locator('[name="claimId"]').fill(claimId);
        settlementId = (await wf.locator('[name="settlementId"]').inputValue()).trim();
        const acctReq = insurerPage.waitForResponse((r) => new URL(r.url()).pathname === "/api/insurer/settlement-accounts");
        await presentClick(insurerPage, wf.getByRole("button", { name: "Find payout accounts", exact: true }), {
          speedKey: speed,
          signal,
          choreography: activeChoreography,
        });
        const acctResp = await acctReq;
        if (!acctResp.ok()) throw new Error(`Find payout accounts failed: ${await acctResp.text()}`);
        await pause(speed, "afterActionMs", signal);

        await activeChoreography?.setWait(insurerPage, {
          title: "Authorizing payout settlement",
          detail: "Issuing Insurer-Bank settlement authorization on Fabric",
        });
        const authReq = insurerPage.waitForResponse((r) => new URL(r.url()).pathname === "/api/workflows" && r.request().method() === "POST");
        await presentClick(insurerPage, wf.getByRole("button", { name: "Submit verified transaction", exact: true }), {
          speedKey: speed,
          signal,
          choreography: activeChoreography,
        });
        const r = await authReq;
        return { resp: r, body: await r.json() };
      },
    });
    await activeChoreography?.clearWait(insurerPage);
    if (!authResp.ok()) throw new Error(`Authorize settlement failed: ${JSON.stringify(authBody)}`);
    settlementId = authBody.result?.id ?? settlementId;

    // Authoritative reload check after authorizeSettlement
    view = await loadMedicalCaseUI(insurerPage, "claims", claimId, "fast", signal);
    if (!["SETTLEMENT_AUTHORIZED", "SETTLED"].includes(view.claim.status) || !settlementId) {
      throw new Error(
        `Authoritative check after authorizeSettlement failed for ${claimId}: status=${view.claim.status}, settlementId=${settlementId}`,
      );
    }
    await presentFrameResult(insurerPage, insurerPage.locator("#medical-review"), {
      speedKey: speed,
      pauseKind: "afterCertificateMs",
      signal,
      choreography: activeChoreography,
    });
  }

  // 2. Bank confirms settlement (strict reconciliation + fail-safe HTTP check)
  view = await loadMedicalCaseUI(insurerPage, "claims", claimId, "fast", signal);
  let alreadySettled = view.claim.status === "SETTLED";
  if (!alreadySettled) {
    if (!settlementId) {
      throw new Error(`Claim ${claimId} is ${view.claim.status} without a medicalSettlementId.`);
    }
    const bankPage = await browser.getRolePage("bank", {
      expectedWorkspace: "bank",
      expectedIdentity: STAFF_ACCOUNTS.bank.displayName,
      authenticateFn: (p) => signInStaffUI(p, "bank", speed, signal),
    });
    await activeChoreography?.setStage(bankPage, {
      scenario: activeChoreography?.stage?.scenario || "Claim Settlement",
      role: "Bangladesh Commercial Bank",
      action: "Executing insurer-to-customer settlement payout transfer",
    });
    await navigateWorkspaceSection(bankPage, "bank", "payouts", speed, signal);

    await browser.closeContext?.("insurer");
    const bankRecovery = await readBrowserRecoveryState(bankPage);
    if (bankRecovery.hasSavedAction && bankRecovery.savedAction?.command?.operation === "confirmSettlement") {
      await recoverSavedWorkflowActionIfPresent(bankPage, ["confirmSettlement"]);
    }

    const tlBody = await readSettlementTimelineStrict(bankPage, settlementId);
    const bankDecision = reconcileFinancialAction({
      committedStatus: tlBody.payout?.status ?? null,
      expectedFinalStatuses: ["CONFIRMED"],
      pendingStatuses: ["PAYMENT_FAILED"],
    });

    if (bankDecision.action === "ABORT_CONFLICT") {
      throw new Error(`Settlement ${settlementId} for ${claimId} cannot proceed: ${bankDecision.reason}`);
    }

    if (bankDecision.action === "SKIP_ALREADY_COMMITTED") {
      alreadySettled = true;
    } else {
      const { resp: confirmResp, body: confirmBody } = await submitWorkflowWithMemoryGuard(bankPage, {
        operation: "confirmSettlement",
        signal,
        submitAttemptFn: async () => {
          const wf = bankPage.locator("#guided-workflow");
          await frameElement(bankPage, wf, { speedKey: speed, signal, choreography: activeChoreography });
          const selector = wf.getByLabel("Workflow action");
          if ((await selector.count()) && (await selector.inputValue()) !== "confirmSettlement") {
            await presentSelect(bankPage, selector, "confirmSettlement", { speedKey: speed, signal, choreography: activeChoreography });
          }
          await wf.locator('[name="settlementId"]').fill(settlementId);
          await presentType(bankPage, wf.locator('[name="bankReferenceText"]'), bankReference, {
            speedKey: speed,
            signal,
            choreography: activeChoreography,
          });
          await activeChoreography?.setWait(bankPage, {
            title: "Confirming bank payout transfer",
            detail: "Co-endorsing settlement confirmation across BankMSP & InsurerMSP",
          });
          const confirmReq = bankPage.waitForResponse((r) => new URL(r.url()).pathname === "/api/workflows" && r.request().method() === "POST");
          await presentClick(bankPage, wf.getByRole("button", { name: "Submit bank instruction", exact: true }), {
            speedKey: speed,
            signal,
            choreography: activeChoreography,
          });
          const r = await confirmReq;
          return { resp: r, body: await r.json() };
        },
      });
      await activeChoreography?.clearWait(bankPage);
      if (!confirmResp.ok()) throw new Error(`Confirm settlement failed: ${JSON.stringify(confirmBody)}`);
      if (confirmBody.result?.status !== "CONFIRMED") {
        throw new Error(
          `Confirm settlement returned non-CONFIRMED status "${confirmBody.result?.status}" for ${settlementId}.`,
        );
      }
      const verifyBankTl = await readSettlementTimelineStrict(bankPage, settlementId);
      if (verifyBankTl.payout?.status !== "CONFIRMED") {
        throw new Error(`Authoritative bank timeline readback is "${verifyBankTl.payout?.status}", expected CONFIRMED.`);
      }
      const bankWf = bankPage.locator("#guided-workflow");
      await presentFrameConfirmation(bankPage, bankWf.locator(".statusSuccess"), bankWf, {
        speedKey: speed,
        pauseKind: "afterSettlementMs",
        signal,
        choreography: activeChoreography,
      });
      await evidence.captureScreenshot(bankPage, segmentId, `${screenshotPrefix}-bank-confirmed`);
    }
  }

  // 3. Authoritative Insurer claim & payout postcondition verification
  await browser.closeContext?.("bank");
  const iVerifyPage = await browser.getRolePage("insurer", { expectedWorkspace: "insurer", authenticateFn: p => signInStaffUI(p, "insurer", "fast", signal) });
  const insurerFinal = await loadMedicalCaseUI(iVerifyPage, "claims", claimId, "fast", signal);
  if (insurerFinal.claim.status !== "SETTLED" || insurerFinal.timeline?.payout?.status !== "CONFIRMED") {
    throw new Error(
      `Authoritative post-settlement verification failed on Insurer for ${claimId}: claim=${insurerFinal.claim.status}, payout=${insurerFinal.timeline?.payout?.status}`,
    );
  }

  // 4. Customer verifies SETTLED timeline when customer record exists
  const custInfo = ctx.plan.customers[customerKey] ?? checkpoint.state.customers[customerKey];
  if (custInfo) {
    const custPage = await browser.getRolePage(`customer_${customerKey}`, {
      expectedWorkspace: "policyholder",
      authenticateFn: (p) =>
        signInCustomerUI(p, custInfo.email, custInfo.fullName, speed, {
          expectedMemberId: custInfo.memberId,
          verifyFullName: !custInfo.preSeeded,
          signal,
        }),
    });
    await activeChoreography?.setStage(custPage, {
      scenario: activeChoreography?.stage?.scenario || "Claim Settlement",
      role: `Customer (${custInfo.fullName})`,
      action: "Inspecting final SETTLED payout confirmation & bank timeline",
    });
    const finalView = await loadMedicalCaseUI(custPage, "claims", claimId, speed, signal);
    if (finalView.claim.status !== "SETTLED") {
      throw new Error(`Expected claim ${claimId} to be SETTLED on Customer view, got ${finalView.claim.status}`);
    }
    await presentFrameResult(custPage, custPage.locator("#medical-review"), {
      speedKey: speed,
      pauseKind: "afterSettlementMs",
      signal,
      choreography: activeChoreography,
    });
    await evidence.captureScreenshot(custPage, segmentId, `${screenshotPrefix}-customer-settled`);
  }

  return { settlementId, alreadySettled };
}

export async function exportClaimDossierUI(page, claimId, outPath, speedKey = "fast", signal) {
  await activeChoreography?.setStage(page, {
    scenario: activeChoreography?.stage?.scenario || "Audit Dossier",
    role: "Insurer Administrator",
    action: "Exporting cryptographic audit dossier JSON",
  });
  await navigateWorkspaceSection(page, "insurer", "claims", speedKey, signal);
  const exportCard = page.locator("article.evidenceCard").filter({ hasText: "Export claim dossier" });
  await expectVisible(exportCard, "Export claim dossier card");
  await frameElement(page, exportCard, { speedKey, signal, choreography: activeChoreography });
  await exportCard.getByLabel("Claim ID", { exact: true }).fill(claimId);

  const dlPromise = page.waitForEvent("download", { timeout: 60_000 });
  await presentClick(page, exportCard.getByRole("button", { name: "Download audit JSON" }).or(exportCard.getByRole("link", { name: "Download audit JSON" })), {
    speedKey,
    signal,
    choreography: activeChoreography,
  });
  const download = await dlPromise;
  await download.saveAs(outPath);
  return outPath;
}

export async function runSealedAuditorPanelUI(
  ctx,
  {
    claimId,
    customerKey,
    targetOutcome = "APPROVE",
    reasonCode,
    notes,
    passphraseByEvidenceId = {},
    defaultPassphrase = "",
    escalated = false,
    demoRoleIsolation = false,
    segmentId = "panel",
  },
) {
  const { browser, evidence, speed, checkpoint, vault, signal } = ctx;
  const custInfo = ctx.plan.customers[customerKey] ?? checkpoint.state.customers[customerKey];
  browser.setPanelMode(true);

  try {
    const insurerPage = await browser.getRolePage("insurer", {
      expectedWorkspace: "insurer",
      expectedIdentity: STAFF_ACCOUNTS.insurer.displayName,
      authenticateFn: (p) => signInStaffUI(p, "insurer", speed, signal),
    });

    let view = await loadMedicalCaseUI(insurerPage, "claims", claimId, speed, signal);
    if (!view.review) {
      await waitForWriteMemory(signal);
      const prepBtn = insurerPage.getByRole("button", { name: "Prepare four-auditor review", exact: true });
      await expectVisible(prepBtn, "Prepare four-auditor review");
      const req = insurerPage.waitForResponse((r) => new URL(r.url()).pathname === "/api/medical/review" && r.request().method() === "POST");
      await prepBtn.click();
      const resp = await req;
      if (!resp.ok()) throw new Error(`Prepare four-auditor review failed: ${await resp.text()}`);
      view = await loadMedicalCaseUI(insurerPage, "claims", claimId, speed, signal);
    }

    if (escalated && view.review?.status === "PREPARING" && !view.review.disclosureIssuedAt) {
      const discloseBtn = insurerPage.locator("#medical-review").getByRole("button", { name: "Disclose facts to the audit panel", exact: true });
      if (await discloseBtn.isVisible().catch(() => false)) {
        const req = insurerPage.waitForResponse((r) => new URL(r.url()).pathname === "/api/medical/review" && r.request().method() === "POST");
        await discloseBtn.click();
        const resp = await req;
        if (!resp.ok()) throw new Error(`Disclose facts failed: ${await resp.text()}`);
        view = await loadMedicalCaseUI(insurerPage, "claims", claimId, speed, signal);
      }
    }

    const assigned = view.review?.assignedAuditorIds ?? [];
    if (assigned.length !== 4) {
      throw new Error(`Expected 4 assigned auditors, found ${JSON.stringify(assigned)}`);
    }

    // Customer grants evidence if any documents exist and voting hasn't opened yet
    if (view.review?.status === "PREPARING" && view.documents?.length > 0 && custInfo) {
      const custPage = await browser.getRolePage(`customer_${customerKey}`, {
        expectedWorkspace: "policyholder",
        authenticateFn: (p) =>
          signInCustomerUI(p, custInfo.email, custInfo.fullName, speed, {
            expectedMemberId: custInfo.memberId,
            verifyFullName: !custInfo.preSeeded,
            signal,
          }),
      });
      const cView = await loadMedicalCaseUI(custPage, "claims", claimId, speed, signal);
      const grantBtn = custPage.locator("#medical-review").getByRole("button", { name: "Grant listed evidence to these four reviewers", exact: true });
      if (await grantBtn.isVisible().catch(() => false)) {
        const existingGrantCount = (cView.grants ?? []).filter((g) => g.status === "ACTIVE" && g.medicalReviewId === cView.review?.id).length;
        const needed = cView.documents.length * 4;
        if (existingGrantCount < needed) {
          await waitForWriteMemory(signal);
          const req = custPage.waitForResponse((r) => new URL(r.url()).pathname === "/api/medical/review" && r.request().method() === "POST");
          await grantBtn.click();
          const resp = await req;
          if (!resp.ok()) throw new Error(`Grant listed evidence failed: ${await resp.text()}`);
        }
      }
      await browser.closeContext(`customer_${customerKey}`);
    }

    // Optional Role-Based Access Denial clip (show an unassigned auditor is explicitly refused!)
    if (demoRoleIsolation && view.documents?.length > 0) {
      const unassignedSubject = ["auditor1", "auditor2", "auditor3", "auditor4", "auditor5", "auditor6"].find(
        (id) => !assigned.includes(id),
      );
      if (unassignedSubject) {
        const unassignedKey = auditorRoleKeyFromSubjectId(unassignedSubject);
        const uPage = await browser.getRolePage(unassignedKey, {
          expectedWorkspace: "auditor",
          expectedIdentity: STAFF_ACCOUNTS[unassignedKey].displayName,
          authenticateFn: (p) => signInStaffUI(p, unassignedKey, speed, signal),
        });
        await activeChoreography?.setStage(uPage, {
          scenario: activeChoreography?.stage?.scenario || "Role-Based Access Control",
          role: `${STAFF_ACCOUNTS[unassignedKey].displayName} (Unassigned)`,
          action: "Demonstrating strict access denial for non-panel auditor",
        });
        await navigateWorkspaceSection(uPage, "auditor", "evidence", speed, signal);
        const ret = uPage.locator(".evidenceRetrieveCard");
        const targetEv = view.documents[view.documents.length - 1].id;
        await presentType(uPage, ret.getByLabel("Evidence ID", { exact: true }), targetEv, { speedKey: speed, signal, choreography: activeChoreography });
        await ret.getByLabel("Evidence passphrase", { exact: true }).fill(passphraseByEvidenceId[targetEv] || defaultPassphrase);
        const failReq = uPage.waitForResponse(
          (r) => new URL(r.url()).pathname === `/api/evidence/${encodeURIComponent(targetEv)}` && r.request().method() === "POST",
        );
        await presentClick(uPage, ret.getByRole("button", { name: "Retrieve and decrypt", exact: true }), {
          speedKey: speed,
          signal,
          choreography: activeChoreography,
        });
        const failResp = await failReq;
        if (failResp.status() !== 403) {
          throw new Error(`Expected HTTP 403 access refusal for unassigned auditor ${unassignedKey}, got ${failResp.status()}`);
        }
        await presentFrameResult(uPage, ret.getByRole("alert"), {
          speedKey: speed,
          pauseKind: "afterRoleDenialMs",
          signal,
          choreography: activeChoreography,
        });
        await evidence.captureScreenshot(uPage, segmentId, "unassigned-auditor-denied");
        await browser.closeContext(unassignedKey);
      }
    }

    // 4 assigned auditors acknowledge + retrieve & decrypt every required doc + confirm readiness
    if (view.review?.status === "PREPARING") {
      for (const [audIdx, subjectId] of assigned.entries()) {
        throwIfAborted(signal);
        const aKey = auditorRoleKeyFromSubjectId(subjectId);
        const prepSpeed = resolveSpeed(speed, view.review?.prepareBy);
        const aPage = await browser.getRolePage(aKey, {
          expectedWorkspace: "auditor",
          expectedIdentity: STAFF_ACCOUNTS[aKey].displayName,
          authenticateFn: (p) => signInStaffUI(p, aKey, prepSpeed, signal),
        });
        await activeChoreography?.setStage(aPage, {
          scenario: activeChoreography?.stage?.scenario || "Auditor Panel Preparation",
          role: STAFF_ACCOUNTS[aKey].displayName,
          action: "Acknowledging panel disclosures & verifying encrypted evidence",
          progress: `Reviewer ${audIdx + 1} of ${assigned.length}`,
        });
        let aView = await loadMedicalCaseUI(aPage, "reviews", claimId, prepSpeed, signal);
        const reviewCard = aPage.locator("#medical-review");
        const ackBtn = reviewCard.getByRole("button", { name: "Acknowledge review facts", exact: true });
        if (await ackBtn.isVisible().catch(() => false)) {
          const { resp, rawText } = await postMedicalReviewWithMemoryGuard(
            aPage,
            () => ackBtn.click(),
            { label: `${aKey} acknowledge`, deadlineIso: view.review?.prepareBy, signal },
          );
          if (!resp.ok()) throw new Error(`${aKey} acknowledge failed: ${rawText}`);
          aView = await loadMedicalCaseUI(aPage, "reviews", claimId, prepSpeed, signal);
        }

        for (const doc of aView.documents ?? []) {
          const alreadyChecked = (aView.checks ?? []).some(
            (ch) => ch.reviewId === aView.review?.id && ch.evidenceId === doc.id && ch.auditorId === subjectId,
          );
          if (alreadyChecked) continue;
          const openBtn = reviewCard.getByRole("listitem").filter({ hasText: doc.id }).getByRole("button", { name: "Open granted evidence", exact: true });
          await expectVisible(openBtn, `${aKey} Open granted evidence (${doc.id})`);
          await openBtn.click();

          const ret = aPage.locator(".evidenceRetrieveCard");
          await expectVisible(ret, "Auditor Retrieve card");
          const pass = passphraseByEvidenceId[doc.id] || defaultPassphrase;
          await ret.getByLabel("Evidence passphrase", { exact: true }).fill(pass);
          const retReq = aPage.waitForResponse(
            (r) => new URL(r.url()).pathname === `/api/evidence/${encodeURIComponent(doc.id)}` && r.request().method() === "POST",
          );
          await ret.getByRole("button", { name: "Retrieve and decrypt", exact: true }).click();
          const retResp = await retReq;
          if (!retResp.ok()) throw new Error(`${aKey} decrypt failed (${doc.id}): ${await retResp.text()}`);

          const confirmBtn = ret.getByRole("button", { name: "Confirm decryption for this review", exact: true });
          await expectVisible(confirmBtn, `${aKey} Confirm decryption (${doc.id})`);
          const { resp: confResp, rawText: confText } = await postMedicalReviewWithMemoryGuard(
            aPage,
            () => confirmBtn.click(),
            { label: `${aKey} confirm decryption`, deadlineIso: view.review?.prepareBy, signal },
          );
          if (!confResp.ok()) throw new Error(`${aKey} confirm decryption failed: ${confText}`);
          aView = await loadMedicalCaseUI(aPage, "reviews", claimId, "fast", signal);
        }
      }

      // Open voting
      if (escalated) {
        const firstKey = auditorRoleKeyFromSubjectId(assigned[0]);
        const firstPage = await browser.getRolePage(firstKey, { expectedWorkspace: "auditor", authenticateFn: p => signInStaffUI(p, firstKey, "fast", signal) });
        await loadMedicalCaseUI(firstPage, "reviews", claimId, "fast", signal);
        const openEscBtn = firstPage.locator("#medical-review").getByRole("button", { name: "Open escalated voting", exact: true });
        await expectVisible(openEscBtn, "Open escalated voting");
        const { resp, rawText } = await postMedicalReviewWithMemoryGuard(
          firstPage,
          () => openEscBtn.click(),
          { label: "Open escalated voting", signal },
        );
        if (!resp.ok()) throw new Error(`Open escalated voting failed: ${rawText}`);
        view = await loadMedicalCaseUI(firstPage, "reviews", claimId, "fast", signal);
      } else {
        const iPage = await browser.getRolePage("insurer", { expectedWorkspace: "insurer", authenticateFn: p => signInStaffUI(p, "insurer", "fast", signal) });
        view = await loadMedicalCaseUI(iPage, "claims", claimId, "fast", signal);
        const openBtn = iPage.locator("#medical-review").getByRole("button", { name: /^Open voting/ });
        await waitForEnabled(openBtn, "Open voting", 45_000, signal);
        const { resp, rawText } = await postMedicalReviewWithMemoryGuard(
          iPage,
          () => openBtn.click(),
          { label: "Open voting", signal },
        );
        if (!resp.ok()) throw new Error(`Open voting failed: ${rawText}`);
        view = await loadMedicalCaseUI(iPage, "claims", claimId, "fast", signal);
      }
    }

    // Sealed Commit Phase (pre-commit atomic CryptoVault persistence before network commit!)
    if (view.review?.status === "OPEN") {
      for (const [audIdx, subjectId] of assigned.entries()) {
        throwIfAborted(signal);
        const aKey = auditorRoleKeyFromSubjectId(subjectId);
        const commitSpeed = resolveSpeed(speed, view.review?.commitDeadline);
        const aPage = await browser.getRolePage(aKey, {
          expectedWorkspace: "auditor",
          expectedIdentity: STAFF_ACCOUNTS[aKey].displayName,
          authenticateFn: (p) => signInStaffUI(p, aKey, commitSpeed, signal),
        });
        await activeChoreography?.setStage(aPage, {
          scenario: activeChoreography?.stage?.scenario || "Sealed Auditor Panel",
          role: STAFF_ACCOUNTS[aKey].displayName,
          action: "Committing sealed cryptographic ballot (salt + SHA-256)",
          progress: `Commit ${audIdx + 1} of ${assigned.length}`,
        });
        const aView = await loadMedicalCaseUI(aPage, "reviews", claimId, commitSpeed, signal);
        if (aView.review?.status !== "OPEN" || aView.viewerCommitment || aView.viewerHasVoted) {
          continue;
        }
        const reviewCard = aPage.locator("#medical-review");
        await reviewCard.getByLabel("Decision reason").selectOption(reasonCode);
        await reviewCard.getByLabel("Decision notes").fill(notes);

        const viewerSubject = aView.viewerSubjectId || subjectId;
        const ballotKey = sealedBallotStorageKey(viewerSubject, aView.review.id, aView.review.round);
        const guard = vault
          ? await installCommitVoteVaultGuard(vault, browser, aKey, aPage, { ballotKey })
          : null;

        try {
          const commitRemainingMs = view.review?.commitDeadline ? Date.parse(view.review.commitDeadline) - Date.now() : Infinity;
          if (!Number.isFinite(commitRemainingMs) || commitRemainingMs >= 30_000) {
            await waitForWriteMemory(signal);
          }
          const commitBtn = reviewCard.getByRole("button", { name: /^(Commit sealed ballot|Record reasoned vote)$/ });
          const req = aPage.waitForResponse((r) => new URL(r.url()).pathname === "/api/medical/review" && r.request().method() === "POST");
          await commitBtn.click();
          const resp = await req;
          if (guard?.getError()) {
            throw guard.getError();
          }
          if (!resp.ok()) throw new Error(`${aKey} commit sealed ballot failed: ${await resp.text()}`);
        } finally {
          if (guard) await guard.uninstall();
        }

        await browser.saveStorage(aKey);
        checkpoint.mutate((s) => {
          s.sealedBallotMetadata[`${claimId}:${aView.review.id}:${aView.review.round}:${aKey}`] = {
            claimId,
            reviewId: aView.review?.id,
            round: aView.review?.round,
            auditorKey: aKey,
            committedAt: new Date().toISOString(),
          };
        });
      }

      // Sealed Reveal Phase (hydrate from CryptoVault if needed; stop once quorum decides!)
      for (const [audIdx, subjectId] of assigned.entries()) {
        throwIfAborted(signal);
        const aKey = auditorRoleKeyFromSubjectId(subjectId);
        const revealSpeed = resolveSpeed(speed, view.review?.revealDeadline);
        const aPage = await browser.getRolePage(aKey, {
          expectedWorkspace: "auditor",
          expectedIdentity: STAFF_ACCOUNTS[aKey].displayName,
          authenticateFn: (p) => signInStaffUI(p, aKey, revealSpeed, signal),
        });
        await activeChoreography?.setStage(aPage, {
          scenario: activeChoreography?.stage?.scenario || "Sealed Auditor Panel",
          role: STAFF_ACCOUNTS[aKey].displayName,
          action: "Revealing sealed ballot to tally 4-of-6 governance verdict",
          progress: `Reveal ${audIdx + 1} of ${assigned.length}`,
        });
        const aView = await loadMedicalCaseUI(aPage, "reviews", claimId, "fast", signal);
        if (["APPROVED", "REJECTED"].includes(aView.review?.status ?? "")) {
          view = aView;
          break;
        }
        if (aView.viewerHasVoted || !aView.viewerCommitment) continue;

        if (vault) {
          const viewerSubject = aView.viewerSubjectId || subjectId;
          const ballotKey = sealedBallotStorageKey(viewerSubject, aView.review.id, aView.review.round);
          await hydrateSealedBallot(vault, aPage, {
            ballotKey,
            expectedCommitment: aView.viewerCommitment,
          });
        }

        const revealBtn = aPage.locator("#medical-review").getByRole("button", { name: "Reveal sealed ballot", exact: true });
        await waitForEnabled(revealBtn, `${aKey} Reveal sealed ballot`, 45_000, signal);
        const { resp, rawText } = await postMedicalReviewWithMemoryGuard(
          aPage,
          () => revealBtn.click(),
          { label: `${aKey} reveal sealed ballot`, deadlineIso: view.review?.revealDeadline, signal },
        );
        if (!resp.ok()) throw new Error(`${aKey} reveal sealed ballot failed: ${rawText}`);
        await browser.saveStorage(aKey);
        view = await loadMedicalCaseUI(aPage, "reviews", claimId, "fast", signal);
        if (["APPROVED", "REJECTED"].includes(view.review?.status ?? "")) {
          break;
        }
      }
    }

    const iCheckPage = await browser.getRolePage("insurer", { expectedWorkspace: "insurer", authenticateFn: p => signInStaffUI(p, "insurer", "fast", signal) });
    const finalView = await loadMedicalCaseUI(iCheckPage, "claims", claimId, speed, signal);
    await presentFrameResult(iCheckPage, iCheckPage.locator("#medical-review"), {
      speedKey: speed,
      pauseKind: "afterCertificateMs",
      signal,
      choreography: activeChoreography,
    });
    await evidence.captureScreenshot(iCheckPage, segmentId, `panel-${finalView.review?.status?.toLowerCase() ?? "done"}`);
    if (targetOutcome === "APPROVE" && finalView.review?.status !== "APPROVED") {
      throw new Error(`Expected panel APPROVED for ${claimId}, got ${finalView.review?.status}`);
    }
    if (targetOutcome === "REJECT" && finalView.review?.status !== "REJECTED") {
      throw new Error(`Expected panel REJECTED for ${claimId}, got ${finalView.review?.status}`);
    }
    return finalView;
  } finally {
    browser.setPanelMode(false);
    await browser.closeAuditorContexts();
  }
}

export async function onboardSingleCustomerUI(ctx, customer, { presentationPacing = false } = {}) {
  const { browser, checkpoint, speed, signal } = ctx;
  const stepSpeed = presentationPacing ? speed : "fast";

  // 1. Fail-safe Insurer queue read + reconcile KYC
  const insurerPage = await browser.getRolePage("insurer", {
    expectedWorkspace: "insurer",
    expectedIdentity: STAFF_ACCOUNTS.insurer.displayName,
    authenticateFn: (p) => signInStaffUI(p, "insurer", stepSpeed, signal),
  });
  await navigateWorkspaceSection(insurerPage, "insurer", "customers");
  const existingCustomers = await readCustomersStrict(insurerPage);
  let row = existingCustomers.find((c) => c.email?.toLowerCase() === customer.email.toLowerCase()) ?? null;
  let memberId = row?.memberId ?? checkpoint.state.customers[customer.key]?.memberId ?? null;

  const kycDecision = reconcileCustomerOnboarding({ customerRow: row });
  if (kycDecision.nextStep === "SIGNUP") {
    const custPage = await browser.getRolePage(`customer_${customer.key}`, { authenticateFn: undefined });
    await signUpCustomerUI(custPage, customer, stepSpeed, signal);
    const iPage = await browser.getRolePage("insurer", { expectedWorkspace: "insurer" });
    memberId = await approveCustomerKYCUI(iPage, customer.email, stepSpeed, signal);
  } else if (kycDecision.nextStep === "APPROVE_KYC") {
    memberId = await approveCustomerKYCUI(insurerPage, customer.email, stepSpeed, signal);
  } else if (kycDecision.nextStep === "BLOCKED") {
    throw new Error(`Customer "${customer.email}" is in non-onboardable status "${kycDecision.status}".`);
  }

  // 2. Customer sign-in & authoritative member identity verification
  await browser.closeContext?.("insurer");
  const cPage = await browser.getRolePage(`customer_${customer.key}`, {
    expectedWorkspace: "policyholder",
    authenticateFn: (p) =>
      signInCustomerUI(p, customer.email, customer.fullName, stepSpeed, {
        expectedMemberId: memberId || undefined,
        verifyFullName: !customer.preSeeded,
        signal,
      }),
  });
  if (!memberId) {
    const profile = await readCustomerProfileStrict(cPage);
    memberId = profile.memberId;
  }
  if (!memberId) {
    throw new Error(`Failed to resolve authoritative memberId for "${customer.email}".`);
  }

  // 3. Reconcile Bank linking & Policy status
  let center = await readBankCenterStrict(cPage);
  let rec = reconcileCustomerOnboarding({
    customerRow: { memberId, status: "ACTIVE" },
    bankAccounts: center.accounts ?? [],
    bankLinks: center.links ?? [],
    policies: center.policies ?? [],
    targetPackageId: customer.packageId,
  });

  if (rec.nextStep === "REQUEST_BANK_LINK") {
    await requestBankLinkUI(cPage, customer, stepSpeed, signal);
    rec = { ...rec, nextStep: "WAIT_BANK_VERIFY" };
  }
  if (rec.nextStep === "WAIT_BANK_VERIFY") {
    await browser.closeContext?.(`customer_${customer.key}`);
    const bPage = await browser.getRolePage("bank", {
      expectedWorkspace: "bank",
      expectedIdentity: STAFF_ACCOUNTS.bank.displayName,
      authenticateFn: (p) => signInStaffUI(p, "bank", stepSpeed, signal),
    });
    await verifyBankLinkUI(bPage, { memberId, openingBalanceBdt: customer.openingBalanceBdt }, stepSpeed, signal);
    await browser.closeContext?.("bank");
  }

  const cPage2 = await browser.getRolePage(`customer_${customer.key}`, {
    expectedWorkspace: "policyholder",
    authenticateFn: (p) =>
      signInCustomerUI(p, customer.email, customer.fullName, stepSpeed, {
        expectedMemberId: memberId,
        verifyFullName: !customer.preSeeded,
        signal,
      }),
  });
  center = await readBankCenterStrict(cPage2);
  rec = reconcileCustomerOnboarding({
    customerRow: { memberId, status: "ACTIVE" },
    bankAccounts: center.accounts ?? [],
    bankLinks: center.links ?? [],
    policies: center.policies ?? [],
    targetPackageId: customer.packageId,
  });

  let policyId = rec.policyId;
  if (rec.nextStep === "ACQUIRE_POLICY") {
    const start = ctx.plan.serviceDate;
    const endDateObj = new Date(Date.parse(start + "T00:00:00Z"));
    endDateObj.setUTCFullYear(endDateObj.getUTCFullYear() + 1);
    endDateObj.setUTCDate(endDateObj.getUTCDate() - 1);
    const endDate = endDateObj.toISOString().slice(0, 10);
    policyId = await acquireMedicalPolicyUI(cPage2, { packageId: customer.packageId, startDate: start, endDate }, stepSpeed, signal);
    await payFirstPremiumOtpUI(cPage2, policyId, stepSpeed, signal);
  } else if (rec.nextStep === "PAY_FIRST_PREMIUM") {
    await payFirstPremiumOtpUI(cPage2, policyId, stepSpeed, signal);
  } else if (rec.nextStep !== "DONE") {
    throw new Error(`Unexpected onboarding reconciliation state for ${memberId}: ${JSON.stringify(rec)}`);
  }

  // 4. Authoritative final policy verification
  const finalCenter = await readBankCenterStrict(cPage2);
  const finalPolicy = (finalCenter.policies ?? []).find((p) => p.id === policyId);
  if (!finalPolicy || finalPolicy.status !== "ACTIVE" || !finalPolicy.coverStartDate || !finalPolicy.paidThroughDate) {
    throw new Error(
      `Authoritative post-onboarding policy check failed for "${customer.email}": ${JSON.stringify(finalPolicy ?? null)}`,
    );
  }

  await browser.saveStorage(`customer_${customer.key}`);
  const summary = {
    key: customer.key,
    fullName: customer.fullName,
    email: customer.email,
    memberId,
    policyId,
    packageId: customer.packageId,
    status: finalPolicy.status,
  };
  checkpoint.recordCustomer(customer.key, summary);
  return summary;
}

export async function runCommonStageAUI(
  ctx,
  scenario,
  { customerKey, skipVerifyAssociation = false, runOcrDemo = false, segmentId },
) {
  const { browser, checkpoint, evidence, speed, signal } = ctx;
  const effectiveSpeed = activeChoreography
    ? activeChoreography.resolveInteractionSpeed(speed, { workflowKey: "stageA" })
    : speed;
  const cust = ctx.plan.customers[customerKey] ?? checkpoint.state.customers[customerKey];
  const savedCust = checkpoint.state.customers[customerKey] ?? cust;
  const memberId = savedCust?.memberId;
  const policyId = savedCust?.policyId;
  if (!cust || !memberId || !policyId) {
    throw new Error(`Missing onboarded customer/policy state for "${customerKey}". Run seg02-onboarding first.`);
  }

  const hospitalId = STAFF_ACCOUNTS.hospital2.hospitalId;
  const expectedEpisodeId = computeMedicalEpisodeId(hospitalId, scenario.invoiceNumber);
  const expectedPatientRefHash = computePatientReferenceHash(memberId);
  const expectedBillMinor = parseBdtToPoisha(scenario.hospitalBillBdt);

  const existingSc = checkpoint.state.scenarios[scenario.scenarioKey] ?? {};
  if (existingSc.episodeId && existingSc.episodeId !== expectedEpisodeId) {
    throw new Error(
      `Checkpoint episodeId "${existingSc.episodeId}" conflicts with deterministic episodeId "${expectedEpisodeId}" for ${scenario.invoiceNumber}.`,
    );
  }

  let episodeId = expectedEpisodeId;
  let claimId = existingSc.claimId ?? "";
  let evidenceUploaded = Boolean(existingSc.evidenceUploaded);
  let receiptConfirmed = Boolean(existingSc.receiptConfirmed);

  function assertEpisodeMatchesScenario(ep) {
    if (ep.hospitalId && ep.hospitalId !== hospitalId) {
      throw new Error(`Episode ${ep.id} hospitalId mismatch: expected "${hospitalId}", got "${ep.hospitalId}".`);
    }
    if (ep.service && ep.service !== "DIAGNOSTIC") {
      throw new Error(`Episode ${ep.id} service mismatch: expected "DIAGNOSTIC", got "${ep.service}".`);
    }
    if (ep.serviceDate && ep.serviceDate !== ctx.plan.serviceDate) {
      throw new Error(`Episode ${ep.id} serviceDate mismatch: expected "${ctx.plan.serviceDate}", got "${ep.serviceDate}".`);
    }
    if (ep.billMinor !== undefined && ep.billMinor !== expectedBillMinor) {
      throw new Error(`Episode ${ep.id} billMinor mismatch: expected ${expectedBillMinor}, got ${ep.billMinor}.`);
    }
    if (ep.patientReferenceHash && ep.patientReferenceHash !== expectedPatientRefHash) {
      throw new Error(
        `Episode ${ep.id} patientReferenceHash mismatch: belongs to another patient (${ep.patientReferenceHash} !== ${expectedPatientRefHash}).`,
      );
    }
  }

  // Step 1: Authoritative Hospital 2 Intake reconciliation (handles committed episode with lost local checkpoint)
  const insurerPage = await browser.getRolePage("insurer", {
    expectedWorkspace: "insurer",
    expectedIdentity: STAFF_ACCOUNTS.insurer.displayName,
    authenticateFn: (p) => signInStaffUI(p, "insurer", speed, signal),
  });
  let insurerIntake = await readMedicalIntakeStrict(insurerPage);
  let ep = insurerIntake.episodes.find((e) => e.id === expectedEpisodeId) ?? null;

  if (!ep) {
    if (existingSc.episodeId) {
      throw new Error(
        `Ambiguous recovery: checkpoint recorded episodeId "${existingSc.episodeId}" for ${scenario.scenarioKey}, but it does not exist on the ledger.`,
      );
    }
    const hospPage = await browser.getRolePage("hospital2", {
      expectedWorkspace: "hospital",
      expectedIdentity: STAFF_ACCOUNTS.hospital2.displayName,
      authenticateFn: (p) => signInStaffUI(p, "hospital2", speed, signal),
    });
    await navigateWorkspaceSection(hospPage, "hospital", "intake");
    const hospRecovery = await readBrowserRecoveryState(hospPage);
    if (hospRecovery.hasSavedAction && hospRecovery.savedAction?.command?.operation === "saveMedicalEpisode") {
      await recoverSavedWorkflowActionIfPresent(hospPage, ["saveMedicalEpisode"]);
      insurerIntake = await readMedicalIntakeStrict(insurerPage);
      ep = insurerIntake.episodes.find((e) => e.id === expectedEpisodeId) ?? null;
    }
    if (!ep) {
      const savedEp = await saveHospitalEpisodeUI(
        hospPage,
        {
          episodeReference: scenario.invoiceNumber,
          memberId,
          service: "DIAGNOSTIC",
          serviceDate: ctx.plan.serviceDate,
          billBdt: scenario.hospitalBillBdt,
          diagnosisCode: scenario.diagnosis,
        },
        effectiveSpeed,
        signal,
      );
      if (savedEp.id !== expectedEpisodeId) {
        throw new Error(
          `Hospital intake returned unexpected episodeId "${savedEp.id}" (expected deterministic "${expectedEpisodeId}").`,
        );
      }
      insurerIntake = await readMedicalIntakeStrict(insurerPage);
      ep = insurerIntake.episodes.find((e) => e.id === expectedEpisodeId) ?? null;
      if (!ep) {
        throw new Error(`Episode "${expectedEpisodeId}" did not appear in /api/medical/intake after saving.`);
      }
    }
  }

  assertEpisodeMatchesScenario(ep);
  episodeId = ep.id;
  checkpoint.recordScenario(scenario.scenarioKey, {
    customerKey,
    customerName: cust.fullName,
    episodeId,
    invoiceNumber: scenario.invoiceNumber,
    payableBdt: scenario.expectedPayableBdt,
  });

  // Step 2: Reconcile Insurer Association Verification
  if (ep.associationStatus === "VERIFIED") {
    if (ep.beneficiaryId && ep.beneficiaryId !== memberId) {
      throw new Error(
        `Episode ${episodeId} is VERIFIED for beneficiary "${ep.beneficiaryId}", conflicting with "${memberId}".`,
      );
    }
    checkpoint.recordScenario(scenario.scenarioKey, { associationVerified: true });
  } else if (ep.associationStatus === "PENDING") {
    await navigateWorkspaceSection(insurerPage, "insurer", "customers");
    const insRecovery = await readBrowserRecoveryState(insurerPage);
    if (insRecovery.hasSavedAction && insRecovery.savedAction?.command?.operation === "verifyMedicalAssociation") {
      await recoverSavedWorkflowActionIfPresent(insurerPage, ["verifyMedicalAssociation"]);
      insurerIntake = await readMedicalIntakeStrict(insurerPage);
      ep = insurerIntake.episodes.find((e) => e.id === episodeId) ?? ep;
    }
    if (ep.associationStatus !== "VERIFIED") {
      await verifyOrRevokeAssociationUI(
        insurerPage,
        {
          episodeId,
          memberId,
          decision: "VERIFY",
          decisionBasis: skipVerifyAssociation
            ? "Already verified association reused cleanly"
            : `Verified CMH intake ${scenario.invoiceNumber} against ${memberId}`,
        },
        effectiveSpeed,
        signal,
      );
      insurerIntake = await readMedicalIntakeStrict(insurerPage);
      ep = insurerIntake.episodes.find((e) => e.id === episodeId) ?? ep;
      if (ep.associationStatus !== "VERIFIED") {
        throw new Error(`Episode ${episodeId} remains in status "${ep.associationStatus}" after verification.`);
      }
      if (ep.beneficiaryId && ep.beneficiaryId !== memberId) {
        throw new Error(`Episode ${episodeId} beneficiary mismatch "${ep.beneficiaryId}" !== "${memberId}".`);
      }
    }
    checkpoint.recordScenario(scenario.scenarioKey, { associationVerified: true });
  } else {
    throw new Error(`Episode ${episodeId} has unexpected associationStatus "${ep.associationStatus}".`);
  }

  // Step 3: Reconcile Customer Claim Preparation & Submission
  await browser.closeContext?.("hospital2");
  const cPage = await browser.getRolePage(`customer_${customerKey}`, {
    expectedWorkspace: "policyholder",
    authenticateFn: (p) =>
      signInCustomerUI(p, cust.email, cust.fullName, speed, {
        expectedMemberId: memberId,
        verifyFullName: !cust.preSeeded,
        signal,
      }),
  });
  await navigateWorkspaceSection(cPage, "policyholder", "claims");
  const custRecovery = await readBrowserRecoveryState(cPage);
  if (
    custRecovery.hasSavedAction &&
    ["prepareMedicalClaim", "submitMedicalClaim"].includes(custRecovery.savedAction?.command?.operation ?? "")
  ) {
    await recoverSavedWorkflowActionIfPresent(cPage, ["prepareMedicalClaim", "submitMedicalClaim"]);
  }

  let custIntake = await readMedicalIntakeStrict(cPage);
  let matchingClaims = (custIntake.claims ?? []).filter((c) => c.episodeId === episodeId);
  if (matchingClaims.length > 1) {
    throw new Error(
      `Ambiguous recovery: found ${matchingClaims.length} claims referencing episode "${episodeId}": ${matchingClaims.map((c) => c.id).join(", ")}.`,
    );
  }

  if (matchingClaims.length === 1) {
    const foundClaim = matchingClaims[0];
    if (foundClaim.policyId && foundClaim.policyId !== policyId) {
      throw new Error(`Recovered claim ${foundClaim.id} policy mismatch: expected "${policyId}", got "${foundClaim.policyId}".`);
    }
    if (foundClaim.claimantId && foundClaim.claimantId !== memberId) {
      throw new Error(`Recovered claim ${foundClaim.id} claimant mismatch: expected "${memberId}", got "${foundClaim.claimantId}".`);
    }
    if (existingSc.claimId && existingSc.claimId !== foundClaim.id) {
      throw new Error(
        `Checkpoint claimId "${existingSc.claimId}" conflicts with ledger claimId "${foundClaim.id}" for episode "${episodeId}".`,
      );
    }
    if (scenario.expectedPayableBdt && foundClaim.amountMinor !== undefined) {
      const expectedPayableMinor = parseBdtToPoisha(scenario.expectedPayableBdt);
      if (foundClaim.amountMinor !== expectedPayableMinor) {
        throw new Error(
          `Recovered claim ${foundClaim.id} amountMinor (${foundClaim.amountMinor}) differs from expected (${expectedPayableMinor}).`,
        );
      }
    }
    claimId = foundClaim.id;
    checkpoint.recordScenario(scenario.scenarioKey, { claimId, claimVersion: foundClaim.version ?? 1 });
  } else {
    if (existingSc.claimId) {
      throw new Error(
        `Ambiguous recovery: checkpoint recorded claimId "${existingSc.claimId}" for episode "${episodeId}", but customer /api/medical/intake returned none.`,
      );
    }
    const claim = await prepareAndSubmitClaimUI(
      cPage,
      { policyId, episodeId, expectedPayableBdt: scenario.expectedPayableBdt },
      effectiveSpeed,
      signal,
    );
    claimId = claim.id;
    checkpoint.recordScenario(scenario.scenarioKey, { claimId, claimVersion: claim.version ?? 1 });
  }

  // Step 4: Reconcile Encrypted Evidence Upload (+ Optional Live OCR Demo)
  let reviewView = await readMedicalReviewStrict(cPage, claimId);
  const expectedPdfHash = sha256Hex(readFileSync(scenario.pdfPath)).toLowerCase();
  const existingDoc = (reviewView.documents ?? []).find((d) => d.id === scenario.evidenceId) ?? null;

  if (existingDoc) {
    if (existingDoc.claimId && existingDoc.claimId !== claimId) {
      throw new Error(`Evidence ${scenario.evidenceId} belongs to claim "${existingDoc.claimId}", not "${claimId}".`);
    }
    if (existingDoc.documentType && existingDoc.documentType !== "INVOICE") {
      throw new Error(`Evidence ${scenario.evidenceId} has unexpected documentType "${existingDoc.documentType}".`);
    }
    if (existingDoc.contentHash && existingDoc.contentHash.toLowerCase() !== expectedPdfHash) {
      throw new Error(
        `Evidence ${scenario.evidenceId} contentHash (${existingDoc.contentHash}) does not match PDF (${expectedPdfHash}).`,
      );
    }
    evidenceUploaded = true;
    checkpoint.recordScenario(scenario.scenarioKey, { evidenceUploaded: true, evidenceId: scenario.evidenceId });
  } else {
    if (evidenceUploaded) {
      throw new Error(
        `Ambiguous recovery: checkpoint marked evidenceUploaded for "${scenario.evidenceId}", but claim "${claimId}" lacks that document.`,
      );
    }
    const allEvidence = await readEvidenceReferencesStrict(insurerPage);
    const conflictingRef = allEvidence.find((ref) => ref.id === scenario.evidenceId);
    if (conflictingRef) {
      throw new Error(
        `Ambiguous recovery: evidenceId "${scenario.evidenceId}" already exists on claim "${conflictingRef.claimId}" (v${conflictingRef.claimVersion}).`,
      );
    }
    if (reviewView.claim?.status && reviewView.claim.status !== "SUBMITTED") {
      throw new Error(
        `Cannot upload evidence "${scenario.evidenceId}": claim ${claimId} is already in status "${reviewView.claim.status}".`,
      );
    }

    await uploadEncryptedEvidenceUI(
      cPage,
      {
        claimId,
        evidenceId: scenario.evidenceId,
        documentType: "INVOICE",
        pdfPath: scenario.pdfPath,
        passphrase: scenario.passphrase,
      },
      effectiveSpeed,
      signal,
    );
    reviewView = await readMedicalReviewStrict(cPage, claimId);
    const uploadedDoc = (reviewView.documents ?? []).find((d) => d.id === scenario.evidenceId);
    if (!uploadedDoc) {
      throw new Error(`Evidence "${scenario.evidenceId}" missing from /api/medical/review documents after upload.`);
    }
    if (uploadedDoc.contentHash && uploadedDoc.contentHash.toLowerCase() !== expectedPdfHash) {
      throw new Error(
        `Uploaded evidence "${scenario.evidenceId}" contentHash (${uploadedDoc.contentHash}) mismatch against PDF (${expectedPdfHash}).`,
      );
    }
    evidenceUploaded = true;
    checkpoint.recordScenario(scenario.scenarioKey, { evidenceUploaded: true, evidenceId: scenario.evidenceId });
  }

  if (runOcrDemo && !existingSc.ocrResult && (reviewView.claim?.status ?? "SUBMITTED") === "SUBMITTED") {
    const ocrResult = await retrieveDecryptAndOcrUI(
      cPage,
      {
        evidenceId: scenario.evidenceId,
        passphrase: scenario.passphrase,
        downloadDir: evidence.downloadsDir,
        expectFields: {
          invoiceNumber: scenario.invoiceNumber,
          serviceDate: ctx.plan.serviceDate,
          totalBdt: scenario.receiptBillBdt,
        },
      },
      speed,
      signal,
    );
    checkpoint.recordScenario(scenario.scenarioKey, { ocrResult });
    await evidence.captureScreenshot(cPage, segmentId, `${scenario.scenarioKey}-ocr-confirmed`);
    reviewView = await readMedicalReviewStrict(cPage, claimId);
  }

  // Step 5: Reconcile Confirm Receipt Details (avoid re-submission once claim/Oracle has advanced)
  const currentClaimStatus = reviewView.claim?.status ?? "SUBMITTED";
  const currentOracleForVersion =
    reviewView.oracle && reviewView.oracle.claimVersion === reviewView.claim?.version ? reviewView.oracle : null;
  if (currentClaimStatus !== "SUBMITTED" || Boolean(currentOracleForVersion)) {
    receiptConfirmed = true;
    checkpoint.recordScenario(scenario.scenarioKey, { receiptConfirmed: true });
  } else if (!receiptConfirmed) {
    await confirmReceiptDetailsUI(
      cPage,
      {
        claimId,
        evidenceId: scenario.evidenceId,
        invoiceNumber: scenario.invoiceNumber,
        billBdt: scenario.receiptBillBdt,
      },
      effectiveSpeed,
      signal,
    );
    receiptConfirmed = true;
    checkpoint.recordScenario(scenario.scenarioKey, { receiptConfirmed: true });
  }

  receiptConfirmed = true;
  checkpoint.recordScenario(scenario.scenarioKey, { receiptConfirmed: true });
  activeChoreography?.markWorkflowSeen("stageA");

  await browser.closeContext?.(`customer_${customerKey}`);
  return { episodeId, claimId, memberId, policyId };
}
