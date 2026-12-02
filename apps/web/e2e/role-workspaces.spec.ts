import { expect, test, type Page } from "@playwright/test";
import { loadEnvConfig } from "@next/env";
import { openOperation } from "./workspace-pages";

function eventWorkerSecret() {
  if (!process.env.PLAYWRIGHT_BASE_URL) return "browser-event-worker-secret-with-32-characters";
  const secret = loadEnvConfig(process.cwd()).combinedEnv.EVENT_WORKER_SECRET;
  if (!secret) throw new Error("EVENT_WORKER_SECRET is required for live-server worker authentication tests");
  return secret;
}

const actors = [
  { account: "insurer-admin", workspace: "insurer", heading: "Portfolio oversight", action: "startClaimProcessing" },
  { account: "policyholder-1", workspace: "policyholder", heading: "Coverage and claims overview", action: "acquirePolicy" },
  { account: "hospital-officer", workspace: "hospital", heading: "Independent Hospital billing register", action: "createHospitalInvoice" },
  { account: "hospital-officer-2", workspace: "hospital", heading: "Independent Hospital billing register", action: "createHospitalInvoice" },
  { account: "hospital-officer-3", workspace: "hospital", heading: "Independent Hospital billing register", action: "createHospitalInvoice" },
  { account: "hospital-officer-4", workspace: "hospital", heading: "Independent Hospital billing register", action: "createHospitalInvoice" },
  { account: "hospital-officer-5", workspace: "hospital", heading: "Independent Hospital billing register", action: "createHospitalInvoice" },
  { account: "auditor", workspace: "auditor", heading: "Independent claim audit", action: "recordAuditorDecision" },
  { account: "auditor-2", workspace: "auditor", heading: "Independent claim audit", action: "recordAuditorDecision" },
  { account: "auditor-3", workspace: "auditor", heading: "Independent claim audit", action: "recordAuditorDecision" },
  { account: "auditor-4", workspace: "auditor", heading: "Independent claim audit", action: "recordAuditorDecision" },
  { account: "bank-officer", workspace: "bank", heading: "Banking operations desk", action: "openBankAccount" },
] as const;

async function signIn(page: Page, account: string) {
  await page.goto("/workspace");
  const customerSignIn = page.getByRole("link", { name: "Customer sign-in" });
  const labels: Record<string, string> = {
    "insurer-admin": "Insurer Administrator",
    "policyholder-1": "Policyholder One",
    "hospital-officer": "Dhaka Central Medical Hospital",
    "hospital-officer-2": "Chattogram Metropolitan Hospital",
    "hospital-officer-3": "Rajshahi Community Hospital",
    "hospital-officer-4": "Khulna Riverside Hospital",
    "hospital-officer-5": "Sylhet Valley Hospital",
    auditor: "Independent Auditor One",
    "auditor-2": "Independent Auditor Two",
    "auditor-3": "Independent Auditor Three",
    "auditor-4": "Independent Auditor Four",
    "bank-officer": "Bangladesh Commercial Bank",
  };
  const label = labels[account];
  const accountButton = page.getByRole("button", { name: new RegExp(label) });
  const onboarded = account === "policyholder-1" && !(await accountButton.isVisible()) && await customerSignIn.isVisible();
  if (onboarded) {
    await customerSignIn.click();
    const email = page.getByRole("textbox", { name: "Email address" });
    await email.fill(process.env.DEV_LITE_A11Y_EMAIL ?? "kazi.ahmed@example.com");
    await email.press("Enter");
    const displayed = page.getByLabel("One-time verification code", { exact: true });
    await expect(displayed).toBeVisible();
    const code = page.getByRole("textbox", { name: "Verification code" });
    await code.fill((await displayed.textContent() ?? "").trim());
    await code.press("Enter");
    await expect(page).toHaveURL(/\/workspace\/policyholder$/);
  } else {
    await accountButton.click();
  }
  await page.waitForLoadState("networkidle");
  return onboarded;
}

test("public landing page describes the permissioned network", async ({ page }) => {
  const response = await page.goto("/");
  await expect(page.getByRole("heading", { name: "Insurance coordination with proof built in." })).toBeVisible();
  await expect(page.getByText("Hyperledger Fabric · Permissioned by design")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Published coverage packages" })).toBeVisible();
  expect(response?.headers()["x-frame-options"]).toBe("DENY");
  expect(response?.headers()["x-content-type-options"]).toBe("nosniff");
  const favicon = await page.request.get("/favicon.ico");
  expect(favicon.ok()).toBe(true);
  expect(favicon.headers()["content-type"]).toContain("image/");
});

test("liveness, dependency readiness, public catalog, and not-found behavior are explicit", async ({ page, request }) => {
  const live = await request.get("/api/health/live");
  expect(live.status()).toBe(200);
  expect(await live.json()).toMatchObject({ status: "alive", service: "block-insure-web" });

  await expect.poll(async () => (await request.get("/api/health/ready")).status(), {
    timeout: 15_000,
    intervals: [250, 500, 1_000],
    message: "all Fabric and Oracle dependencies should recover to readiness",
  }).toBe(200);
  const ready = await request.get("/api/health/ready");
  const readiness = await ready.json();
  expect(ready.status(), JSON.stringify(readiness)).toBe(200);
  expect(readiness).toMatchObject({
    status: "ready",
    dependencies: { chaincode: "connected", schemaVersion: 15, oracle1: "connected", oracle2: "connected", oracle3: "connected" },
  });

  const catalog = await request.get("/api/public/policies");
  expect(catalog.status()).toBe(200);
  expect((await catalog.json()).packages.length).toBeGreaterThan(0);

  const missing = await page.goto("/this-route-does-not-exist");
  expect(missing?.status()).toBe(404);
  await expect(page.getByRole("heading", { name: "This Block-Insure page does not exist." })).toBeVisible();
});

for (const actor of actors) {
  test(`${actor.account} reaches only its canonical workspace`, async ({ page }) => {
    const onboarded = await signIn(page, actor.account);
    const heading = onboarded ? "Insurance card" : actor.heading;
    await expect(page).toHaveURL(new RegExp(`/workspace/${actor.workspace}$`));
    await expect(page.getByRole("heading", { name: heading })).toBeVisible();
    await expect(page.getByRole("navigation", { name: new RegExp("navigation$") })).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Workspace pages" })).toBeVisible();
    const form = await openOperation(page, onboarded ? "acquireMedicalPolicy" : actor.action);
    await expect(form.locator('[name]').first()).toBeVisible();
    await page.goto(`/workspace/${actor.workspace}`);

    const anotherWorkspace = actor.workspace === "insurer" ? "bank" : "insurer";
    await page.goto(`/workspace/${anotherWorkspace}`);
    await expect(page).toHaveURL(new RegExp(`/workspace/${actor.workspace}$`));
    await expect(page.getByRole("heading", { name: heading })).toBeVisible();
  });
}

test("anonymous users cannot read ledger dashboards", async ({ request }) => {
  const response = await request.get("/api/dashboard");
  expect(response.status()).toBe(401);
});

test("event worker requires its exact bearer credential", async ({ request }) => {
  const rejected = await request.post("/api/internal/events/sync", {
    headers: { authorization: "Bearer incorrect-event-worker-secret-with-32-characters" },
  });
  expect(rejected.status()).toBe(401);

  const accepted = await request.post("/api/internal/events/sync", {
    headers: { authorization: `Bearer ${eventWorkerSecret()}` },
  });
  expect(accepted.ok(), await accepted.text()).toBe(true);
  expect(await accepted.json()).toMatchObject({ limitReached: expect.any(Boolean), processed: expect.any(Number) });
});

test("research metrics are role-restricted and reproducibly identified", async ({ page }) => {
  await signIn(page, "policyholder-1");
  await page.goto("/research");
  await expect(page).toHaveURL(/\/workspace\/policyholder$/);
  await page.getByRole("button", { name: "Sign out" }).click();
  await signIn(page, "insurer-admin");
  await page.goto("/research");
  await expect(page.getByRole("heading", { name: "Operations & Assurance Analytics" })).toBeVisible();
  await expect(page.getByText(/Hash [a-f0-9]{64}/)).toBeVisible();
});

test("guided financial forms reject fractional poisha before submission", async ({ page }) => {
  await signIn(page, "insurer-admin");
  await openOperation(page, "createPolicyPackage");
  await page.getByLabel("Package name").fill("Validation-only package");
  await page.getByLabel("Public description").fill("No ledger transaction should be submitted");
  await page.getByLabel("Premium (BDT)").fill("10.005");
  await page.getByLabel("Coverage limit (BDT)").fill("1000");
  await page.getByLabel("Terms reference").fill("validation-only-terms");
  await page.getByRole("button", { name: "Submit verified transaction" }).click();
  await expect(page.locator(".formError")).toContainText("at most two decimal places");
});

test("policyholder encrypts evidence locally before upload", async ({ page }) => {
  await signIn(page, "policyholder-1");
  await page.goto("/workspace/policyholder/documents");
  const evidenceCard = page.getByRole("article").filter({ hasText: "Encrypt, store, and anchor evidence" });
  await evidenceCard.getByLabel("Claim ID").fill("claim-browser-encryption");
  await evidenceCard.getByLabel("Evidence ID").fill("evidence-browser-encryption");
  await evidenceCard.getByLabel("Original file").setInputFiles({
    name: "medical-note.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("private browser evidence"),
  });
  await evidenceCard.getByLabel("Evidence passphrase").fill("correct horse battery staple");
  await evidenceCard.getByLabel("Confirm passphrase").fill("correct horse battery staple");
  await evidenceCard.getByRole("button", { name: "Encrypt in browser" }).click();

  await expect(evidenceCard.getByText("Ciphertext ready")).toBeVisible();
  await expect(evidenceCard.getByText(/medical-note\.txt\.enc/)).toBeVisible();
  await expect(evidenceCard.getByLabel("Original content SHA-256")).toHaveValue(/^[a-f0-9]{64}$/);
  await expect(evidenceCard.getByLabel("Evidence passphrase")).toHaveValue("");
  await expect(evidenceCard.getByRole("button", { name: "Store ciphertext and record reference" })).toBeEnabled();
});

test("cross-site mutation attempts are rejected before authentication", async ({ request }) => {
  const response = await request.post("/api/auth/demo-login", {
    headers: { origin: "https://attacker.example", "sec-fetch-site": "cross-site" },
    data: { accountId: "insurer-admin" },
  });
  expect(response.status()).toBe(403);
});
