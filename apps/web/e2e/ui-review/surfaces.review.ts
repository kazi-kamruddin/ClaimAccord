import { mkdir } from "node:fs/promises";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page, type Route } from "@playwright/test";
import { workspaceSections } from "../../lib/workspace/sections";
import { encryptEvidenceBytes } from "../../lib/evidence/browser-crypto";
import { invoicePDF } from "../invoice-pdf";

const widths = [320, 375, 768, 1024, 1280, 1440];
const themes = ["dark", "light"] as const;
const phases = ["before", "foundation", "primitives", "shell", "after"];
const requestedPhase = process.env.UI_REVIEW_PHASE ?? "after";
const phase = phases.includes(requestedPhase) ? requestedPhase : "after";
const screens = resolve(__dirname, "../../../../ai-handoffs/ui-overhaul/screens", phase);
const tags = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"];

type Surface = { name: string; url: string; accountId?: string; notFound?: boolean; registered?: boolean };
type State = "default" | "empty" | "error" | "loading" | "disabled" | "pending" | "success" | "prepared" | "case" | "funded" | "settled" | "sampling" | "receipt" | "code" | "profile" | "card";
type Theme = (typeof themes)[number];

const roles = [
  { workspace: "insurer", role: "insurerAdmin", accountId: "insurer-admin" },
  { workspace: "policyholder", role: "policyholder", accountId: "policyholder-1" },
  { workspace: "hospital", role: "hospitalOfficer", accountId: "hospital-officer" },
  { workspace: "bank", role: "bankOfficer", accountId: "bank-officer" },
  { workspace: "auditor", role: "auditor", accountId: "auditor" },
] as const;

const entry: Surface[] = [
  { name: "home", url: "/" },
  { name: "signin", url: "/signin" },
  { name: "signup", url: "/signup" },
  { name: "workspace-picker", url: "/workspace" },
  { name: "showcase", url: "/showcase" },
  { name: "global-not-found", url: "/ui-review-synthetic-missing", notFound: true },
  { name: "workspace-not-found", url: "/workspace/insurer/ui-review-synthetic-missing", notFound: true, accountId: "insurer-admin" },
  { name: "research", url: "/research", accountId: "insurer-admin" },
];

const anchors: Record<string, string[]> = {
  home: ["top", "policies", "network"],
  signin: ["customer-access-heading"],
  signup: ["customer-access-heading"],
  "workspace-picker": ["customer-access-options", "staff-sign-in"],
  showcase: ["boundary-table-caption"],
  "workspace-not-found": ["workspace-not-found"],
  "insurer-claims": ["medical-review"],
  "insurer-customers": ["customer-onboarding-heading"],
  "insurer-products": ["guided-workflow"],
  "insurer-partners": ["medical-registry"],
  "insurer-premiums": ["premium-operations"],
  "insurer-evidence": ["retrieve-evidence"],
  "insurer-tools": ["ledger-tools"],
  "policyholder-payments": ["premium-center", "manual-premium"],
  "policyholder-claims": ["medical-review"],
  "policyholder-documents": ["retrieve-evidence"],
  "policyholder-profile": ["my-profile-heading", "verified-name-help"],
  "hospital-intake": ["guided-workflow"],
  "hospital-records": ["ledger-tools"],
  "bank-accounts": ["bank-desk"],
  "bank-collections": ["bank-desk"],
  "bank-records": ["ledger-tools"],
  "auditor-reviews": ["medical-review", "retrieve-evidence"],
  "auditor-evidence": ["retrieve-evidence"],
  "auditor-tools": ["ledger-tools"],
};

// The network guard aborts unexpected requests before they reach the app.
const collection = { links: [], accounts: [], banks: [], policies: [], mandates: [], collections: [] };
const syntheticProfile = {
  fullName: "Synthetic UI review member", phone: "00000000000",
  email: "synthetic-profile@example.invalid", status: "ACTIVE",
};
const syntheticAccess = { displayCode: "123456", message: "A synthetic code is ready for this review." };
const fixtures: Record<string, object> = {
  "/api/customer/profile": { customer: syntheticProfile },
  "/api/operations/notifications": { notifications: [] },
  "/api/operations/banking/communications": { communications: [] },
  "/api/banking/bank-desk": collection,
  "/api/banking/premium-center": collection,
  "/api/medical/oracle-governance": { supported: true, issuers: [], feeds: [], rosters: [], releases: [] },
  "/api/medical/offers": { offers: [] },
  "/api/medical/registry": { incompleteCount: 0, snapshots: [] },
  "/api/ledger/collection": { result: [] },
  "/api/ledger/policy": { result: [] },
};

const receiptFixture = {
  id: "synthetic-auditor-evidence", claimId: "synthetic-auditor-claim",
  passphrase: "synthetic auditor review passphrase",
  bytes: invoicePDF("SYNTHETIC-0250", "2026-11-24", "125.50"),
  fields: { invoiceNumber: "SYNTHETIC-0250", serviceDate: "2026-11-24", totalBdt: "125.50" },
};

const premiumFixture = {
  ...collection,
  banks: [{ id: "synthetic-bank", name: "Synthetic Review Bank" }],
  accounts: [{ id: "synthetic-account", bankId: "synthetic-bank", accountLabel: "Synthetic review account", maskedAccount: "**** 0001", balanceMinor: 40_000, status: "VERIFIED" }],
  policies: [{
    id: "synthetic-policy", packageId: "synthetic-package", status: "ACTIVE",
    createdAt: "2026-11-01", startDate: "2026-11-01", endDate: "2027-01-01", premiumMinor: 12_500,
    paidThroughDate: "2026-11-30", nextPremiumDueDate: "2026-12-01", bankIds: ["synthetic-bank"],
    nextInstallment: { start: "2026-12-01", end: "2026-12-31", amountMinor: 12_500 },
    coverStartDate: "2026-11-01", reinstatedDate: "", standing: { canPay: true, note: "Synthetic premium fixture" },
    insurerAccount: { id: "synthetic-insurer-account", bankId: "synthetic-bank", accountLabel: "Synthetic insurer account", maskedAccount: "**** 0002" },
  }],
};

const medicalCase = {
  claim: { id: "synthetic-claim", status: "MEDICAL_REVIEW_REQUIRED", version: 1, episodeRevision: 1, appealCount: 0 },
  review: {
    id: "synthetic-review", round: 1, status: "OPEN", deadline: "2027-01-01T00:00:00Z",
    assignedAuditorIds: ["synthetic-auditor-a", "synthetic-auditor-b", "synthetic-auditor-c", "synthetic-auditor-d"],
  },
  facts: null, appeal: null, clarification: null, appealExplanation: null,
  documents: [], grants: [], checks: [], decisions: [],
  timeline: {
    nextAction: "Synthetic panel case awaits review", referrals: ["Synthetic referral reason"],
    oracle: { snapshotId: "synthetic-registry", modelVersion: "synthetic-model", modelHash: "a".repeat(64), finalizationCode: "NEGATIVE_RESULT" },
    milestones: [],
  },
};

const bankAccount = {
  id: "synthetic-bank-account", ownerId: "synthetic-member", accountLabel: "Synthetic member account",
  maskedAccount: "**** 0001", balanceMinor: 164_000,
};
const bankDeskFixtures = {
  links: [{ ...bankAccount, id: "synthetic-link", bankId: "synthetic-bank", status: "PENDING" }],
  mandates: [{ id: "synthetic-mandate", ownerId: bankAccount.ownerId, amountMinor: 36_000, intervalDays: 30,
    status: "PENDING", nextDebitDate: "2026-12-01", expiryDate: "2027-04-01", account: bankAccount }],
  collections: [{ id: "synthetic-collection", mandateId: "synthetic-mandate", amountMinor: 36_000,
    status: "BOUNCED", dueDate: "2026-12-01", attemptCount: 1, failureCode: "INSUFFICIENT_FUNDS", account: bankAccount }],
};

function dashboard(state: State) {
  const populated = state === "default";
  return {
    title: "UI review dashboard", description: "Synthetic dashboard fixture",
    metrics: [{ label: "Review fixture", value: populated ? 1 : 0, hint: "Synthetic fixture data" }],
    queueTitle: "UI review queue",
    queue: populated ? [{ id: "synthetic-ui-review-001", title: "Synthetic review record", detail: "Synthetic status fixture in BDT", status: "PENDING_REVIEW" }] : [],
    recentClaims: [],
    accountCards: state === "funded" ? [{
      id: bankAccount.id, label: bankAccount.accountLabel, maskedAccount: bankAccount.maskedAccount,
      accountType: "CUSTOMER", balanceMinor: bankAccount.balanceMinor, currency: "BDT", status: "VERIFIED",
    }] : [],
  };
}

async function intercept(page: Page, baseURL: string, state: State, surface: Surface) {
  const problems: string[] = [];
  const intentionalErrors = new Set<string>();
  const pendingRoutes: Route[] = [];
  const origin = new URL(baseURL).origin;
  if (surface.notFound) intentionalErrors.add(new URL(surface.url, baseURL).href);

  page.on("pageerror", (error) => problems.push(error.message));
  page.on("console", (message) => {
    if (message.type() !== "error") return;
    if (intentionalErrors.has(message.location().url) && /40[04]|503/.test(message.text())) return;
    problems.push(message.text());
  });
  page.on("requestfailed", (request) => {
    if (request.failure()?.errorText === "net::ERR_ABORTED" && new URL(request.url()).origin === origin) return;
    problems.push("Request failed: " + request.url());
  });
  await page.context().route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== origin) {
      problems.push("Unexpected origin: " + url.origin);
      return route.abort("blockedbyclient");
    }
    if (!url.pathname.startsWith("/api/")) return route.continue();
    if (request.method() === "POST" && ["/api/auth/login", "/api/auth/signup"].includes(url.pathname)) {
      if (state === "loading") {
        pendingRoutes.push(route);
        return;
      }
      if (state === "error") {
        intentionalErrors.add(url.href);
        return route.fulfill({ status: 503, json: { message: "Synthetic code service temporarily unavailable" } });
      }
      const { action } = request.postDataJSON() as { action: string };
      if (action === "request") return route.fulfill({ json: syntheticAccess });
      if (action === "verify" || action === "profile") return route.fulfill({ json: {} });
    }
    if (request.method() === "POST" && url.pathname === "/api/customer/profile" && surface.registered) {
      const { phone } = request.postDataJSON() as { phone: string };
      return route.fulfill({ json: { customer: { ...syntheticProfile, phone } } });
    }
    if (request.method() === "POST" && url.pathname === "/api/evidence/" + receiptFixture.id && state === "receipt") {
      const encrypted = await encryptEvidenceBytes(receiptFixture.bytes, receiptFixture.passphrase, {
        claimId: receiptFixture.claimId, evidenceId: receiptFixture.id,
      });
      return route.fulfill({ body: Buffer.from(encrypted.envelope), headers: {
        "x-evidence-claim-id": receiptFixture.claimId,
        "x-content-sha256": encrypted.contentHash,
        "x-evidence-access-id": "synthetic-auditor-access",
      } });
    }
    if (request.method() === "GET" && url.pathname === "/api/medical/audit-period" && state === "sampling") {
      return route.fulfill({ json: { period: {
        id: "synthetic-audit-period", status: "OPEN", startsAt: "2026-11-28T08:00:00Z",
        endsAt: "2026-11-29T08:00:00Z", graceEndsAt: "2026-11-30T08:00:00Z", rateBps: 750,
        shares: [{ msp: "AuditorMSP", revealed: true }, { msp: "InsurerMSP", revealed: false }],
      } } });
    }
    if (request.method() === "POST" && url.pathname === "/api/evidence" && (state === "pending" || state === "success")) {
      return state === "pending"
        ? route.fulfill({ status: 202, json: { status: "PENDING_RECONCILIATION", message: "Synthetic unresolved status" } })
        : route.fulfill({ json: { result: { id: "synthetic-evidence" } } });
    }
    if (request.method() === "GET" && url.pathname === "/api/banking/premium-center" && state === "prepared") {
      return route.fulfill({ json: premiumFixture });
    }
    if (request.method() === "GET" && url.pathname === "/api/medical/review" && state === "case") {
      return route.fulfill({ json: medicalCase });
    }
    if (request.method() === "GET" && url.pathname === "/api/banking/bank-desk" && state === "funded") {
      return route.fulfill({ json: bankDeskFixtures });
    }
    if (request.method() === "GET" && url.pathname === "/api/medical/settlement" && surface.name === "bank-payouts") {
      if (state === "error") {
        intentionalErrors.add(url.href);
        return route.fulfill({ status: 503, json: { message: "Synthetic settlement temporarily unavailable" } });
      }
      return route.fulfill({ json: {
        claimId: "synthetic-claim", claimVersion: 2,
        approval: { hash: "b".repeat(64), path: "PANEL" },
        payout: { id: "synthetic-settlement", amountMinor: 8175, status: "CONFIRMED", transferId: "synthetic-transfer" },
      } });
    }
    if (request.method() === "GET" && url.pathname === "/api/dashboard") {
      if (state === "loading") {
        pendingRoutes.push(route);
        return;
      }
      if (state === "error") {
        intentionalErrors.add(url.href);
        return route.fulfill({ status: 503, json: { message: "Synthetic dashboard temporarily unavailable" } });
      }
      return route.fulfill({ json: { dashboard: dashboard(state) } });
    }
    if (request.method() === "GET" && Object.hasOwn(fixtures, url.pathname)) {
      return route.fulfill({ json: fixtures[url.pathname] });
    }
    problems.push("Unconfigured API fixture: " + request.method() + " " + url.pathname);
    return route.fulfill({ status: 501, json: { message: "No synthetic fixture for this endpoint." } });
  });
  return { problems, pendingRoutes };
}

async function preparePolicyholderState(page: Page, surface: Surface, state: State) {
  if (surface.name === "policyholder-payments" && state === "prepared") {
    await page.getByRole("button", { name: "Pay next installment by OTP" }).click();
    await expect(page.locator(".paymentSummary")).toContainText("synthetic-policy");
  }
  if (surface.name !== "policyholder-documents" || !["disabled", "pending", "success"].includes(state)) return;
  const card = page.getByRole("article").filter({ hasText: "Encrypt, store, and anchor evidence" });
  const submit = card.getByRole("button", { name: "Store ciphertext and record reference" });
  if (state === "disabled") {
    await expect(submit).toBeDisabled();
    return;
  }
  await card.getByLabel("Claim ID", { exact: true }).fill("synthetic-claim");
  await card.getByLabel("Evidence ID", { exact: true }).fill("synthetic-evidence");
  await card.getByLabel("Original file").setInputFiles({
    name: "synthetic.txt", mimeType: "text/plain", buffer: Buffer.from("Synthetic UI review evidence fixture."),
  });
  await card.getByLabel("Evidence passphrase", { exact: true }).fill("synthetic review passphrase");
  await card.getByLabel("Confirm passphrase").fill("synthetic review passphrase");
  await card.getByRole("button", { name: "Encrypt in browser", exact: true }).click();
  await expect(card.getByText("Ciphertext ready", { exact: true })).toBeVisible();
  await submit.click();
  if (state === "pending") {
    await expect(card.getByRole("status")).toContainText("Upload awaiting retry. The claim and evidence fields are locked until it completes.");
    await expect(card.getByRole("status")).toContainText("Registration is unresolved. Keep this page open and retry the original ciphertext; do not re-encrypt or change its identifiers.");
    await expect(card.getByRole("button", { name: "Retry original ciphertext", exact: true })).toBeEnabled();
    await expect(card.getByLabel("Claim ID", { exact: true })).toBeDisabled();
    await expect(card.getByLabel("Evidence ID", { exact: true })).toBeDisabled();
  } else {
    await expect(card.getByRole("status")).toContainText("linked to the current claim version");
  }
}

async function review(page: Page, baseURL: string, surface: Surface, state: State, theme: Theme) {
  const { problems, pendingRoutes } = await intercept(page, baseURL, state, surface);
  await page.addInitScript((value) => localStorage.setItem("block-insure-theme", value), theme);
  if (surface.accountId) {
    // Use the test server's normal HTTP-only demo sign-in without inspecting its session.
    const login = await page.request.post("/api/auth/demo-login", { data: { accountId: surface.accountId } });
    expect(login.ok()).toBe(true);
  }
  if (surface.registered) {
    const email = "synthetic-" + theme + "-" + state + "@example.invalid";
    const response = await page.request.post("/api/auth/login", { data: { action: "request", email } });
    expect(response.ok()).toBe(true);
    const { displayCode } = await response.json() as { displayCode: string };
    expect(displayCode).toMatch(/^\d{6}$/);
    const signIn = await page.request.post("/api/auth/login", { data: { action: "verify", email, code: displayCode } });
    expect(signIn.ok()).toBe(true);
  }
  await page.setViewportSize({ width: widths[0], height: 900 });
  const response = await page.goto(surface.url);
  if (!surface.notFound) expect(response?.ok()).toBe(true);
  await expect(page).toHaveURL(new URL(surface.url, baseURL).href);
  const main = page.locator("#main-content");
  await expect(main).toBeVisible();
  if (surface.name === "workspace-not-found") {
    await expect(page.getByRole("heading", { name: "Page not found", exact: true })).toBeVisible();
  }
  await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
  await expect(page.locator("html")).toHaveClass(new RegExp(`\\b${theme}\\b`));

  if (surface.name.endsWith("-overview")) {
    if (state === "loading") await expect(page.locator(".skeletonCard").first()).toBeVisible();
    else if (state === "error") await expect(page.getByText("Synthetic dashboard temporarily unavailable").first()).toBeVisible();
    else await expect(page.getByText("UI review queue", { exact: true })).toBeVisible();
  }

  await mkdir(screens, { recursive: true });
  const skip = page.getByRole("link", { name: "Skip to main content" });
  await page.keyboard.press("Tab");
  await expect(skip).toBeFocused();
  const focus = await skip.evaluate((element) => {
    const { bottom } = element.getBoundingClientRect();
    const { outlineStyle, outlineWidth } = getComputedStyle(element);
    return bottom > 0 && outlineStyle !== "none" && parseFloat(outlineWidth) >= 1;
  });
  expect.soft(focus, "Visible keyboard focus on the skip link").toBe(true);
  await page.keyboard.press("Enter");
  await expect(main).toBeFocused();
  await main.evaluate((element) => element.blur());

  if ((phase === "shell" || phase === "after") && surface.url.startsWith("/workspace/") && !surface.notFound) {
    const menu = page.locator(".sidebarSections > summary");
    const navigation = page.getByRole("navigation", { name: "Workspace pages" });
    await expect(navigation).toBeVisible();
    await menu.focus();
    await page.keyboard.press("Space");
    await expect(navigation).toBeHidden();
    await page.keyboard.press("Space");
    await expect(navigation).toBeVisible();
    await menu.evaluate((element) => element.blur());
  }
  await preparePolicyholderState(page, surface, state);
  if ((surface.name === "signin" || surface.name === "signup") && state !== "default") {
    const send = page.getByRole("button", { name: "Send code", exact: true });
    await page.getByLabel("Email address").fill("synthetic-access@example.invalid");
    await send.click();
    if (state === "loading") {
      await expect(send).toBeDisabled();
    } else if (state === "error") {
      await expect(main.getByRole("alert").and(main.locator(".formError"))).toHaveText("Synthetic code service temporarily unavailable");
    } else {
      const code = page.getByLabel("Verification code", { exact: true });
      await expect(code).toBeFocused();
      if (state === "profile" || state === "success") {
        await code.fill(syntheticAccess.displayCode);
        await page.getByRole("button", { name: "Verify code", exact: true }).click();
        await expect(page.getByLabel("Full name", { exact: true })).toBeFocused();
      }
      if (state === "success") {
        await page.getByLabel("Full name", { exact: true }).fill(syntheticProfile.fullName);
        await page.getByLabel("Phone", { exact: true }).fill(syntheticProfile.phone);
        await page.getByLabel("Date of birth").fill("1990-01-01");
        await page.getByLabel("National ID").fill("0000000000");
        await page.getByLabel("I consent to sharing my information with the insurer for coverage and claims").check();
        await page.getByRole("button", { name: "Submit profile", exact: true }).click();
        await expect(page.getByText("Profile submitted. The insurer will review it before you can sign in.")).toBeFocused();
      }
    }
  }
  if (surface.name === "policyholder-profile") {
    await expect(page.getByLabel("Full name (verified)")).toHaveValue(syntheticProfile.fullName);
    await expect(page.getByLabel("Full name (verified)")).toHaveAttribute("readonly", "");
    if (state === "success") {
      await page.getByLabel("Phone", { exact: true }).fill("00000000001");
      await page.getByRole("button", { name: "Save profile", exact: true }).click();
      await expect(page.getByRole("status").filter({ hasText: "Profile updated." })).toBeVisible();
    }
  }
  if (state === "case") {
    const card = page.locator("#medical-review");
    await card.getByLabel("Medical claim ID").fill("synthetic-claim");
    await card.getByRole("button", { name: "Load medical case" }).click();
    await expect(card.getByRole("region", { name: "Medical claim timeline" })).toBeVisible();
  }
  if (surface.name === "bank-accounts" && state === "funded") {
    await expect(page.locator(".bankAccountCard")).toContainText("Synthetic member account");
    await expect(page.locator("#bank-desk").getByRole("button", { name: "Verify and link" })).toBeEnabled();
  }
  if (surface.name === "bank-collections" && state === "funded") {
    await expect(page.locator("#bank-desk")).toContainText("The Insurer decides whether to retry");
  }
  if (surface.name === "bank-payouts" && (state === "settled" || state === "error")) {
    const card = page.getByRole("article", { name: "Medical settlement timeline" });
    await card.getByLabel("Medical settlement ID").fill("synthetic-settlement");
    await card.getByRole("button", { name: "Load medical settlement" }).click();
    if (state === "settled") await expect(card.getByText("Payout complete.")).toBeVisible();
    else await expect(card.getByRole("alert")).toHaveText("Synthetic settlement temporarily unavailable");
  }

  if (state === "sampling") {
    await page.getByText("Medical audit sampling", { exact: true }).click();
    await page.getByLabel("Audit period ID").fill("synthetic-audit-period");
    await page.getByRole("button", { name: "Read period" }).click();
    await expect(page.getByText("2 of 3 commitments. 1 of 3 reveals.", { exact: true })).toBeVisible();
  }
  if (state === "receipt") {
    const card = page.getByRole("article").filter({ has: page.getByRole("heading", { name: "Retrieve and decrypt evidence" }) });
    await card.getByLabel("Evidence ID", { exact: true }).fill(receiptFixture.id);
    await card.getByLabel("Grant ID (optional)").fill("synthetic-grant");
    await card.getByLabel("Evidence passphrase", { exact: true }).fill(receiptFixture.passphrase);
    await card.getByRole("button", { name: "Retrieve and decrypt" }).click();
    await expect(card.getByRole("heading", { name: "Read invoice fields" })).toBeVisible();
    await card.getByLabel("Open the claimant’s private OCR receipt").setInputFiles({
      name: "synthetic-ocr-receipt.json", mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify({
        evidenceId: receiptFixture.id, sourceHash: createHash("sha256").update(receiptFixture.bytes).digest("hex"),
        page: 1, suggestions: receiptFixture.fields,
        confirmed: { ...receiptFixture.fields, totalBdt: "125.75" }, fieldConfidence: { totalBdt: 71 },
      })),
    });
    const table = card.getByRole("region", { name: "Receipt comparison" });
    await expect(table.getByRole("table")).toContainText("Edited by claimant", { timeout: 30_000 });
    await expect(table.getByRole("table")).toContainText("Low confidence");
  }

  for (const id of anchors[surface.name] ?? []) await expect(main.locator("#" + id)).toHaveCount(1);
  if (surface.name.endsWith("-overview")) await expect(main.locator("#dashboard-title")).toHaveCount(1);
  if (state === "profile") {
    await expect(main.locator("#birth-help")).toHaveCount(1);
    await expect(main.locator("#nid-help")).toHaveCount(1);
  }
  if (state === "card") {
    const card = main.locator("#insurance-card");
    await expect(card.getByRole("heading", { name: "Insurance card" })).toHaveId("insurance-card-heading");
    await expect(card.getByRole("button", { name: "Print insurance card" })).toBeEnabled();
  }
  if (surface.name === "bank-accounts" && state === "funded") {
    await expect(main.locator("#bank-accounts-heading")).toHaveCount(1);
  }

  for (const width of widths) {
    await page.setViewportSize({ width, height: 900 });
    await page.evaluate(() => scrollTo(0, 0));
    const overflow = await page.evaluate(() => Math.max(0, (document.scrollingElement?.scrollWidth ?? innerWidth) - innerWidth));
    expect.soft(overflow, "Horizontal overflow at " + width + "px").toBe(0);
    if (phase === "after") {
      const smallTargets = await page.locator(".nav .brand, .navLinks > a, .themeToggle, .sidebarNav a, .sidebarSections > summary").evaluateAll(nodes => nodes.flatMap(node => {
        const { width, height } = node.getBoundingClientRect();
        return width && height && (width < 24 || height < 24) ? [node.textContent?.trim()] : [];
      }));
      expect.soft(smallTargets, "Navigation targets below 24 × 24 at " + width + "px").toEqual([]);
    }
    const report = await new AxeBuilder({ page }).withTags(tags).analyze();
    const findings = report.violations.map(({ id, nodes }) => ({ id, targets: nodes.map((node) => node.target) }));
    expect.soft(findings, "Axe findings at " + width + "px").toEqual([]);
    await page.screenshot({ path: resolve(screens, [surface.name, state, theme, width].join("__") + ".png"), fullPage: true, animations: "disabled" });
  }

  for (const route of pendingRoutes) {
    await route.fulfill({ json: surface.name.endsWith("-overview") ? { dashboard: null } : syntheticAccess });
  }
  expect(problems).toEqual([]);
}

function register(surface: Surface, state: State) {
  for (const theme of themes) {
    test([surface.name, state, theme].join(" "), async ({ page, baseURL }) => {
      test.setTimeout(90_000);
      if (!baseURL) throw new Error("The loopback UI review server is required.");
      await review(page, baseURL, surface, state, theme);
    });
  }
}

for (const surface of entry) {
  register(surface, "default");
  if (surface.name === "signin" || surface.name === "signup") {
    for (const state of ["loading", "error", "code"] as const) register(surface, state);
  }
  if (surface.name === "signup") {
    for (const state of ["profile", "success"] as const) register(surface, state);
  }
}
for (const { workspace, role, accountId } of roles) {
  for (const section of workspaceSections[role]) {
    const overview = section.id === "overview";
    const name = workspace + "-" + section.id;
    const url = "/workspace/" + workspace + (overview ? "" : "/" + section.id);
    if (section.onboardingOnly && name === "policyholder-profile") {
      register({ name, url, registered: true }, "default");
      register({ name, url, registered: true }, "success");
      continue;
    }
    if (section.onboardingOnly) continue;
    const states: State[] = overview ? ["default", "empty", "error", "loading"] : ["default"];
    if (name === "policyholder-overview") register({ name, url, registered: true }, "card");
    if (name === "policyholder-documents") states.push("disabled", "pending", "success");
    if (name === "policyholder-payments") states.push("prepared");
    if (name === "insurer-claims" || name === "policyholder-claims" || name === "auditor-reviews") states.push("case");
    if (name === "bank-accounts" || name === "bank-collections") states.push("funded");
    if (name === "bank-payouts") states.push("settled", "error");
    if (name === "auditor-reviews" || name === "hospital-registry") states.push("sampling");
    if (name === "auditor-evidence") states.push("receipt");
    for (const state of states) register({ name, url, accountId }, state);
  }
}
