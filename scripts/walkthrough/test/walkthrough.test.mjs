import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { waitingPeriodRefusal } from "../segments/seg12-supplementary.mjs";
import { verifyPresentationRoutes, assertStatusMatchesMemoryProfile } from "../segments/seg01-health.mjs";
import { waitForPostStage0Healthy } from "../segments/seg02-onboarding.mjs";
import { isValidationOnboarding } from "../segments/seg02-onboarding.mjs";
import { EvidenceCollector } from "../lib/evidence.mjs";
import { MemoryTelemetry } from "../lib/memory-telemetry.mjs";
import {
  HISTORICAL_EXAMPLES,
  demonstrateHistoricalExample,
  verifyHistoricalReadback,
} from "../lib/historical-showcase.mjs";
import {
  isTransientMemoryFloorRejection,
  startClaimProcessingUI,
  waitForWriteMemory,
} from "../lib/ui-actions.mjs";
import { smoothScrollIntoView } from "../lib/pacing.mjs";

import {
  BASE_URL,
  MAX_STANDALONE_WAIT_MS,
  REPO_ROOT,
  SEGMENT_ORDER,
  STAFF_ACCOUNTS,
  VALIDATION_SEGMENT_ORDER,
  checkDhakaWindow,
  parseCliArgs,
} from "../lib/config.mjs";
import {
  ChoreographyController,
  chooseOverlayCorner,
  formatElapsedMMSS,
  formatOracleWaitDetail,
  frameElement,
  presentClick,
  presentFrameResult,
  presentType,
  sanitizeOverlayText,
} from "../lib/choreography.mjs";
import { PACE_PROFILES, computeCursorTravelMs, resolveSpeed, waitUntilDeadline } from "../lib/pacing.mjs";
import { sanitizeTerminalText } from "../lib/terminal-presenter.mjs";
import { CheckpointStore, redactSensitive } from "../lib/checkpoint.mjs";
import {
  CryptoVault,
  auditShareStorageKey,
  hydrateAuditSeedShare,
  hydrateSealedBallot,
  installCommitVoteVaultGuard,
  prepareAuditSeedShare,
  sealedBallotStorageKey,
} from "../lib/crypto-vault.mjs";
import {
  PRESENTATION_CUSTOMERS,
  assertFixtureIsolation,
  buildWalkthroughPlan,
  readExistingCustomerStore,
  resolveOrCreateWalkthroughPlan,
  resolveScenarioFixture,
} from "../lib/fixtures.mjs";
import {
  computeMedicalEpisodeId,
  computePatientReferenceHash,
  extractPayableFromStatementText,
  isOracleFinalized,
  parseBdtToPoisha,
  reconcileClaimStep,
  reconcileCustomerOnboarding,
  reconcileFinancialAction,
  sha256Hex,
  verifyPayableStatementAmount,
} from "../lib/ledger-reconcile.mjs";
import {
  TerminalRunner,
  createTamperedDossier,
  parseLiveE4Output,
  parseR2StatusOutput,
} from "../lib/terminal.mjs";
import {
  authorizeAndConfirmSettlementUI,
  ensureOracleRound1CompleteUI,
  onboardSingleCustomerUI,
  pollCaseUntilUI,
  prepareAndSubmitClaimUI,
  runCommonStageAUI,
  uploadEncryptedEvidenceUI,
} from "../lib/ui-actions.mjs";
import {
  assertDhakaWindowAllowed,
  formatResumeCommand,
  isValidationScope,
  resolveScopeSegmentOrder,
  revisitDeferredRelease,
  selectSegmentsToRun,
} from "../cli.mjs";

test("A deferred reservation is revisited once before final health, never on a single-scenario run", () => {
  const queue = SEGMENT_ORDER.slice(-4).map(id => ({id}));
  const deferred = {status:"deferred_wait_cap"};
  revisitDeferredRelease(queue, 0, deferred);
  assert.deepEqual(queue.map(s=>s.id), [...SEGMENT_ORDER.slice(-4,-1), ...SEGMENT_ORDER.slice(-4,-3), SEGMENT_ORDER.at(-1)]);
  revisitDeferredRelease(queue, 3, deferred);
  assert.equal(queue.length, 5);
  const onlyRelease = [queue[0]];
  revisitDeferredRelease(onlyRelease, 0, deferred);
  assert.equal(onlyRelease.length, 1);
});
import { extractReceiptFields } from "../../../apps/web/lib/evidence/ocr-fields.ts";

// ---------------------------------------------------------------------------
// Minimal in-memory Playwright Page / Locator / BrowserManager harness
// exercising real ui-actions.mjs + crypto-vault.mjs control paths offline.
// ---------------------------------------------------------------------------
function makeFakeLocator(handler) {
  const loc = {
    scrollIntoViewIfNeeded: async () => {},
    waitFor: async () => {
      if (handler.visible === false) throw new Error("not visible");
    },
    isVisible: async () => handler.visible !== false,
    isEnabled: async () => handler.enabled !== false,
    count: async () => handler.count ?? (handler.visible === false ? 0 : 1),
    click: async () => (handler.onClick ? handler.onClick() : undefined),
    fill: async (val) => (handler.onFill ? handler.onFill(val) : undefined),
    pressSequentially: async (val) => (handler.onFill ? handler.onFill(val) : undefined),
    selectOption: async (val) => (handler.onSelect ? handler.onSelect(val) : undefined),
    setInputFiles: async (val) => (handler.onSetInputFiles ? handler.onSetInputFiles(val) : undefined),
    inputValue: async () => (handler.getValue ? handler.getValue() : ""),
    innerText: async () => (handler.getText ? handler.getText() : ""),
    textContent: async () => (handler.getText ? handler.getText() : ""),
    getAttribute: async (attr) => (handler.attrs ? handler.attrs[attr] ?? null : null),
    first: () => loc,
    nth: () => loc,
    check: async () => (handler.onCheck ? handler.onCheck() : undefined),
    filter: (opts) => makeFakeLocator(handler.onFilter ? handler.onFilter(opts) : handler),
    getByRole: (role, opts) => makeFakeLocator(handler.onRole ? handler.onRole(role, opts) : { visible: false }),
    getByLabel: (text, opts) => makeFakeLocator(handler.onLabel ? handler.onLabel(text, opts) : { visible: false }),
    getByText: (text, opts) => makeFakeLocator(handler.onText ? handler.onText(text, opts) : { visible: false }),
    locator: (sel) => makeFakeLocator(handler.onLocator ? handler.onLocator(sel) : { visible: false }),
  };
  return loc;
}

function createFakePage({ roleKey, localStorageMap = new Map(), routes = {}, onNavigate, uiHandlers = {} }) {
  let currentUrl = `http://127.0.0.1:3219/workspace/${roleKey.startsWith("customer") ? "policyholder" : roleKey === "hospital2" ? "hospital" : roleKey.startsWith("auditor") ? "auditor" : roleKey}`;
  const responseWaiters = [];
  const routeHooks = [];

  function emitResponse(urlStr, method, status, bodyObj) {
    const resp = {
      url: () => urlStr,
      request: () => ({ method: () => method }),
      status: () => status,
      ok: () => status >= 200 && status < 300,
      json: async () => structuredClone(bodyObj),
      text: async () => JSON.stringify(bodyObj),
    };
    for (let i = responseWaiters.length - 1; i >= 0; i--) {
      if (responseWaiters[i].pred(resp)) {
        const w = responseWaiters.splice(i, 1)[0];
        w.resolve(resp);
      }
    }
    return resp;
  }

  const page = {
    _url: () => currentUrl,
    _emitResponse: emitResponse,
    _localStorage: localStorageMap,
    url: () => currentUrl,
    isClosed: () => false,
    goto: async (target) => {
      currentUrl = target.startsWith("http") ? target : `http://127.0.0.1:3219${target}`;
      if (onNavigate) await onNavigate(currentUrl);
    },
    waitForURL: async () => {},
    bringToFront: async () => {},
    route: async (pattern, fn) => {
      routeHooks.push({ pattern, fn });
    },
    unroute: async (pattern, fn) => {
      for (let i = routeHooks.length - 1; i >= 0; i--) {
        if (routeHooks[i].pattern === pattern && (!fn || routeHooks[i].fn === fn)) {
          routeHooks.splice(i, 1);
        }
      }
    },
    dispatchRoute: async (url, method, postBody) => {
      let decision = null;
      const route = {
        request: () => ({ method: () => method, url: () => url, postDataJSON: () => postBody }),
        continue: async () => { decision = "continued"; },
        abort: async (reason) => { decision = `aborted:${reason}`; },
      };
      for (const hook of routeHooks) {
        if (url.includes(hook.pattern.replace("**", ""))) {
          await hook.fn(route);
        }
      }
      return decision;
    },
    waitForResponse: (pred) =>
      new Promise((resolve) => {
        responseWaiters.push({ pred, resolve });
      }),
    evaluate: async (fn, arg) => {
      const storage = {
        get length() { return localStorageMap.size; },
        key: (idx) => Array.from(localStorageMap.keys())[idx] ?? null,
        getItem: (k) => (localStorageMap.has(k) ? localStorageMap.get(k) : null),
        setItem: (k, v) => { localStorageMap.set(k, String(v)); },
        removeItem: (k) => { localStorageMap.delete(k); },
      };
      const prevWindow = globalThis.window;
      globalThis.window = { localStorage: storage };
      try {
        return await fn(arg);
      } finally {
        if (prevWindow === undefined) delete globalThis.window;
        else globalThis.window = prevWindow;
      }
    },
    request: {
      get: async (urlPath) => {
        const handler = routes[`GET ${urlPath.split("?")[0]}`] ?? routes[`GET ${urlPath}`];
        if (!handler) throw new Error(`Unmocked GET ${urlPath}`);
        const { status = 200, body } = await handler(urlPath);
        return {
          status: () => status,
          ok: () => status >= 200 && status < 300,
          json: async () => structuredClone(body),
          text: async () => JSON.stringify(body),
        };
      },
    },
    locator: (sel) => makeFakeLocator(uiHandlers.locator ? uiHandlers.locator(sel, page) : { visible: true }),
    getByRole: (role, opts) => makeFakeLocator(uiHandlers.role ? uiHandlers.role(role, opts, page) : { visible: true }),
    getByLabel: (text, opts) => makeFakeLocator(uiHandlers.label ? uiHandlers.label(text, opts, page) : { visible: true }),
    getByText: (text, opts) => makeFakeLocator(uiHandlers.text ? uiHandlers.text(text, opts, page) : { visible: true }),
  };
  return page;
}

// ---------------------------------------------------------------------------
// Original core tests + new execution-path & invariant regression tests
// ---------------------------------------------------------------------------

test("CLI parser defaults, aliases, and validation", () => {
  const fixedNow = new Date("2026-12-12T06:00:00Z"); // 12:00 Dhaka

  const def = parseCliArgs([], fixedNow);
  assert.equal(def.profile, "rehearsal");
  assert.equal(def.pace, "fast");
  assert.equal(def.mode, "full");
  assert.equal(def.serviceDate, "2026-12-12");
  assert.equal(def.restartAfterOnboarding, true);
  assert.equal(def.recordVideo, false);
  assert.equal(BASE_URL, "http://127.0.0.1:3219");

  const pres = parseCliArgs(["--profile=presentation"], fixedNow);
  assert.equal(pres.profile, "presentation");
  assert.equal(pres.pace, "presentation");

  const res = parseCliArgs(["--profile", "presentation", "--resume", "--run-id", "pres-01"], fixedNow);
  assert.equal(res.mode, "resume");
  assert.equal(res.runId, "pres-01");

  assert.throws(() => parseCliArgs(["--profile", "invalid"], fixedNow), /Invalid --profile/);
  assert.throws(() => parseCliArgs(["--mode", "scenario", "--scenario", "seg99-missing"], fixedNow), /requires --scenario/);
  assert.throws(() => parseCliArgs(["--resume"], fixedNow), /requires --run-id/);
  assert.throws(() => parseCliArgs(["--date", "2026-99-99"], fixedNow), /Invalid --date/);
});

test("Dhaka time-of-day guard enforces 06:00-23:55 Asia/Dhaka", () => {
  const early = checkDhakaWindow(new Date("2026-12-11T23:59:00Z"));
  assert.equal(early.inWindow, false);
  assert.equal(early.dhakaTimeHHMM, "05:59");

  const start = checkDhakaWindow(new Date("2026-12-12T00:00:00Z"));
  assert.equal(start.inWindow, true);
  assert.equal(start.dhakaTimeHHMM, "06:00");

  const end = checkDhakaWindow(new Date("2026-12-12T17:55:00Z"));
  assert.equal(end.inWindow, true);
  assert.equal(end.dhakaTimeHHMM, "23:55");

  const late = checkDhakaWindow(new Date("2026-12-12T17:56:00Z"));
  assert.equal(late.inWindow, false);
  assert.equal(late.dhakaTimeHHMM, "23:56");
});

test("Segment order covers all 14 segments matching HANDS-ON-GUIDE", () => {
  assert.equal(SEGMENT_ORDER.length, 14);
  assert.equal(SEGMENT_ORDER[0], "seg01-health");
  assert.equal(SEGMENT_ORDER[13], "seg14-final-health");
});

test("Fix 1: Resumed rehearsal run persists and reuses exact fixture manifest without self-collision", () => {
  const tmpRoot = mkdtempSync(path.join(os.tmpdir(), "bi-walkthrough-manifest-"));
  try {
    const runDir = path.join(tmpRoot, "rh-run-1");
    const storePath = path.join(tmpRoot, "customers.json");
    writeFileSync(storePath, JSON.stringify({ customers: [] }), "utf8");

    const freshPlan = resolveOrCreateWalkthroughPlan({
      runDir,
      profile: "rehearsal",
      serviceDate: "2026-12-12",
      runId: "rh-run-1",
      shouldLoadExisting: false,
      customerStorePath: storePath,
    });
    assert.equal(existsSync(path.join(runDir, "fixture-manifest.json")), true);

    // Simulate that Seg 2 enrolled this run's rehearsal customers into customers.json before interrupting!
    writeFileSync(
      storePath,
      JSON.stringify({
        customers: Object.values(freshPlan.customers).map((c) => ({
          email: c.email,
          nidLast3: c.nid.slice(-3),
        })),
      }),
      "utf8",
    );

    // Resuming the same run MUST reuse identical NIDs, phones, lastDigits, invoices, PDFs without throwing
    const resumedPlan = resolveOrCreateWalkthroughPlan({
      runDir,
      profile: "rehearsal",
      serviceDate: "2026-12-12",
      runId: "rh-run-1",
      shouldLoadExisting: true,
      customerStorePath: storePath,
    });
    assert.deepEqual(resumedPlan.customers, freshPlan.customers);
    assert.deepEqual(resumedPlan.supplementary, freshPlan.supplementary);
    assert.deepEqual(resumedPlan.scenarios, freshPlan.scenarios);

    // Starting a brand-new run with the same forced tag must fail collision check
    const runDir2 = path.join(tmpRoot, "rh-run-2");
    assert.throws(
      () =>
        resolveOrCreateWalkthroughPlan({
          runDir: runDir2,
          profile: "rehearsal",
          serviceDate: "2026-12-12",
          runId: "rh-run-2",
          rehearsalTag: freshPlan.tag,
          shouldLoadExisting: false,
          customerStorePath: storePath,
        }),
      /Rehearsal email collision detected/,
    );
  } finally {
    rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("Presentation and Rehearsal fixtures are strictly isolated and collision-free", () => {
  const pres = buildWalkthroughPlan({
    profile: "presentation",
    serviceDate: "2026-12-12",
    runId: "test-pres",
  });
  const rh = buildWalkthroughPlan({
    profile: "rehearsal",
    serviceDate: "2026-12-12",
    runId: "test-rh",
    rehearsalTag: "R7K2M",
  });

  assertFixtureIsolation(rh, pres);

  assert.equal(PRESENTATION_CUSTOMERS.length, 5);
  const store = readExistingCustomerStore();
  for (const c of PRESENTATION_CUSTOMERS) {
    assert.equal(store.emails.has(c.email.toLowerCase()), false, `Email collision for ${c.email}`);
    assert.equal(store.nidLast3.has(c.nid.slice(-3)), false, `nidLast3 collision for ${c.nid}`);
  }

  assert.equal(Object.keys(pres.scenarios).length, 13);
  for (const [key, sc] of Object.entries(pres.scenarios)) {
    assert.equal(existsSync(sc.pdfPath), true, `Missing presentation PDF for ${key}: ${sc.pdfPath}`);
  }

  const drifted = { s1Go: false, s5Go: false, rows: [
    { id: "BACKUP_clean", ood: false, round1: "REQUEST_EVIDENCE" },
    { id: "BACKUP_high_risk", ood: false, round1: "PANEL_REVIEW", riskPercent: 22.22 },
  ] };
  const unavailable = parseLiveE4Output("Go/No-Go Check: S1=CHECK BACKUP_clean | S5=CHECK BACKUP_high_risk");
  assert.equal(unavailable.s1Go, false);
  assert.equal(unavailable.s5Go, false);
  assert.throws(() => resolveScenarioFixture(pres, "S1", unavailable), /no verified fixture/);
  assert.equal(resolveScenarioFixture({...pres, profile:"rehearsal"}, "S1", unavailable).usedFallback, false);
  const s1Fallback = resolveScenarioFixture(pres, "S1", drifted);
  assert.equal(s1Fallback.usedFallback, true);
  assert.equal(s1Fallback.active.scenarioKey, "BACKUP_clean");
  assert.equal(s1Fallback.active.receiptBillBdt, "35500.00");

  const s5Fallback = resolveScenarioFixture(pres, "S5", drifted);
  assert.equal(s5Fallback.usedFallback, true);
  assert.equal(s5Fallback.active.scenarioKey, "BACKUP_high_risk");
  assert.equal(s5Fallback.active.receiptBillBdt, "31500.00");
});

test("Rehearsal PDF generator produces 13 isolated PDFs passing ocr-fields extraction", () => {
  const tmpDir = mkdtempSync(path.join(os.tmpdir(), "bi-walkthrough-pdfs-"));
  try {
    const tag = "R9X4Q";
    const serviceDate = "2026-12-12";
    const scriptPath = path.join(REPO_ROOT, "scripts/walkthrough/generate-rehearsal-pdfs.py");
    const gen = spawnSync(
      "python",
      ["-B", scriptPath, "--date", serviceDate, "--tag", tag, "--output-dir", tmpDir],
      { cwd: REPO_ROOT, encoding: "utf8" },
    );
    assert.equal(gen.status, 0, gen.stderr);

    const rhPlan = buildWalkthroughPlan({
      profile: "rehearsal",
      serviceDate,
      runId: "tmp-run",
      rehearsalTag: tag,
      runDir: path.dirname(tmpDir),
    });

    const pyCheck = spawnSync(
      "python",
      [
        "-B",
        "-c",
        "import json, sys, pymupdf, pathlib; p=pathlib.Path(sys.argv[1]); print(json.dumps({f.name: pymupdf.open(f)[0].get_text() for f in sorted(p.glob('*.pdf'))}))",
        tmpDir,
      ],
      { cwd: REPO_ROOT, encoding: "utf8" },
    );
    assert.equal(pyCheck.status, 0, pyCheck.stderr);
    const textsByName = JSON.parse(pyCheck.stdout);
    assert.equal(Object.keys(textsByName).length, 13);

    for (const [key, sc] of Object.entries(rhPlan.scenarios)) {
      const pdfName = path.basename(sc.pdfPath);
      const rawText = textsByName[pdfName];
      assert.ok(rawText, `Missing generated PDF ${pdfName} for ${key}`);
      const fields = extractReceiptFields(rawText);
      assert.equal(fields.invoiceNumber, sc.invoiceNumber, `${key} invoice mismatch`);
      assert.equal(fields.serviceDate, serviceDate, `${key} serviceDate mismatch`);
      assert.equal(fields.totalBdt, sc.receiptBillBdt, `${key} totalBdt mismatch`);
      assert.match(fields.hospital ?? "", /Chattogram Metropolitan Hospital/);
    }
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("A generic refusal needs a matching waiting-period log reference", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "bi-refusal-"));
  const one = "11111111-1111-1111-1111-111111111111";
  const two = "22222222-2222-2222-2222-222222222222";
  try {
    writeFileSync(path.join(dir,"test-web.err.log"),
      `Ledger rejected request {\n reference: '${one}', error: 'permission denied'\n}\n` +
      `Ledger rejected request {\n reference: '${two}', error: 'service falls outside paid eligible coverage or the waiting period'\n}\n`);
    assert.equal(waitingPeriodRefusal(`Ledger rejected the request (ref ${one})`,dir),false);
    assert.equal(waitingPeriodRefusal(`Ledger rejected the request (ref ${two})`,dir),true);
    assert.equal(waitingPeriodRefusal("Ledger rejected the request",dir),false);
  } finally { rmSync(dir, {recursive:true,force:true}); }
});

test("Memory checks wait before writes, stop below the floor and respect cancellation", async () => {
  let waits = 0;
  const wait = async () => { waits++; };
  await waitForWriteMemory(undefined, () => (waits < 2 ? 680 : 800)*1048576, wait);
  assert.equal(waits, 2);
  await assert.rejects(waitForWriteMemory(undefined, () => 690*1048576, wait), /Paused before submitting/);
  assert.equal(waits, 22);
  await assert.rejects(waitForWriteMemory(AbortSignal.abort(new Error("stop")), () => 0, wait), /stop/);
});

test("Only detached form scrolls retry, without replaying actions", async () => {
  let attempts = 0;
  await smoothScrollIntoView({scrollIntoViewIfNeeded: async () => {
    if (!attempts++) throw new Error("Element is not attached to the DOM");
  }}, "fast");
  assert.equal(attempts,2);
  await assert.rejects(smoothScrollIntoView({scrollIntoViewIfNeeded: async () => {
    throw new Error("selector mismatch");
  }}, "fast"), /selector mismatch/);
});

test("Atomic checkpoint persists, redacts sensitive secrets, recovers backup, and filters resume", () => {
  const tmpRun = mkdtempSync(path.join(os.tmpdir(), "bi-walkthrough-ckpt-"));
  try {
    const init = CheckpointStore.createInitial({
      profile: "rehearsal",
      pace: "fast",
      mode: "full",
      serviceDate: "2026-12-12",
      runId: "ckpt-test",
      rehearsalTag: "R111",
      restartAfterOnboarding: true,
    });
    const store = new CheckpointStore(tmpRun, init);
    store.recordScenario("S1", {
      claimId: "medical-123",
      otp: "654321",
      passphrase: "super-secret-passphrase",
      salt: "abcdef0123456789",
      displayCode: "111222",
    });
    store.markSegmentFailed("seg01-health", new Error("interrupted"));
    store.markSegmentComplete("seg01-health", { summary: "ok" });
    assert.equal(store.state.segments["seg01-health"].error, undefined);
    assert.equal(store.state.errors.at(-1).message, "interrupted");
    store.markSegmentComplete("seg02-onboarding", { summary: "ok" });

    const serialized = readFileSync(path.join(tmpRun, "state.json"), "utf8");
    assert.equal(serialized.includes("654321"), false);
    assert.equal(serialized.includes("super-secret-passphrase"), false);
    assert.equal(serialized.includes("abcdef0123456789"), false);
    assert.equal(serialized.includes("111222"), false);

    const clean = redactSensitive({ nested: { password: "x", demoCode: "999999", safe: "claim-1" } });
    assert.equal(clean.nested.password, "[REDACTED]");
    assert.equal(clean.nested.demoCode, "[REDACTED]");
    assert.equal(clean.nested.safe, "claim-1");

    writeFileSync(path.join(tmpRun, "state.json"), "{broken json", "utf8");
    const recovered = new CheckpointStore(tmpRun, null);
    assert.equal(recovered.state.segments["seg01-health"].status, "completed");

    const remaining = selectSegmentsToRun({ mode: "resume", scenario: "" }, store);
    assert.equal(remaining[0].id, "seg03-s1-auto-payout");
    assert.equal(remaining.some((s) => s.id === "seg01-health"), false);
  } finally {
    rmSync(tmpRun, { recursive: true, force: true });
  }
});

test("Fix 2: Real schema reconciliation mappings avoid duplicate submissions and fail safely", () => {
  // Real Oracle statuses: PENDING, WAITING_PAYMENT, CONSENSUS, FAILED (no FINALIZED)
  assert.equal(isOracleFinalized({ status: "PENDING", finalizedAt: "" }), false);
  assert.equal(isOracleFinalized({ status: "CONSENSUS", finalizedAt: "" }), true);
  assert.equal(isOracleFinalized({ status: "FAILED", finalizedAt: "" }), true);
  assert.equal(isOracleFinalized({ status: "WAITING_PAYMENT", finalizedAt: "2026-12-12T10:00:00Z" }), true);

  // Claim step reconciliation
  assert.equal(
    reconcileClaimStep({ status: "SUBMITTED", version: 1 }, { claimVersion: 1, status: "PENDING" }),
    "WAIT_ORACLE_PENDING",
  );
  assert.equal(
    reconcileClaimStep({ status: "ORACLE_PENDING", version: 1 }, { claimVersion: 1, status: "WAITING_PAYMENT" }),
    "CONFIRM_BANK_PATIENT_PAYMENT",
  );
  assert.equal(reconcileClaimStep({ status: "NO_PAYABLE_AMOUNT", version: 1 }), "NO_PAYABLE_AMOUNT");

  // Pending bank link avoids duplicate requestBankAccountLink
  assert.equal(
    reconcileCustomerOnboarding({
      customerRow: { memberId: "BI-PENDING1", status: "ACTIVE" },
      bankAccounts: [],
      bankLinks: [{ id: "bank-link-1", ownerId: "BI-PENDING1", status: "PENDING" }],
      policies: [],
    }).nextStep,
    "WAIT_BANK_VERIFY",
  );

  // Financial recovery handles pendingPremiumIntent, PENDING/undefined savedAction, and FAILED savedAction
  assert.equal(reconcileFinancialAction({ committedStatus: null, pendingPremiumIntent: true }).action, "RECOVER_SAVED_PAYMENT");
  assert.equal(reconcileFinancialAction({ committedStatus: "APPROVED", hasSavedAction: true, savedActionState: null }).action, "RECOVER_SAVED_ACTION");
  assert.equal(reconcileFinancialAction({ committedStatus: "APPROVED", hasSavedAction: true, savedActionState: "REJECTED" }).action, "CLEAR_FAILED_SAVED_ACTION");
  assert.equal(reconcileFinancialAction({ committedStatus: "PAYMENT_FAILED", expectedFinalStatuses: ["CONFIRMED"] }).action, "ABORT_CONFLICT");
});

test("Fix 2 & 5 (execution path): Interrupted onboarding reconciles pending bank link, recovers saved payment, and fails safely on API error", async () => {
  const tmpRun = mkdtempSync(path.join(os.tmpdir(), "bi-walkthrough-onboard-"));
  try {
    const ckpt = new CheckpointStore(
      tmpRun,
      CheckpointStore.createInitial({
        profile: "rehearsal", pace: "fast", mode: "full",
        serviceDate: "2026-12-12", runId: "onboard-test", rehearsalTag: "RO1", restartAfterOnboarding: false,
      }),
    );
    const customer = {
      key: "kazi", fullName: "Rehearsal Alpha", email: "alpha@rehearsal.local",
      nid: "2223334445", phone: "+8801800000000", dob: "1998-01-01", address: "Dhaka",
      accountLabel: "Alpha Acct", lastDigits: "1199", openingBalanceBdt: "60000.00", packageId: "HLT-DGN-2026",
    };

    const calls = { requestLink: 0, verifyLink: 0, emailOtp: 0, recoverPayment: 0 };
    const custStorage = new Map([
      ["block-insure:premium-intent-v2:[\"insurance-dev-lite-190\",\"p1\",\"customer:BI-TEST0001\"]", JSON.stringify({ policyId: "pol-1" })],
    ]);

    let linkVerified = false;
    let policyActivated = false;

    const custPage = createFakePage({
      roleKey: "customer_kazi",
      localStorageMap: custStorage,
      routes: {
        "GET /api/customer/profile": async () => ({
          status: 200,
          body: { customer: { memberId: "BI-TEST0001", email: customer.email, fullName: customer.fullName, status: "ACTIVE" } },
        }),
        "GET /api/banking/premium-center": async () => ({
          status: 200,
          body: {
            accounts: linkVerified ? [{ id: "acct-1", ownerId: "BI-TEST0001", status: "VERIFIED" }] : [],
            links: linkVerified ? [] : [{ id: "bank-link-1", ownerId: "BI-TEST0001", status: "PENDING" }],
            policies: [{
              id: "pol-1",
              policyholderId: "BI-TEST0001",
              packageId: "HLT-DGN-2026",
              status: policyActivated ? "ACTIVE" : "PENDING_PAYMENT",
              coverStartDate: policyActivated ? "2026-12-12" : "",
              paidThroughDate: policyActivated ? "2027-01-10" : "",
            }],
          },
        }),
      },
      uiHandlers: {
        locator: (sel, p) => {
          if (sel === "#premium-center") {
            return {
              onRole: (_role, opts) => {
                if (opts?.name === "Request account link") {
                  return { onClick: async () => { calls.requestLink++; } };
                }
                return { visible: true };
              },
            };
          }
          if (sel === "#manual-premium") {
            return {
              onRole: (_role, opts) => {
                if (opts?.name === "Email OTP") return { onClick: async () => { calls.emailOtp++; } };
                if (opts?.name === "Recover saved payment") {
                  return {
                    onClick: async () => {
                      calls.recoverPayment++;
                      policyActivated = true;
                      custStorage.clear();
                      p._emitResponse("http://127.0.0.1:3219/api/banking/premium-payment", "POST", 200, { status: "SETTLED" });
                    },
                  };
                }
                return { visible: true };
              },
            };
          }
          return { visible: true };
        },
      },
    });

    const bankPage = createFakePage({
      roleKey: "bank",
      uiHandlers: {
        locator: (sel, p) => {
          if (sel === "#bank-desk") {
            return {
              onLocator: () => ({
                onLabel: () => ({ visible: true }),
                onRole: (_r, o) => {
                  if (o?.name === "Verify and link") {
                    return {
                      onClick: async () => {
                        calls.verifyLink++;
                        linkVerified = true;
                        p._emitResponse("http://127.0.0.1:3219/api/workflows", "POST", 200, { result: { status: "LINKED" } });
                      },
                    };
                  }
                  return { visible: true };
                },
              }),
            };
          }
          return { visible: true };
        },
      },
    });

    const insurerPage = createFakePage({
      roleKey: "insurer",
      routes: {
        "GET /api/insurer/customers": async () => ({
          status: 200,
          body: { customers: [{ memberId: "BI-TEST0001", email: customer.email, fullName: customer.fullName, status: "ACTIVE" }] },
        }),
      },
    });

    const fakeBrowser = {
      getRolePage: async (k) => (k === "insurer" ? insurerPage : k === "bank" ? bankPage : custPage),
      saveStorage: async () => {},
    };

    const res = await onboardSingleCustomerUI(
      { browser: fakeBrowser, checkpoint: ckpt, speed: "fast", plan: { serviceDate: "2026-12-12" } },
      customer,
    );
    assert.equal(res.status, "ACTIVE");
    assert.equal(res.memberId, "BI-TEST0001");
    assert.equal(calls.requestLink, 0, "Must NOT duplicate Request account link when PENDING link exists");
    assert.equal(calls.verifyLink, 1, "Must invoke Bank verify for pending link");
    assert.equal(calls.emailOtp, 0, "Must NOT issue new OTP when pendingPremiumIntent exists");
    assert.equal(calls.recoverPayment, 1, "Must invoke Recover saved payment button");

    // Verify fail-safe rejection when /api/insurer/customers returns 500
    insurerPage.request.get = async () => ({ status: () => 500, ok: () => false, text: async () => "peer down" });
    await assert.rejects(
      () => onboardSingleCustomerUI(
        { browser: fakeBrowser, checkpoint: ckpt, speed: "fast", plan: { serviceDate: "2026-12-12" } },
        customer,
      ),
      /HTTP 500/,
    );
  } finally {
    rmSync(tmpRun, { recursive: true, force: true });
  }
});

test("Fix 2 & 5 (execution path): authorizeAndConfirmSettlementUI recovers saved actions, aborts on settlement HTTP 503, and fails on PAYMENT_FAILED", async () => {
  const tmpRun = mkdtempSync(path.join(os.tmpdir(), "bi-walkthrough-settle-"));
  try {
    const ckpt = new CheckpointStore(
      tmpRun,
      CheckpointStore.createInitial({
        profile: "rehearsal", pace: "fast", mode: "full",
        serviceDate: "2026-12-12", runId: "settle-test", rehearsalTag: "RS1", restartAfterOnboarding: false,
      }),
    );

    const bankStorage = new Map([
      ["fabric-workflow-action-v2:[\"insurance-dev-lite-190\",\"p1\",\"bank-officer\"]", JSON.stringify({
        requestId: "req-12345678901234567890",
        command: { operation: "confirmSettlement" },
        state: "PENDING",
      })],
    ]);

    let recoveredClicked = 0;
    let confirmClicked = 0;
    let settled = false;

    const makeCasePage = (roleKey, isCustomer) =>
      createFakePage({
        roleKey,
        uiHandlers: {
          locator: (sel, p) => {
            if (sel === "#medical-review") {
              return {
                onLabel: () => ({ visible: true }),
                onText: () => ({ visible: true }),
                onRole: (_r, o) => {
                  if (o?.name === "Load medical case") {
                    return {
                      onClick: async () => {
                        p._emitResponse("http://127.0.0.1:3219/api/medical/review?claim=clm-1", "GET", 200, {
                          claim: {
                            id: "clm-1",
                            version: 1,
                            status: settled ? "SETTLED" : "SETTLEMENT_AUTHORIZED",
                            medicalSettlementId: "stl-1",
                          },
                          timeline: { payout: { id: "stl-1", status: settled ? "CONFIRMED" : "AUTHORIZED" } },
                        });
                      },
                    };
                  }
                  return { visible: true };
                },
              };
            }
            return { visible: true };
          },
        },
        ...(isCustomer
          ? {
            routes: {
              "GET /api/customer/profile": async () => ({
                status: 200,
                body: { customer: { memberId: "BI-CUST0001", email: "c@rehearsal.local", fullName: "Cust", status: "ACTIVE" } },
              }),
            },
          }
          : {}),
      });

    const insurerPage = makeCasePage("insurer", false);
    const customerPage = makeCasePage("customer_kazi", true);
    let settlementApiStatus = 200;

    const bankPage = createFakePage({
      roleKey: "bank",
      localStorageMap: bankStorage,
      routes: {
        "GET /api/medical/settlement?settlement=stl-1": async () => ({
          status: settlementApiStatus,
          body: settlementApiStatus === 200
            ? { payout: { id: "stl-1", status: settled ? "CONFIRMED" : "AUTHORIZED" } }
            : { message: "settlement endpoint unavailable" },
        }),
      },
      uiHandlers: {
        locator: (sel, p) => {
          if (sel === 'article[aria-label="Saved workflow action"]') {
            return {
              onRole: (_r, o) => {
                if (o?.name === "Check saved action") {
                  return {
                    onClick: async () => {
                      recoveredClicked++;
                      settled = true;
                      bankStorage.clear();
                      p._emitResponse("http://127.0.0.1:3219/api/workflows", "POST", 200, {
                        state: "COMMITTED",
                        result: { id: "stl-1", status: "CONFIRMED" },
                      });
                    },
                  };
                }
                return { visible: true };
              },
            };
          }
          if (sel === "#guided-workflow") {
            return {
              onRole: (_r, o) => {
                if (o?.name === "Submit bank instruction") {
                  return {
                    onClick: async () => {
                      confirmClicked++;
                      p._emitResponse("http://127.0.0.1:3219/api/workflows", "POST", 200, {
                        result: { id: "stl-1", status: "PAYMENT_FAILED" },
                      });
                    },
                  };
                }
                return { visible: true };
              },
            };
          }
          return { visible: true };
        },
      },
    });

    const ctx = {
      browser: {
        getRolePage: async (k) => (k === "insurer" ? insurerPage : k === "bank" ? bankPage : customerPage),
      },
      checkpoint: ckpt,
      evidence: { captureScreenshot: async () => {} },
      speed: "fast",
      plan: { customers: { kazi: { email: "c@rehearsal.local", fullName: "Cust", memberId: "BI-CUST0001" } } },
    };

    const okRes = await authorizeAndConfirmSettlementUI(ctx, {
      claimId: "clm-1", customerKey: "kazi", bankReference: "REF-1", segmentId: "seg03",
    });
    assert.equal(recoveredClicked, 1, "Must invoke Check saved action");
    assert.equal(confirmClicked, 0, "Must NOT send duplicate confirmSettlement after recovery settles");
    assert.equal(okRes.alreadySettled, true);

    // Now test fail-safe HTTP 503 on GET /api/medical/settlement (must abort without submitting confirmSettlement)
    settled = false;
    bankStorage.clear();
    settlementApiStatus = 503;
    await assert.rejects(
      () => authorizeAndConfirmSettlementUI(ctx, {
        claimId: "clm-1", customerKey: "kazi", bankReference: "REF-1", segmentId: "seg03",
      }),
      /HTTP 503/,
    );
    assert.equal(confirmClicked, 0);

    // Now test PAYMENT_FAILED rejection (HTTP 200 but status !== CONFIRMED must throw!)
    settlementApiStatus = 200;
    await assert.rejects(
      () => authorizeAndConfirmSettlementUI(ctx, {
        claimId: "clm-1", customerKey: "kazi", bankReference: "REF-1", segmentId: "seg03",
      }),
      /non-CONFIRMED status "PAYMENT_FAILED"/,
    );
    assert.equal(confirmClicked, 1);
  } finally {
    rmSync(tmpRun, { recursive: true, force: true });
  }
});

test("Fix 5 (execution path): ensureOracleRound1CompleteUI resumes pending Oracle without re-submitting startClaimProcessing", async () => {
  let pollCount = 0;
  let startClaimCalls = 0;

  const insurerPage = createFakePage({
    roleKey: "insurer",
    uiHandlers: {
      locator: (sel, p) => {
        if (sel === "#guided-workflow") {
          return {
            onRole: (_r, o) => {
              if (o?.name === "Submit verified transaction") {
                return { onClick: async () => { startClaimCalls++; } };
              }
              return { visible: true };
            },
          };
        }
        if (sel === "#medical-review") {
          return {
            onLabel: () => ({ visible: true }),
            onText: () => ({ visible: true }),
            onRole: (_r, o) => {
              if (o?.name === "Load medical case") {
                return {
                  onClick: async () => {
                    pollCount++;
                    const oracleStatus = pollCount >= 2 ? "WAITING_PAYMENT" : "PENDING";
                    p._emitResponse("http://127.0.0.1:3219/api/medical/review?claim=clm-pend", "GET", 200, {
                      claim: { id: "clm-pend", version: 1, status: "ORACLE_PENDING" },
                      oracle: { id: "orc-1", claimVersion: 1, status: oracleStatus },
                    });
                  },
                };
              }
              return { visible: true };
            },
          };
        }
        return { visible: true };
      },
    },
  });

  const ctx = {
    browser: { getRolePage: async () => insurerPage },
    speed: "fast",
  };

  const origTimeout = globalThis.setTimeout;
  const res = await ensureOracleRound1CompleteUI(ctx, {
    claimId: "clm-pend",
    speed: "fast",
    timeoutMs: 20_000,
    targetPredicate: (v) => v.oracle?.status === "WAITING_PAYMENT",
  });
  void origTimeout;

  assert.equal(startClaimCalls, 0, "Must NEVER call startClaimProcessing when Oracle is already PENDING");
  assert.equal(res.recoveredPending, true);
  assert.equal(res.startedProcessing, false);
  assert.equal(res.view.oracle.status, "WAITING_PAYMENT");
  assert.ok(pollCount >= 2);
});

test("Fix 4: CryptoVault persists audit seed shares & sealed ballots strictly before network commit", async () => {
  const tmpRun = mkdtempSync(path.join(os.tmpdir(), "bi-walkthrough-vault-"));
  try {
    const vault = new CryptoVault(tmpRun);
    const lsMap = new Map();
    const fakePage = createFakePage({ roleKey: "auditor1", localStorageMap: lsMap });

    // Audit share written to disk FIRST, restored into empty localStorage later
    const { storageKey, share } = await prepareAuditSeedShare(vault, fakePage, {
      organization: "InsurerMSP",
      periodId: "audit-test-1",
    });
    assert.equal(storageKey, auditShareStorageKey("InsurerMSP", "audit-test-1"));
    assert.match(share, /^[a-f0-9]{64}$/);
    lsMap.clear(); // Simulate crash/new context wiping localStorage
    const restoredShare = await hydrateAuditSeedShare(vault, fakePage, {
      organization: "InsurerMSP",
      periodId: "audit-test-1",
    });
    assert.equal(restoredShare, share);
    assert.equal(lsMap.get(storageKey), share);

    // Pre-commit sealed ballot vault guard
    const ballotKey = sealedBallotStorageKey("auditor1", "rev-1", 1);
    const packet = {
      commitment: "a".repeat(64),
      reveal: { action: "revealVote", reviewId: "rev-1", round: 1, decisionId: "dec-1", outcome: "APPROVE", reasonCode: "TERMS_AND_EVIDENCE_SUPPORT", reasonHash: "b".repeat(64), salt: "c".repeat(64) },
    };

    let storageSaveCount = 0;
    const fakeBm = { saveStorage: async () => { storageSaveCount++; } };
    const guard = await installCommitVoteVaultGuard(vault, fakeBm, "auditor1", fakePage, { ballotKey });

    // Missing packet in localStorage -> MUST abort commitVote before wire!
    const abortedOutcome = await fakePage.dispatchRoute("http://127.0.0.1:3219/api/medical/review", "POST", {
      action: "commitVote", reviewId: "rev-1", round: 1, commitment: packet.commitment,
    });
    assert.equal(abortedOutcome, "aborted:failed");
    assert.ok(guard.getError());
    await guard.uninstall();

    // Valid packet in localStorage -> persisted to vault/secrets.json BEFORE continue!
    const guard2 = await installCommitVoteVaultGuard(vault, fakeBm, "auditor1", fakePage, { ballotKey });
    lsMap.set(ballotKey, JSON.stringify(packet));
    const okOutcome = await fakePage.dispatchRoute("http://127.0.0.1:3219/api/medical/review", "POST", {
      action: "commitVote", reviewId: "rev-1", round: 1, commitment: packet.commitment,
    });
    assert.equal(okOutcome, "continued");
    assert.equal(guard2.getError(), null);
    assert.equal(storageSaveCount, 1);

    // Re-load vault from disk after simulated process crash and hydrate ballot back into fresh localStorage
    lsMap.clear();
    const freshVault = new CryptoVault(tmpRun);
    const hydratedBallot = await hydrateSealedBallot(freshVault, fakePage, {
      ballotKey,
      expectedCommitment: packet.commitment,
    });
    assert.deepEqual(hydratedBallot, packet);
    assert.equal(JSON.parse(lsMap.get(ballotKey)).reveal.salt, packet.reveal.salt);
    await guard.uninstall();
    await guard2.uninstall();
  } finally {
    rmSync(tmpRun, { recursive: true, force: true });
  }
});

test("Fix 3: S7 worker topology transitions, verified 3/3 restoration failure propagation, and immediate AbortSignal responsiveness", async () => {
  const tmpRun = mkdtempSync(path.join(os.tmpdir(), "bi-walkthrough-s7-"));
  try {
    mkdirSync(tmpRun, { recursive: true });
    const store = new CheckpointStore(
      tmpRun,
      CheckpointStore.createInitial({
        profile: "rehearsal", pace: "fast", mode: "scenario",
        serviceDate: "2026-12-12", runId: "s7-test", rehearsalTag: "RS7", restartAfterOnboarding: false,
      }),
    );

    const terminal = new TerminalRunner({ runDir: tmpRun, checkpoint: store, foregroundSwitch: false });
    const activeSet = new Set([1, 2, 3]);
    let failHealth = false;

    terminal.checkR2Status = async () => ({
      status: failHealth ? "PARTIAL" : "HEALTHY",
      workers: [...activeSet].sort().map((n) => `oracle${n}`),
      availableMemoryMb: 1200,
    });
    terminal.stopWorker = async (w) => {
      store.recordWorkerStopped(w);
      activeSet.delete(w);
    };
    terminal.restartWorker = async (w) => {
      activeSet.add(w);
      store.recordWorkerRestored(w);
    };

    // Enforce 2/3 ([1,2])
    const s7a = await terminal.ensureWorkerTopology([1, 2], "s7a");
    assert.deepEqual(s7a.workers, ["oracle1", "oracle2"]);

    // Simulate broken resume state ([1, 3] running) -> transition cleanly to 1/3 ([1])
    activeSet.add(3);
    const s7b = await terminal.ensureWorkerTopology([1], "s7b");
    assert.deepEqual(s7b.workers, ["oracle1"]);

    // Full 3/3 restoration
    const restored = await terminal.restoreAllWorkersVerified("restore");
    assert.deepEqual(restored.workers, ["oracle1", "oracle2", "oracle3"]);

    // If post-restoration health is PARTIAL, restoreAllWorkersVerified MUST throw (never swallow)
    failHealth = true;
    await assert.rejects(() => terminal.restoreAllWorkersVerified("broken"), /instead of HEALTHY/);

    // Immediate AbortSignal responsiveness inside waitUntilDeadline and pollCaseUntilUI
    const ac = new AbortController();
    setTimeout(() => ac.abort(new Error("Ctrl+C test")), 40);
    const t0 = Date.now();
    await assert.rejects(
      () => waitUntilDeadline(new Date(Date.now() + 120_000).toISOString(), { label: "long wait", signal: ac.signal }),
      /AbortError|Ctrl\+C/,
    );
    assert.ok(Date.now() - t0 < 500, "waitUntilDeadline must abort promptly instead of waiting out the timer");

    const ac2 = new AbortController();
    const slowPage = createFakePage({
      roleKey: "insurer",
      uiHandlers: {
        locator: (_sel, p) => ({
          onLabel: () => ({ visible: true }),
          onText: () => ({ visible: true }),
          onRole: (_r, o) => {
            if (o?.name === "Load medical case") {
              return {
                onClick: async () => {
                  p._emitResponse("http://127.0.0.1:3219/api/medical/review?claim=c1", "GET", 200, {
                    claim: { id: "c1", version: 1, status: "ORACLE_PENDING" },
                  });
                },
              };
            }
            return { visible: true };
          },
        }),
      },
    });
    setTimeout(() => ac2.abort(new Error("Ctrl+C poll")), 50);
    const t1 = Date.now();
    await assert.rejects(
      () => pollCaseUntilUI(slowPage, "claims", "c1", () => false, { timeoutMs: 60_000, intervalMs: 5_000, signal: ac2.signal }),
      /AbortError|Ctrl\+C/,
    );
    assert.ok(Date.now() - t1 < 500, "pollCaseUntilUI must abort promptly on signal");
  } finally {
    rmSync(tmpRun, { recursive: true, force: true });
  }
});

test("Adaptive pacing accelerates under tight deadlines and enforces 10-minute wait cap", async () => {
  const now = Date.parse("2026-12-12T10:00:00Z");
  assert.equal(resolveSpeed("presentation", new Date(now + 400_000).toISOString(), now), "presentation");
  assert.equal(resolveSpeed("presentation", new Date(now + 110_000).toISOString(), now), "brisk");
  assert.equal(resolveSpeed("presentation", new Date(now + 45_000).toISOString(), now), "turbo");
  assert.equal(resolveSpeed("fast", new Date(now + 110_000).toISOString(), now), "turbo");

  const tooLong = await waitUntilDeadline(new Date(Date.now() + MAX_STANDALONE_WAIT_MS + 120_000).toISOString(), {
    label: "excessive reservation wait",
    maxWaitMs: MAX_STANDALONE_WAIT_MS,
  });
  assert.equal(tooLong.exceededCap, true);
  assert.equal(tooLong.completed, false);
});

test("Terminal parsers and 1-poisha dossier tamper helper work deterministically", () => {
  const sampleStatus = `
Status               : HEALTHY
Channel              : insurance-dev-lite-190
ExpectedSequence     : 6
TimingProfile        : DEMO (revision 2)
Containers           : orderer, peer-insurer, insurance-chaincode
Workers              : oracle1, oracle2, oracle3
AdapterListeners     : 7/7
Web                  : http://127.0.0.1:3219
AvailableMemoryMB    : 1420
BusinessWriteFloorMB : 700
BusinessMemoryReady  : True
`;
  const parsed = parseR2StatusOutput(sampleStatus);
  assert.equal(parsed.status, "HEALTHY");
  assert.equal(parsed.availableMemoryMb, 1420);
  assert.equal(parsed.businessMemoryReady, true);
  assert.deepEqual(parsed.workers, ["oracle1", "oracle2", "oracle3"]);

  const sampleE4 = `
S1_clean_auto_payout   | BDT 37284.86 | risk:  4.32% | conf: [0,1] | ood: false | Round1: REQUEST_EVIDENCE
S5_ml_high_risk        | BDT 29500.00 | risk: 22.22% | conf: [1]   | ood: false | Round1: PANEL_REVIEW
Go/No-Go Check: S1=GO | S5=GO
`;
  const e4 = parseLiveE4Output(sampleE4);
  assert.equal(e4.rows.length, 2);
  assert.equal(e4.s1Go, true);
  assert.equal(e4.s5Go, true);

  const original = { sections: { claim: { id: "c1", amountMinor: 2902788 } } };
  const tampered = createTamperedDossier(original, 1);
  assert.equal(original.sections.claim.amountMinor, 2902788);
  assert.equal(tampered.sections.claim.amountMinor, 2902789);
});

test("Issue 1: Poisha normalization & prepareAndSubmitClaimUI verify grouped Payable amounts accurately", async () => {
  // Pure poisha parsing (international, lakh, trailing decimals, malformed rejections)
  assert.equal(parseBdtToPoisha("BDT 29,027.88"), 2902788);
  assert.equal(parseBdtToPoisha("29027.88"), 2902788);
  assert.equal(parseBdtToPoisha("BDT 1,23,456.78"), 12345678);
  assert.equal(parseBdtToPoisha("BDT 9,200.00"), 920000);
  assert.equal(parseBdtToPoisha("9200"), 920000);
  assert.equal(parseBdtToPoisha("9200.0"), 920000);
  assert.equal(parseBdtToPoisha("150.5"), 15050);
  assert.equal(parseBdtToPoisha("0.00"), 0);
  assert.throws(() => parseBdtToPoisha("1,2,3"), /Invalid BDT digit grouping/);
  assert.throws(() => parseBdtToPoisha("10.123"), /Invalid BDT amount/);
  assert.throws(() => parseBdtToPoisha("-10.00"), /Invalid BDT amount/);

  assert.deepEqual(extractPayableFromStatementText("Billed BDT 37,284.86 · Payable BDT 29,027.88"), {
    rawAmount: "29,027.88",
    poisha: 2902788,
  });
  assert.equal(
    verifyPayableStatementAmount("Payable BDT 29,027.88", "29027.88").actualPoisha,
    2902788,
  );
  assert.equal(
    verifyPayableStatementAmount("Payable BDT 9,200.00", "9200").actualPoisha,
    920000,
  );

  let panelHtmlText = "";
  let strongPayableText = "";
  let submitCount = 0;

  const custPage = createFakePage({
    roleKey: "customer_kazi",
    uiHandlers: {
      locator: (sel, p) => {
        if (sel === ".medicalIntakeCard") {
          return {
            onLabel: () => ({ visible: true }),
            onRole: (_r, o) => {
              if (o?.name === "Refresh episodes") {
                return {
                  onClick: async () => {
                    p._emitResponse("http://127.0.0.1:3219/api/medical/intake", "GET", 200, {
                      episodes: [{ id: "ep-1" }],
                      policies: [{ id: "pol-1" }],
                      claims: [],
                    });
                  },
                };
              }
              if (o?.name === "Prepare claim and calculate reimbursement") {
                return {
                  visible: true,
                  onClick: async () => {
                    p._emitResponse("http://127.0.0.1:3219/api/workflows", "POST", 200, {
                      result: { id: "prep-1", preparedAt: new Date().toISOString() },
                    });
                  },
                };
              }
              return { visible: true };
            },
            onLocator: (sub) => {
              if (sub === ".reimbursementPanel") {
                return {
                  visible: true,
                  getText: async () => panelHtmlText,
                  onLocator: (sub2) => {
                    if (sub2 === "strong") {
                      return {
                        onFilter: () => ({
                          visible: Boolean(strongPayableText),
                          getText: async () => strongPayableText,
                        }),
                      };
                    }
                    return { visible: false };
                  },
                  onRole: (_r, o) => {
                    if (o?.name === "Accept statement and submit claim") {
                      return {
                        onClick: async () => {
                          submitCount++;
                          p._emitResponse("http://127.0.0.1:3219/api/workflows", "POST", 200, {
                            result: { id: "clm-grouped", version: 1, status: "SUBMITTED" },
                          });
                        },
                      };
                    }
                    return { visible: true };
                  },
                };
              }
              return { visible: true };
            },
          };
        }
        return { visible: true };
      },
    },
  });

  // Case A: Grouped UI amount "BDT 29,027.88" vs ungrouped fixture "29027.88" -> MUST PASS
  strongPayableText = "Payable BDT 29,027.88";
  panelHtmlText = "Billed BDT 37,284.86 · Eligible BDT 37,284.86 · Payable BDT 29,027.88";
  const okClaim = await prepareAndSubmitClaimUI(
    custPage,
    { policyId: "pol-1", episodeId: "ep-1", expectedPayableBdt: "29027.88" },
    "fast",
  );
  assert.equal(okClaim.id, "clm-grouped");
  assert.equal(submitCount, 1);

  // Case B: Trailing zeros ("BDT 9,200.00" vs "9200" or "9200.0") -> MUST PASS
  strongPayableText = "Payable BDT 9,200.00";
  panelHtmlText = "Eligible BDT 12,500.00 · Payable BDT 9,200.00";
  await prepareAndSubmitClaimUI(
    custPage,
    { policyId: "pol-1", episodeId: "ep-1", expectedPayableBdt: "9200" },
    "fast",
  );
  assert.equal(submitCount, 2);

  // Case C: Eligible/Remaining matches expected "29,027.88", but actual Payable is different -> MUST FAIL BEFORE SUBMIT
  strongPayableText = "Payable BDT 10,000.00";
  panelHtmlText = "Eligible BDT 29,027.88 · Remaining cover BDT 29,027.88 · Payable BDT 10,000.00";
  await assert.rejects(
    () => prepareAndSubmitClaimUI(custPage, { policyId: "pol-1", episodeId: "ep-1", expectedPayableBdt: "29027.88" }, "fast"),
    /Payable mismatch/,
  );
  assert.equal(submitCount, 2, "Must NEVER submit claim when Payable mismatches even if Eligible matches");

  // Case D: Even fallback panel text must extract specifically Payable, rejecting 1-poisha discrepancy
  strongPayableText = "";
  panelHtmlText = "Eligible BDT 29,027.88 · Remaining cover BDT 29,027.88 · Payable BDT 29,027.89";
  await assert.rejects(
    () => prepareAndSubmitClaimUI(custPage, { policyId: "pol-1", episodeId: "ep-1", expectedPayableBdt: "29027.88" }, "fast"),
    /Payable mismatch/,
  );
  assert.equal(submitCount, 2);
});

test("Issue 2: runCommonStageAUI reconciles server commits with lost checkpoint, prevents duplicates, and fails safely", async () => {
  const tmpRun = mkdtempSync(path.join(os.tmpdir(), "bi-walkthrough-stagea-"));
  try {
    const pdfPath = path.join(tmpRun, "receipt.pdf");
    writeFileSync(pdfPath, Buffer.from("%PDF-1.4\n%synthetic-stage-a-test\n%%EOF\n"));
    const pdfHash = sha256Hex(readFileSync(pdfPath));

    const serviceDate = "2026-12-12";
    const memberId = "BI-2K9M4P7Q";
    const policyId = "pol-kazi-1";
    const invoiceNumber = "CMH-20261212-8801";
    const expectedEpisodeId = computeMedicalEpisodeId("hospital-2", invoiceNumber);
    const expectedPatientHash = computePatientReferenceHash(memberId);

    const scenario = {
      scenarioKey: "S1",
      invoiceNumber,
      hospitalBillBdt: "37284.86",
      receiptBillBdt: "37284.86",
      expectedPayableBdt: "29027.88",
      diagnosis: "R07.4",
      evidenceId: "ev-stagea-1",
      pdfPath,
      passphrase: "StageATestPassphrase!",
    };

    const ckpt = new CheckpointStore(
      tmpRun,
      CheckpointStore.createInitial({
        profile: "rehearsal", pace: "fast", mode: "full",
        serviceDate, runId: "stagea-test", rehearsalTag: "RSA", restartAfterOnboarding: false,
      }),
    );
    ckpt.recordCustomer("kazi", {
      key: "kazi",
      fullName: "Kazi Test",
      email: "kazi@rehearsal.local",
      memberId,
      policyId,
      status: "ACTIVE",
    });

    const plan = {
      profile: "rehearsal",
      serviceDate,
      customers: { kazi: ckpt.state.customers.kazi },
    };

    const calls = { saveIntake: 0, verifyAssoc: 0, submitClaim: 0, uploadEvidence: 0, confirmReceipt: 0 };
    let ledgerEpisodes = [];
    let ledgerClaims = [];
    let ledgerReviewDocs = [];
    let ledgerAllEvidence = [];
    let ledgerClaimStatus = "SUBMITTED";
    let ledgerOracle = null;
    let uploadHttpStatus = 200;
    let uploadBodyOverride = null;

    const makeRolePage = (roleKey) => createFakePage({
      roleKey,
      routes: {
        "GET /api/customer/profile": async () => ({
          status: 200,
          body: { customer: { memberId, email: "kazi@rehearsal.local", fullName: "Kazi Test", status: "ACTIVE" } },
        }),
        "GET /api/medical/intake": async () => ({
          status: 200,
          body: {
            episodes: ledgerEpisodes,
            ...(roleKey.startsWith("customer") ? { policies: [{ id: policyId }], claims: ledgerClaims } : {}),
          },
        }),
        "GET /api/medical/review": async () => ({
          status: 200,
          body: {
            claim: ledgerClaims[0] ? { ...ledgerClaims[0], status: ledgerClaimStatus } : null,
            documents: ledgerReviewDocs,
            oracle: ledgerOracle,
          },
        }),
        "GET /api/ledger/evidence": async () => ({
          status: 200,
          body: { result: ledgerAllEvidence },
        }),
      },
      uiHandlers: {
        locator: (sel, p) => {
          if (sel === "#guided-workflow") {
            return {
              onLocator: () => ({ visible: true, onFill: async () => {}, onSelect: async () => {} }),
              onLabel: () => ({ count: async () => 0 }),
              onRole: (_r, o) => {
                if (o?.name === "Save intake") {
                  return {
                    onClick: async () => {
                      calls.saveIntake++;
                      const ep = {
                        id: expectedEpisodeId,
                        hospitalId: "hospital-2",
                        revision: 1,
                        service: "DIAGNOSTIC",
                        serviceDate,
                        billMinor: 3728486,
                        associationStatus: "PENDING",
                        patientReferenceHash: expectedPatientHash,
                      };
                      ledgerEpisodes = [ep];
                      p._emitResponse("http://127.0.0.1:3219/api/workflows", "POST", 200, { result: ep });
                    },
                  };
                }
                if (o?.name === "Submit verified transaction") {
                  return {
                    onClick: async () => {
                      calls.verifyAssoc++;
                      ledgerEpisodes = ledgerEpisodes.map((e) =>
                        e.id === expectedEpisodeId ? { ...e, associationStatus: "VERIFIED", beneficiaryId: memberId } : e,
                      );
                      p._emitResponse("http://127.0.0.1:3219/api/workflows", "POST", 200, {
                        result: ledgerEpisodes[0],
                      });
                    },
                  };
                }
                return { visible: true };
              },
            };
          }
          if (sel === ".medicalIntakeCard") {
            return {
              onLabel: () => ({ visible: true }),
              onLocator: (sub) => {
                if (sub === ".queueItem") {
                  return {
                    onFilter: () => ({
                      onFilter: () => ({
                        onRole: () => ({ onClick: async () => {} }),
                      }),
                    }),
                  };
                }
                if (sub === ".reimbursementPanel") {
                  return {
                    visible: true,
                    getText: async () => "Payable BDT 29,027.88",
                    onLocator: () => ({ onFilter: () => ({ visible: true, getText: async () => "Payable BDT 29,027.88" }) }),
                    onRole: (_r, o) => {
                      if (o?.name === "Accept statement and submit claim") {
                        return {
                          onClick: async () => {
                            calls.submitClaim++;
                            const clm = {
                              id: "clm-stagea-1",
                              policyId,
                              claimantId: memberId,
                              episodeId: expectedEpisodeId,
                              amountMinor: 2902788,
                              version: 1,
                              status: "SUBMITTED",
                            };
                            ledgerClaims = [clm];
                            ledgerClaimStatus = "SUBMITTED";
                            p._emitResponse("http://127.0.0.1:3219/api/workflows", "POST", 200, { result: clm });
                          },
                        };
                      }
                      return { visible: true };
                    },
                  };
                }
                return { visible: true };
              },
              onRole: (_r, o) => {
                if (o?.name === "Refresh episodes") {
                  return {
                    onClick: async () => {
                      p._emitResponse("http://127.0.0.1:3219/api/medical/intake", "GET", 200, {
                        episodes: ledgerEpisodes,
                        policies: [{ id: policyId }],
                        claims: ledgerClaims,
                      });
                    },
                  };
                }
                if (o?.name === "Prepare claim and calculate reimbursement") {
                  return {
                    visible: true,
                    onClick: async () => {
                      p._emitResponse("http://127.0.0.1:3219/api/workflows", "POST", 200, {
                        result: { id: "prep-stagea-1", preparedAt: new Date().toISOString() },
                      });
                    },
                  };
                }
                return { visible: true };
              },
            };
          }
          if (sel === ".evidenceUploadCard") {
            return {
              onLabel: () => ({ visible: true }),
              onText: () => ({ visible: true }),
              onRole: (_r, o) => {
                if (o?.name === "Store ciphertext and record reference") {
                  return {
                    onClick: async () => {
                      calls.uploadEvidence++;
                      const body = uploadBodyOverride ?? {
                        result: {
                          id: scenario.evidenceId,
                          claimId: ledgerClaims[0].id,
                          claimVersion: 1,
                          documentType: "INVOICE",
                          contentHash: pdfHash,
                        },
                      };
                      if (uploadHttpStatus === 200) {
                        ledgerReviewDocs = [body.result];
                        ledgerAllEvidence = [body.result];
                      }
                      p._emitResponse("http://127.0.0.1:3219/api/evidence", "POST", uploadHttpStatus, body);
                    },
                  };
                }
                return { visible: true };
              },
            };
          }
          if (sel === "#medical-review") {
            return {
              onLabel: () => ({ visible: true }),
              onText: () => ({ visible: true }),
              onRole: (_r, o) => {
                if (o?.name === "Load medical case") {
                  return {
                    onClick: async () => {
                      p._emitResponse(`http://127.0.0.1:3219/api/medical/review?claim=${ledgerClaims[0].id}`, "GET", 200, {
                        claim: { ...ledgerClaims[0], status: ledgerClaimStatus },
                        documents: ledgerReviewDocs,
                        oracle: ledgerOracle,
                      });
                    },
                  };
                }
                return { visible: true };
              },
            };
          }
          if (sel === "section.receiptConfirmationPanel") {
            return {
              onLocator: () => ({ visible: true }),
              onRole: (_r, o) => {
                if (o?.name === "Confirm receipt details") {
                  return {
                    onClick: async () => {
                      calls.confirmReceipt++;
                      ledgerOracle = { id: "orc-1", claimVersion: 1, status: "PENDING" };
                      ledgerClaimStatus = "ORACLE_PENDING";
                      p._emitResponse("http://127.0.0.1:3219/api/medical/review", "POST", 200, { result: { ok: true } });
                    },
                  };
                }
                return { visible: true };
              },
            };
          }
          return { visible: true };
        },
      },
    });

    const pages = {
      insurer: makeRolePage("insurer"),
      hospital2: makeRolePage("hospital2"),
      customer_kazi: makeRolePage("customer_kazi"),
    };
    pages.insurer.waitForFunction = async (_check, selectedId) => {
      assert.equal(selectedId, expectedEpisodeId);
      assert.ok(ledgerEpisodes.some(ep => ep.id === selectedId));
    };
    const ctx = {
      plan,
      checkpoint: ckpt,
      speed: "fast",
      evidence: { downloadsDir: tmpRun, captureScreenshot: async () => {} },
      browser: {
        getRolePage: async (key) => pages[key],
      },
    };

    // Subcase 1: All 5 Stage A commits succeeded on server, local checkpoint was completely lost (empty)
    ledgerEpisodes = [{
      id: expectedEpisodeId,
      hospitalId: "hospital-2",
      revision: 1,
      service: "DIAGNOSTIC",
      serviceDate,
      billMinor: 3728486,
      associationStatus: "VERIFIED",
      beneficiaryId: memberId,
      patientReferenceHash: expectedPatientHash,
    }];
    ledgerClaims = [{
      id: "clm-already-committed",
      policyId,
      claimantId: memberId,
      episodeId: expectedEpisodeId,
      amountMinor: 2902788,
      version: 1,
      status: "ORACLE_PENDING",
    }];
    ledgerClaimStatus = "ORACLE_PENDING";
    ledgerReviewDocs = [{
      id: scenario.evidenceId,
      claimId: "clm-already-committed",
      claimVersion: 1,
      documentType: "INVOICE",
      contentHash: pdfHash,
    }];
    ledgerAllEvidence = [...ledgerReviewDocs];
    ledgerOracle = { id: "orc-committed", claimVersion: 1, status: "PENDING" };

    const resFull = await runCommonStageAUI(ctx, scenario, { customerKey: "kazi", segmentId: "seg03-s1-auto-payout" });
    assert.deepEqual(resFull, {
      episodeId: expectedEpisodeId,
      claimId: "clm-already-committed",
      memberId,
      policyId,
    });
    assert.deepEqual(calls, { saveIntake: 0, verifyAssoc: 0, submitClaim: 0, uploadEvidence: 0, confirmReceipt: 0 });
    assert.equal(ckpt.state.scenarios.S1.episodeId, expectedEpisodeId);
    assert.equal(ckpt.state.scenarios.S1.associationVerified, true);
    assert.equal(ckpt.state.scenarios.S1.claimId, "clm-already-committed");
    assert.equal(ckpt.state.scenarios.S1.evidenceUploaded, true);
    assert.equal(ckpt.state.scenarios.S1.receiptConfirmed, true);

    // Subcase 2: Crash mid-Stage-A — episode committed PENDING, checkpoint empty, claim & evidence not yet submitted
    delete ckpt.state.scenarios.S1;
    ledgerEpisodes = [{
      id: expectedEpisodeId,
      hospitalId: "hospital-2",
      revision: 1,
      service: "DIAGNOSTIC",
      serviceDate,
      billMinor: 3728486,
      associationStatus: "PENDING",
      patientReferenceHash: expectedPatientHash,
    }];
    ledgerClaims = [];
    ledgerReviewDocs = [];
    ledgerAllEvidence = [];
    ledgerOracle = null;
    ledgerClaimStatus = "SUBMITTED";

    const resPartial = await runCommonStageAUI(ctx, scenario, { customerKey: "kazi", segmentId: "seg03-s1-auto-payout" });
    assert.equal(resPartial.episodeId, expectedEpisodeId);
    assert.equal(resPartial.claimId, "clm-stagea-1");
    assert.deepEqual(calls, { saveIntake: 0, verifyAssoc: 1, submitClaim: 1, uploadEvidence: 1, confirmReceipt: 1 });

    // Subcase 3: Fail safely on HTTP 202 PENDING_RECONCILIATION in uploadEncryptedEvidenceUI
    uploadHttpStatus = 202;
    uploadBodyOverride = { status: "PENDING_RECONCILIATION", evidenceId: scenario.evidenceId };
    await assert.rejects(
      () =>
        uploadEncryptedEvidenceUI(pages.customer_kazi, {
          claimId: "clm-stagea-1",
          evidenceId: scenario.evidenceId,
          documentType: "INVOICE",
          pdfPath,
          passphrase: scenario.passphrase,
        }),
      /PENDING_RECONCILIATION/,
    );
    uploadHttpStatus = 200;
    uploadBodyOverride = null;

    // Subcase 4: Ambiguous multiple claims for same episode MUST reject without submitting
    delete ckpt.state.scenarios.S1;
    ledgerEpisodes = [{
      id: expectedEpisodeId,
      hospitalId: "hospital-2",
      revision: 1,
      service: "DIAGNOSTIC",
      serviceDate,
      billMinor: 3728486,
      associationStatus: "VERIFIED",
      beneficiaryId: memberId,
      patientReferenceHash: expectedPatientHash,
    }];
    ledgerClaims = [
      { id: "clm-dup-1", policyId, claimantId: memberId, episodeId: expectedEpisodeId, amountMinor: 2902788, version: 1, status: "SUBMITTED" },
      { id: "clm-dup-2", policyId, claimantId: memberId, episodeId: expectedEpisodeId, amountMinor: 2902788, version: 1, status: "SUBMITTED" },
    ];
    await assert.rejects(
      () => runCommonStageAUI(ctx, scenario, { customerKey: "kazi", segmentId: "seg03-s1-auto-payout" }),
      /Ambiguous recovery: found 2 claims/,
    );

    // Subcase 5: Mismatched billMinor on committed episode MUST fail safely
    ledgerClaims = [];
    ledgerEpisodes = [{
      id: expectedEpisodeId,
      hospitalId: "hospital-2",
      revision: 1,
      service: "DIAGNOSTIC",
      serviceDate,
      billMinor: 9999999,
      associationStatus: "VERIFIED",
      beneficiaryId: memberId,
      patientReferenceHash: expectedPatientHash,
    }];
    await assert.rejects(
      () => runCommonStageAUI(ctx, scenario, { customerKey: "kazi", segmentId: "seg03-s1-auto-payout" }),
      /billMinor mismatch/,
    );

    // Subcase 6: Evidence ID collision on another claim MUST fail safely
    delete ckpt.state.scenarios.S1;
    ledgerEpisodes[0].billMinor = 3728486;
    ledgerClaims = [{
      id: "clm-clean-check",
      policyId,
      claimantId: memberId,
      episodeId: expectedEpisodeId,
      amountMinor: 2902788,
      version: 1,
      status: "SUBMITTED",
    }];
    ledgerReviewDocs = [];
    ledgerAllEvidence = [{ id: scenario.evidenceId, claimId: "clm-other", claimVersion: 1 }];
    await assert.rejects(
      () => runCommonStageAUI(ctx, scenario, { customerKey: "kazi", segmentId: "seg03-s1-auto-payout" }),
      /already exists on claim "clm-other"/,
    );
  } finally {
    rmSync(tmpRun, { recursive: true, force: true });
  }
});

test("Historical showcase validates peer readbacks, executes read-only via existing Insurer browser, and renders in recording index", async () => {
  const tmpRun = mkdtempSync(path.join(os.tmpdir(), "bi-walkthrough-hist-"));
  try {
    const ckpt = new CheckpointStore(
      tmpRun,
      CheckpointStore.createInitial({
        profile: "rehearsal",
        pace: "fast",
        mode: "full",
        serviceDate: "2026-12-12",
        runId: "hist-test",
        rehearsalTag: "RHT",
        restartAfterOnboarding: false,
      }),
    );

    // 1. Validate verifyHistoricalReadback for automatic + audit + rejection on invalid oodFlag
    const autoReadback = {
      channel: "insurance-dev-lite-190",
      blockHeight: 2188,
      sections: {
        claim: { id: HISTORICAL_EXAMPLES.automatic.claimId, status: "SETTLED" },
        oracleRequests: [
          { decision: "REQUEST_EVIDENCE", evidenceRound: 1, claimVersion: 1 },
          {
            decision: "AUTO_APPROVE",
            evidenceRound: 2,
            claimVersion: 1,
            factVectorJSON: JSON.stringify({ oodFlag: 0, facts: { paymentOccurred: { status: "PASS" } } }),
          },
        ],
        auditSampling: [],
      },
    };
    const autoRes = verifyHistoricalReadback("automatic", autoReadback);
    assert.equal(autoRes.blockHeight, 2188);
    assert.throws(
      () =>
        verifyHistoricalReadback("automatic", {
          ...autoReadback,
          sections: {
            ...autoReadback.sections,
            oracleRequests: [
              autoReadback.sections.oracleRequests[0],
              {
                decision: "AUTO_APPROVE",
                evidenceRound: 2,
                claimVersion: 1,
                factVectorJSON: JSON.stringify({ oodFlag: 1, facts: { paymentOccurred: { status: "PASS" } } }),
              },
            ],
          },
        }),
      /Expected values to be strictly equal/,
    );

    const auditReadback = {
      channel: "insurance-dev-lite-190",
      blockHeight: 2188,
      sections: {
        claim: { id: HISTORICAL_EXAMPLES.audit.claimId, status: "MEDICAL_REVIEW_REQUIRED" },
        oracleRequests: [],
        auditSampling: [
          {
            selection: {
              claimId: HISTORICAL_EXAMPLES.audit.claimId,
              selected: true,
              status: "AUDIT_SEED_DEFAULTED",
            },
            period: {
              id: "audit-seed-default-01",
              shares: [{ share: "abc" }, { share: "def" }, { share: null }],
            },
          },
        ],
      },
    };

    let inspectedCount = 0;
    let roleRequests = [];
    const auditPeriodReads = [];

    const fakeInsurerPage = createFakePage({
      roleKey: "insurer",
      uiHandlers: {
        locator: (sel, p) => {
          if (sel === "#medical-review") {
            return {
              onLabel: () => ({ visible: true }),
              onText: () => ({ visible: true }),
              onRole: (_r, o) => {
                if (o?.name === "Load medical case") {
                  return {
                    onClick: async () => {
                      p._emitResponse(
                        `http://127.0.0.1:3219/api/medical/review?claim=${HISTORICAL_EXAMPLES.audit.claimId}`,
                        "GET",
                        200,
                        { claim: { id: HISTORICAL_EXAMPLES.audit.claimId, version: 1, status: "MEDICAL_REVIEW_REQUIRED" } },
                      );
                    },
                  };
                }
                return { visible: true };
              },
            };
          }
          if (sel === "details.auditPeriodCard") {
            return {
              attrs: { open: null },
              onLocator: (sub) => {
                if (sub === "summary" || sub === ".reviewSummaryRow") return { visible: true, onClick: async () => {} };
                return { visible: true };
              },
              onLabel: (lbl) => ({
                visible: true,
                onFill: (val) => {
                  if (lbl === "Audit period ID") auditPeriodReads.push(val);
                },
              }),
              onRole: (_r, o) => {
                if (o?.name === "Read period") {
                  return {
                    onClick: async () => {
                      p._emitResponse(
                        "http://127.0.0.1:3219/api/medical/audit-period?period=audit-seed-default-01",
                        "GET",
                        200,
                        { period: { id: "audit-seed-default-01", status: "AUDIT_SEED_DEFAULTED" } },
                      );
                    },
                  };
                }
                return { visible: true };
              },
            };
          }
          return { visible: true };
        },
      },
    });
    fakeInsurerPage.screenshot = async ({ path: outP }) => {
      writeFileSync(outP, "FAKE_PNG", "utf8");
    };

    const evidence = new EvidenceCollector({ runDir: tmpRun, checkpoint: ckpt });
    const ctx = {
      checkpoint: ckpt,
      evidence,
      speed: "fast",
      browser: {
        getRolePage: async (roleKey) => {
          roleRequests.push(roleKey);
          return fakeInsurerPage;
        },
      },
      terminal: {
        banner: () => {},
        exportReadback: async (_claimId, outPath) => {
          writeFileSync(outPath, JSON.stringify(auditReadback), "utf8");
        },
        inspectOracleProof: async () => {
          inspectedCount++;
        },
      },
    };

    const rec = await demonstrateHistoricalExample(ctx, "audit", {
      segmentId: "seg12-supplementary",
      screenshotPrefix: "s8",
    });
    assert.equal(rec.claimId, HISTORICAL_EXAMPLES.audit.claimId);
    assert.equal(rec.periodId, "audit-seed-default-01");
    assert.equal(inspectedCount, 0, "audit historical readback prints summary without inspect-oracle-proof");
    assert.deepEqual(roleRequests, ["insurer"]);
    assert.deepEqual(auditPeriodReads, ["audit-seed-default-01"]);
    assert.ok(existsSync(path.join(tmpRun, "historical/examples.md")));

    const { indexPath } = evidence.writeReports();
    const indexMd = readFileSync(indexPath, "utf8");
    assert.match(indexMd, /Verified Historical Alternatives \(Read-Only Retained Ledger\)/);
    assert.match(indexMd, /CLM-2026-SESSION-A-AUDIT/);
  } finally {
    rmSync(tmpRun, { recursive: true, force: true });
  }
});

test("seg02 waitForPostStage0Healthy polls cleanly through PARTIAL until HEALTHY + 3 workers", async () => {
  const calls = [];
  const states = [
    { status: "PARTIAL", businessMemoryReady: true, workers: [], availableMemoryMb: 980 },
    { status: "PARTIAL", businessMemoryReady: true, workers: ["oracle1", "oracle2"], availableMemoryMb: 1050 },
    { status: "HEALTHY", businessMemoryReady: true, workers: ["oracle1", "oracle2", "oracle3"], availableMemoryMb: 1200 },
  ];
  const fakeTerminal = {
    checkR2Status: async (label) => {
      calls.push(label);
      return states[Math.min(calls.length - 1, states.length - 1)];
    },
  };
  const final = await waitForPostStage0Healthy(fakeTerminal, undefined, { maxAttempts: 5, pollIntervalMs: 1 });
  assert.equal(final.status, "HEALTHY");
  assert.equal(final.workers.length, 3);
  assert.equal(calls.length, 3);

  const stuckTerminal = {
    checkR2Status: async () => ({ status: "PARTIAL", businessMemoryReady: true, workers: [], availableMemoryMb: 900 }),
  };
  await assert.rejects(
    () => waitForPostStage0Healthy(stuckTerminal, undefined, { maxAttempts: 2, pollIntervalMs: 1 }),
    /status=PARTIAL/,
  );
});

test("ensureOracleRound1CompleteUI clears REJECTED saved startClaimProcessing action before submitting fresh attempt", async () => {
  const lsMap = new Map([
    ["fabric-workflow-action-v2:[\"insurance-dev-lite-190\",\"p1\",\"insurer-admin\"]", JSON.stringify({
      requestId: "req-rejected-1",
      command: { operation: "startClaimProcessing", claimId: "clm-rej-1" },
      state: "REJECTED",
    })],
  ]);
  let clearedClicked = 0;
  let submitCalls = 0;
  let oracleStatus = null;

  const insurerPage = createFakePage({
    roleKey: "insurer",
    localStorageMap: lsMap,
    uiHandlers: {
      locator: (sel, p) => {
        if (sel === 'article[aria-label="Saved workflow action"]') {
          return {
            onRole: (_r, o) => {
              if (o?.name === "Review failed action for a new attempt") {
                return {
                  onClick: async () => {
                    clearedClicked++;
                    lsMap.clear();
                  },
                };
              }
              return { visible: true };
            },
          };
        }
        if (sel === "#medical-review") {
          return {
            onLabel: () => ({ visible: true }),
            onText: () => ({ visible: true }),
            onRole: (_r, o) => {
              if (o?.name === "Load medical case") {
                return {
                  onClick: async () => {
                    p._emitResponse("http://127.0.0.1:3219/api/medical/review?claim=clm-rej-1", "GET", 200, {
                      claim: { id: "clm-rej-1", version: 1, status: oracleStatus ? "ORACLE_PENDING" : "SUBMITTED" },
                      oracle: oracleStatus ? { id: "orc-fresh", claimVersion: 1, status: oracleStatus } : null,
                    });
                  },
                };
              }
              return { visible: true };
            },
          };
        }
        if (sel === "#guided-workflow") {
          return {
            onRole: (_r, o) => {
              if (o?.name === "Submit verified transaction") {
                return {
                  onClick: async () => {
                    submitCalls++;
                    assert.equal(lsMap.size, 0, "REJECTED saved action must be cleared before fresh submit");
                    oracleStatus = "WAITING_PAYMENT";
                    p._emitResponse("http://127.0.0.1:3219/api/workflows", "POST", 200, {
                      state: "COMMITTED",
                      result: { id: "orc-fresh", status: "PENDING" },
                    });
                  },
                };
              }
              return { visible: true };
            },
          };
        }
        return { visible: true };
      },
    },
  });

  const ctx = {
    browser: { getRolePage: async () => insurerPage },
    speed: "fast",
  };

  const res = await ensureOracleRound1CompleteUI(ctx, {
    claimId: "clm-rej-1",
    speed: "fast",
    timeoutMs: 20_000,
    targetPredicate: (v) => v.oracle?.status === "WAITING_PAYMENT",
  });
  assert.equal(clearedClicked, 1);
  assert.equal(submitCalls, 1);
  assert.equal(res.startedProcessing, true);
  assert.equal(res.view.oracle.status, "WAITING_PAYMENT");
});

test("startClaimProcessingUI retries only on transient 700 MB REJECTED floor and never on business conflict", async () => {
  assert.equal(isTransientMemoryFloorRejection(409, { state: "REJECTED", message: "Source publication needs at least 700 MB available on the host." }), true);
  assert.equal(isTransientMemoryFloorRejection(409, { state: "REJECTED", message: "This demo needs at least 700 MB of available host memory to write to the ledger." }), true);
  assert.equal(isTransientMemoryFloorRejection(409, { state: "PENDING", message: "at least 700 MB" }), false);
  assert.equal(isTransientMemoryFloorRejection(409, { state: "REJECTED", message: "This claim is not awaiting processing." }), false);

  const lsMap = new Map();
  let attemptCount = 0;
  let clearCount = 0;
  let simulateBusinessError = false;

  const page = createFakePage({
    roleKey: "insurer",
    localStorageMap: lsMap,
    uiHandlers: {
      locator: (sel, p) => {
        if (sel === 'article[aria-label="Saved workflow action"]') {
          return {
            onRole: (_r, o) => {
              if (o?.name === "Review failed action for a new attempt") {
                return {
                  onClick: async () => {
                    clearCount++;
                    lsMap.clear();
                  },
                };
              }
              return { visible: true };
            },
          };
        }
        if (sel === "#guided-workflow") {
          return {
            onRole: (_r, o) => {
              if (o?.name === "Submit verified transaction") {
                return {
                  onClick: async () => {
                    attemptCount++;
                    if (simulateBusinessError) {
                      p._emitResponse("http://127.0.0.1:3219/api/workflows", "POST", 409, {
                        state: "REJECTED",
                        message: "This claim is not awaiting processing.",
                      });
                      return;
                    }
                    if (attemptCount === 1) {
                      lsMap.set(
                        "fabric-workflow-action-v2:[\"insurance-dev-lite-190\",\"p1\",\"insurer-admin\"]",
                        JSON.stringify({ requestId: "req-mem-1", command: { operation: "startClaimProcessing" }, state: "REJECTED" }),
                      );
                      p._emitResponse("http://127.0.0.1:3219/api/workflows", "POST", 409, {
                        state: "REJECTED",
                        message: "Source publication needs at least 700 MB available on the host.",
                      });
                    } else {
                      lsMap.clear();
                      p._emitResponse("http://127.0.0.1:3219/api/workflows", "POST", 200, {
                        state: "COMMITTED",
                        result: { id: "orc-ok", status: "PENDING" },
                      });
                    }
                  },
                };
              }
              return { visible: true };
            },
          };
        }
        return { visible: true };
      },
    },
  });

  const ok = await startClaimProcessingUI(page, "clm-mem-1", "fast");
  assert.equal(ok.id, "orc-ok");
  assert.equal(attemptCount, 2);
  assert.equal(clearCount, 1);

  simulateBusinessError = true;
  attemptCount = 0;
  clearCount = 0;
  await assert.rejects(() => startClaimProcessingUI(page, "clm-mem-2", "fast"), /not awaiting processing/);
  assert.equal(attemptCount, 1, "Must NEVER retry non-memory business rejection");
});

test("walkthrough CLI & status parser handle standard vs low-memory profiles cleanly", () => {
  const def = parseCliArgs(["--profile=rehearsal"]);
  assert.equal(def.memoryProfile.id, "standard");
  assert.equal(def.memoryProfile.writeMemoryFloorMiB, 700);

  const lowEq = parseCliArgs(["--profile=rehearsal", "--memory-profile=low-memory"]);
  assert.equal(lowEq.memoryProfile.id, "low-memory");
  assert.equal(lowEq.memoryProfile.writeMemoryFloorMiB, 600);

  const lowPs = parseCliArgs(["--profile=rehearsal", "--memory-profile", "LowMemory"]);
  assert.equal(lowPs.memoryProfile.id, "low-memory");

  for (const invalid of ["500", "off", "disabled"]) {
    assert.throws(() => parseCliArgs(["--memory-profile", invalid]), /Invalid memory profile/);
  }

  const parsedNew = parseR2StatusOutput([
    "Status              : HEALTHY",
    "ChaincodeVersion    : 1.11.0-ml",
    "LedgerSequence      : 6",
    "MemoryProfile       : low-memory",
    "MemoryProfileSync   : OK",
    "AvailableMemoryMiB  : 640",
    "BusinessWriteFloorMiB : 600",
    "BusinessMemoryReady : True",
  ].join("\n"));
  assert.equal(parsedNew.memoryProfile, "low-memory");
  assert.equal(parsedNew.memoryProfileSync, "OK");
  assert.equal(parsedNew.availableMemoryMb, 640);
  assert.equal(parsedNew.businessWriteFloorMb, 600);
  assert.equal(parsedNew.businessMemoryReady, true);

  const parsedLegacy = parseR2StatusOutput([
    "Status : HEALTHY",
    "AvailableMemoryMB : 750",
    "BusinessMemoryReady : True",
  ].join("\n"));
  assert.equal(parsedLegacy.availableMemoryMb, 750);
  assert.equal(parsedLegacy.memoryProfile, "standard");
});

test("seg01 and seg02 detect memory-profile drift between walkthrough and running R2 stack", async () => {
  const lowProfile = parseCliArgs(["--memory-profile=low-memory"]).memoryProfile;
  assert.doesNotThrow(() =>
    assertStatusMatchesMemoryProfile({
      status: "HEALTHY",
      memoryProfile: "low-memory",
      businessWriteFloorMb: 600,
      memoryProfileSync: "OK",
      businessMemoryReady: true,
      availableMemoryMb: 650,
    }, lowProfile)
  );

  assert.throws(
    () => assertStatusMatchesMemoryProfile({
      status: "HEALTHY",
      memoryProfile: "standard",
      businessWriteFloorMb: 700,
      memoryProfileSync: "OK",
      businessMemoryReady: true,
      availableMemoryMb: 650,
    }, lowProfile),
    /Memory profile mismatch/
  );

  assert.throws(
    () => assertStatusMatchesMemoryProfile({
      status: "HEALTHY",
      memoryProfile: "low-memory",
      businessWriteFloorMb: 600,
      memoryProfileSync: "MISMATCH(oracle1=standard)",
      businessMemoryReady: true,
      availableMemoryMb: 650,
    }, lowProfile),
    /memory-profile drift/
  );

  const mismatchedTerminal = {
    checkR2Status: async () => ({
      status: "HEALTHY",
      timingProfile: "DEMO",
      memoryProfile: "standard",
      businessWriteFloorMb: 700,
      memoryProfileSync: "OK",
      businessMemoryReady: true,
      availableMemoryMb: 850,
      workers: ["oracle1", "oracle2", "oracle3"],
      adapters: ["S-A", "S-B", "S-C", "S-D"],
    }),
  };
  await assert.rejects(
    waitForPostStage0Healthy(mismatchedTerminal, null, {
      maxAttempts: 2,
      pollIntervalMs: 1,
      expectedMemoryProfile: lowProfile,
    }),
    /Post-Stage-0 restart memory profile mismatch/,
  );

  const matchingTerminal = {
    checkR2Status: async () => ({
      status: "HEALTHY",
      timingProfile: "DEMO",
      memoryProfile: "low-memory",
      businessWriteFloorMb: 600,
      memoryProfileSync: "OK",
      businessMemoryReady: true,
      availableMemoryMb: 850,
      workers: ["oracle1", "oracle2", "oracle3"],
      adapters: ["S-A", "S-B", "S-C", "S-D"],
    }),
  };
  const status = await waitForPostStage0Healthy(matchingTerminal, null, {
    maxAttempts: 2,
    pollIntervalMs: 1,
    expectedMemoryProfile: lowProfile,
  });
  assert.equal(status.memoryProfile, "low-memory");
});

test("CheckpointStore persists memoryProfile and enforces safe resume checks", () => {
  const tmpRoot = mkdtempSync(path.join(os.tmpdir(), "bi-wt-mem-ckpt-"));
  try {
    const store = new CheckpointStore(
      tmpRoot,
      CheckpointStore.createInitial({
        profile: "rehearsal",
        pace: "fast",
        mode: "full",
        serviceDate: "2026-12-12",
        runId: "run-mem-test",
        rehearsalTag: "rtest",
        restartAfterOnboarding: false,
        memoryProfile: "low-memory",
        writeMemoryFloorMiB: 600,
      }),
    );
    assert.equal(store.state.memoryProfile, "low-memory");
    assert.equal(store.state.writeMemoryFloorMiB, 600);

    const reopened = new CheckpointStore(tmpRoot);
    assert.equal(reopened.state.memoryProfile, "low-memory");
    assert.equal(reopened.state.writeMemoryFloorMiB, 600);
  } finally {
    rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("isTransientMemoryFloorRejection and waitForWriteMemory enforce MiB floor, headroom, and abort", async () => {
  assert.equal(isTransientMemoryFloorRejection(409, {
    state: "REJECTED",
    message: "Medical source publisher (v3): Host available memory 599 MiB is below the 600 MiB business-write floor [pre-call] (profile: low-memory).",
  }), true);
  assert.equal(isTransientMemoryFloorRejection(409, {
    state: "REJECTED",
    message: "This claim is not awaiting processing.",
  }), false);

  const samples = [580, 599, 665];
  const waitedMiB = await waitForWriteMemory(
    null,
    () => (samples.shift() ?? 665) * 1024 * 1024,
    async () => {},
    { memoryProfile: "low-memory", label: "seg-test", component: "Test" },
  );
  assert.equal(waitedMiB, 665);

  const ac = new AbortController();
  ac.abort();
  await assert.rejects(
    waitForWriteMemory(
      ac.signal,
      () => 500 * 1024 * 1024,
      async () => {},
      { memoryProfile: "low-memory", label: "seg-abort", component: "Test" },
    ),
    { name: "AbortError" }
  );
});

test("MemoryTelemetry records samples, thresholds, waits, refusals, JSON report, and recording-index section", () => {
  const tmpDir = mkdtempSync(path.join(os.tmpdir(), "bi-wt-telemetry-"));
  try {
    let clock = 10_000;
    const readings = [950, 680, 580, 620, 740];
    const telemetry = new MemoryTelemetry({
      runDir: tmpDir,
      memoryProfile: "low-memory",
      availableMemory: () => (readings.shift() ?? 740) * 1024 * 1024,
      now: () => {
        const current = clock;
        clock += 5_000;
        return current;
      },
    });
    telemetry.setSegment("seg03-s1");
    telemetry.recordSample();
    telemetry.recordSample();
    telemetry.setSegment("seg06-s3");
    telemetry.recordSample();
    telemetry.recordWait({
      component: "Workflow:startClaimProcessing",
      label: "startClaimProcessing",
      waitedMs: 1200,
      initialMiB: 590,
      finalMiB: 665,
      requiredMiB: 600,
    });
    telemetry.recordRefusal({
      component: "Oracle",
      availableMiB: 580,
      requiredMiB: 600,
      detail: "MEMORY_GUARD",
      retried: true,
    });
    telemetry.recordFailure({ segmentId: "seg06-s3", component: "seg06-s3", message: "ORACLE_MEMORY_FLOOR at 580 MiB" });
    telemetry.recordSample();
    telemetry.recordSample();
    telemetry.stop();

    const jsonPath = telemetry.writeReport();
    assert.equal(existsSync(jsonPath), true);
    const report = JSON.parse(readFileSync(jsonPath, "utf8"));
    assert.equal(report.memoryProfile.id, "low-memory");
    assert.equal(report.memoryProfile.writeMemoryFloorMiB, 600);
    assert.equal(report.global.minAvailableMiB, 580);
    assert.equal(report.global.maxAvailableMiB, 950);
    assert.ok(report.global.timeBelow700MiBMs > 0);
    assert.ok(report.global.timeBelow600MiBMs > 0);
    assert.equal(report.global.memoryWaitCount, 1);
    assert.equal(report.global.memoryRefusalCount, 1);
    assert.equal(report.global.memoryRetryCount, 1);
    assert.equal(report.global.serviceMemoryFailures, 1);
    assert.ok(report.global.lowMemoryPressureEvents >= 1);
    assert.ok(report.perSegment["seg03-s1"]);
    assert.ok(report.perSegment["seg06-s3"]);

    const ckpt = new CheckpointStore(
      tmpDir,
      CheckpointStore.createInitial({
        profile: "rehearsal",
        pace: "fast",
        mode: "full",
        serviceDate: "2026-12-12",
        runId: "run-telemetry-report",
        rehearsalTag: "rtel",
        restartAfterOnboarding: false,
        memoryProfile: "low-memory",
        writeMemoryFloorMiB: 600,
      }),
    );
    ckpt.state.telemetrySummary = {
      memoryProfile: report.memoryProfile,
      global: report.global,
      perSegment: report.perSegment,
    };
    const collector = new EvidenceCollector({ runDir: tmpDir, checkpoint: ckpt });
    collector.writeReports();
    const indexMd = readFileSync(path.join(tmpDir, "recording-index.md"), "utf8");
    assert.match(indexMd, /## Memory Telemetry Summary/);
    assert.match(indexMd, /low-memory`? \(600 MiB business-write floor\)/);
    assert.match(indexMd, /Time Below 700 MiB/);
    assert.match(indexMd, /Time Below 600 MiB/);
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("parseCliArgs supports validation mode, defaults presentation pace, and handles choreography flags", () => {
  const valOpts = parseCliArgs(["--mode=validation"]);
  assert.equal(valOpts.mode, "validation");
  assert.equal(valOpts.profile, "rehearsal");
  assert.equal(valOpts.pace, "presentation");
  assert.equal(valOpts.choreography.enabled, true);
  assert.equal(valOpts.choreography.showCursor, true);
  assert.equal(valOpts.choreography.showOverlay, true);
  assert.equal(valOpts.choreography.terminalWindow, true);

  assert.throws(
    () => parseCliArgs(["--mode=validation", "--profile=presentation"]),
    /synthetic rehearsal identities/i,
  );

  const offOpts = parseCliArgs(["--profile=presentation", "--no-choreography"]);
  assert.equal(offOpts.choreography.enabled, false);
  assert.equal(offOpts.choreography.showCursor, false);
  assert.equal(offOpts.choreography.showOverlay, false);
  assert.equal(offOpts.choreography.terminalWindow, false);

  const partialOpts = parseCliArgs(["--profile=presentation", "--no-overlay", "--no-terminal-window"]);
  assert.equal(partialOpts.choreography.enabled, true);
  assert.equal(partialOpts.choreography.showCursor, true);
  assert.equal(partialOpts.choreography.showOverlay, false);
  assert.equal(partialOpts.choreography.terminalWindow, false);

  const selectedVal = selectSegmentsToRun(valOpts, null).map((s) => s.id);
  assert.deepEqual(selectedVal, VALIDATION_SEGMENT_ORDER);
});

test("Semantic pacing, cursor travel clamping, and deadline turbo collapse obey presentation bounds", () => {
  const pres = PACE_PROFILES.presentation;
  assert.ok(pres.cursorMinMs >= 400 && pres.cursorMaxMs <= 800);
  assert.ok(pres.preClickPauseMs >= 500 && pres.preClickPauseMs <= 800);
  assert.ok(pres.betweenFieldsMs >= 400 && pres.betweenFieldsMs <= 700);
  assert.ok(pres.afterScrollMs >= 800 && pres.afterScrollMs <= 1200);
  assert.ok(pres.afterOcrMs >= 8000 && pres.afterOcrMs <= 10000);
  assert.ok(pres.afterOracleDecisionMs >= 6000 && pres.afterOracleDecisionMs <= 8000);
  assert.ok(pres.afterProofMs >= 7000 && pres.afterProofMs <= 10000);

  assert.equal(computeCursorTravelMs(0, "presentation"), 400);
  assert.equal(computeCursorTravelMs(4000, "presentation"), 800);
  assert.equal(computeCursorTravelMs(600, "turbo"), 0);
  assert.equal(PACE_PROFILES.turbo.preClickPauseMs, 0);
  assert.equal(PACE_PROFILES.turbo.afterScrollMs, 0);

  const choreo = new ChoreographyController({ enabled: true, showCursor: true, showOverlay: true, basePace: "presentation" });
  assert.equal(choreo.resolveInteractionSpeed("presentation", { workflowKey: "stageA" }), "presentation");
  choreo.markWorkflowSeen("stageA");
  assert.equal(choreo.resolveInteractionSpeed("presentation", { workflowKey: "stageA" }), "brisk");
  const tightIso = new Date(Date.now() + 30_000).toISOString();
  assert.equal(choreo.resolveInteractionSpeed("presentation", { workflowKey: "stageA", deadlineIso: tightIso }), "turbo");
  assert.equal(choreo.markRoleVisited("insurer"), true);
  assert.equal(choreo.markRoleVisited("insurer"), false);
});

test("Overlay collision avoidance, privacy redaction, and genuine Oracle wait formatting behave safely", () => {
  const clean = sanitizeOverlayText("Uploading for user@example.com with passphrase=topsecret hash 0x0123456789abcdef0123456789abcdef");
  assert.ok(!clean.includes("user@example.com"));
  assert.ok(!clean.includes("topsecret"));
  assert.match(clean, /\[protected-email\]/);

  const bottomRightFree = chooseOverlayCorner({ x: 80, y: 140, width: 320, height: 220 }, { width: 1440, height: 860 });
  assert.deepEqual(bottomRightFree, { corner: "bottom-right", dimmed: false });

  const collidesBottomRight = chooseOverlayCorner({ x: 1020, y: 680, width: 340, height: 150 }, { width: 1440, height: 860 });
  assert.equal(collidesBottomRight.corner, "bottom-left");
  assert.equal(collidesBottomRight.dimmed, false);

  const coversAll = chooseOverlayCorner({ x: 0, y: 0, width: 1440, height: 860 }, { width: 1440, height: 860 });
  assert.equal(coversAll.dimmed, true);

  assert.equal(formatElapsedMMSS(14_900), "00:14");
  assert.equal(
    formatOracleWaitDetail({ evidenceRound: 1, status: "PENDING", commitCount: 2, totalOracles: 3, revealCount: 1, requiredQuorum: 2 }),
    "Round 1 · Status: PENDING · Commits 2/3 · Reveals 1/2",
  );
  assert.equal(formatOracleWaitDetail(null), "Awaiting independent Oracle responses");

  const termSafe = sanitizeTerminalText("Email user@example.com otp=123456 recoverySecret=abc");
  assert.ok(!termSafe.includes("user@example.com"));
  assert.ok(!termSafe.includes("123456"));
  assert.ok(!termSafe.includes("=abc"));
});

test("Mocked choreography helpers frame elements, animate cursor/ripple, skip redundant scroll, and abort cleanly", async () => {
  const calls = [];
  let scrolled = 0;
  let currentY = 220; // Already comfortably inside [94, 816]

  const fakePage = {
    viewportSize: () => ({ width: 1440, height: 860 }),
    evaluate: async (fn, arg) => {
      calls.push({ arg });
    },
    on: () => {},
  };
  const fakeLocator = {
    boundingBox: async () => ({ x: 400, y: currentY, width: 240, height: 44 }),
    evaluate: async () => {
      scrolled++;
    },
    scrollIntoViewIfNeeded: async () => {
      scrolled++;
    },
    waitFor: async () => {},
    click: async () => {
      calls.push({ clicked: true });
    },
    fill: async () => {},
    pressSequentially: async (val) => {
      calls.push({ typed: val });
    },
  };

  const choreo = new ChoreographyController({ enabled: true, showCursor: true, showOverlay: true, basePace: "brisk" });
  // Already visible -> should skip redundant scroll
  await frameElement(fakePage, fakeLocator, { speedKey: "brisk", choreography: choreo });
  assert.equal(scrolled, 0);

  // Off-screen -> must scroll cleanly
  currentY = 820;
  await frameElement(fakePage, fakeLocator, { speedKey: "brisk", choreography: choreo });
  assert.equal(scrolled, 1);

  currentY = 220;
  await presentClick(fakePage, fakeLocator, { speedKey: "turbo", choreography: choreo });
  assert.ok(calls.some((c) => c.clicked === true));

  await presentType(fakePage, fakeLocator, "DIAG-01", { speedKey: "brisk", choreography: choreo });
  assert.ok(calls.some((c) => c.typed === "DIAG-01"));

  await presentFrameResult(fakePage, fakeLocator, { speedKey: "turbo", pauseKind: "afterActionMs", choreography: choreo });

  const ac = new AbortController();
  ac.abort();
  await assert.rejects(
    presentClick(fakePage, fakeLocator, { speedKey: "brisk", choreography: choreo, signal: ac.signal }),
    { name: "AbortError" },
  );
});

test("TerminalRunner feeds mocked presentation terminal without spawning external console", async () => {
  const tmpDir = mkdtempSync(path.join(os.tmpdir(), "bi-wt-term-"));
  const events = [];
  const mockPresenter = {
    writeBanner: async (title, subtitle) => events.push({ kind: "banner", title, subtitle }),
    writeCommand: async (text) => events.push({ kind: "command", text }),
    writeChunk: (stream, text) => events.push({ kind: stream, text }),
    writeResult: (code, durationMs) => events.push({ kind: "result", code, durationMs }),
    close: async () => events.push({ kind: "close" }),
  };
  try {
    const term = new TerminalRunner({ runDir: tmpDir, presenter: mockPresenter, foregroundSwitch: false });
    await term.banner("Verify step", "Read-only check", { showTerminal: true });
    const res = await term.runCommand("node", ["-e", "console.log('ok-42')"], {
      label: "Echo ok-42",
      logName: "echo-ok",
    });
    assert.equal(res.code, 0);
    assert.match(res.stdout, /ok-42/);
    await term.closePresenter();
    assert.ok(events.some((e) => e.kind === "banner" && e.title === "Verify step"));
    assert.ok(events.some((e) => e.kind === "command" && e.text.includes("ok-42")));
    assert.ok(events.some((e) => e.kind === "stdout" && e.text.includes("ok-42")));
    assert.ok(events.some((e) => e.kind === "result" && e.code === 0));
    assert.ok(events.some((e) => e.kind === "close"));
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("Validation checkpoint persists scope, resumes only unfinished validation segments, enforces single-customer onboarding, and blocks scenario expansion", () => {
  const tmpDir = mkdtempSync(path.join(os.tmpdir(), "bi-wt-val-resume-"));
  try {
    const valOpts = parseCliArgs(["--mode=validation", "--memory-profile=low-memory", "--no-overlay"]);
    const initial = CheckpointStore.createInitial({
      profile: valOpts.profile,
      pace: valOpts.pace,
      mode: valOpts.mode,
      executionScope: "validation",
      plannedSegments: VALIDATION_SEGMENT_ORDER,
      choreography: valOpts.choreography,
      serviceDate: "2026-12-13",
      runId: "val-run-01",
      rehearsalTag: "rval01",
      memoryProfile: "low-memory",
      writeMemoryFloorMiB: 600,
      restartAfterOnboarding: true,
    });
    const ckpt = new CheckpointStore(tmpDir, initial);
    assert.equal(ckpt.state.executionScope, "validation");
    assert.deepEqual(ckpt.state.plannedSegments, [...VALIDATION_SEGMENT_ORDER]);
    assert.equal(ckpt.state.pace, "presentation");
    assert.equal(ckpt.state.choreography.showOverlay, false);

    // Interruption during seg02-onboarding (seg01 completed, seg02 failed)
    ckpt.markSegmentComplete("seg01-health", { summary: "ok" });
    ckpt.markSegmentFailed("seg02-onboarding", new Error("interrupted onboarding"));
    const resumedAtOnboarding = parseCliArgs(["--mode=resume", "--run-id=val-run-01"]);
    assert.equal(isValidationScope(resumedAtOnboarding, ckpt), true);
    assert.equal(isValidationOnboarding(resumedAtOnboarding, ckpt), true);
    assert.deepEqual(resolveScopeSegmentOrder(resumedAtOnboarding, ckpt), [...VALIDATION_SEGMENT_ORDER]);
    assert.deepEqual(
      selectSegmentsToRun(resumedAtOnboarding, ckpt).map((s) => s.id),
      ["seg02-onboarding", "seg03-s1-auto-payout", "seg13-dossier-tamper"],
    );

    // Interruption during seg03-s1-auto-payout (seg01 & seg02 completed, seg03 failed)
    ckpt.markSegmentComplete("seg02-onboarding", { summary: "1 customer" });
    ckpt.markSegmentFailed("seg03-s1-auto-payout", new Error("interrupted S1"));
    assert.deepEqual(
      selectSegmentsToRun(resumedAtOnboarding, ckpt).map((s) => s.id),
      ["seg03-s1-auto-payout", "seg13-dossier-tamper"],
    );

    // Explicit scenario override within validation scope stays restricted to remaining validation segments
    const overrideValid = parseCliArgs(["--mode=resume", "--run-id=val-run-01", "--scenario=seg03-s1-auto-payout"]);
    assert.deepEqual(
      selectSegmentsToRun(overrideValid, ckpt).map((s) => s.id),
      ["seg03-s1-auto-payout", "seg13-dossier-tamper"],
    );

    // Explicit scenario override targeting non-validation segment must throw on both resume & scenario modes
    const overrideNonValResume = parseCliArgs(["--mode=resume", "--run-id=val-run-01", "--scenario=seg04-s2-timeout-reject"]);
    assert.throws(() => selectSegmentsToRun(overrideNonValResume, ckpt), /Cannot expand validation checkpoint/);

    const overrideNonValScenario = parseCliArgs(["--mode=scenario", "--run-id=val-run-01", "--scenario=seg12-supplementary"]);
    assert.throws(() => selectSegmentsToRun(overrideNonValScenario, ckpt), /Cannot expand validation checkpoint/);

    // Backward compatibility: legacy full checkpoint without executionScope/plannedSegments/choreography
    const legacyDir = mkdtempSync(path.join(os.tmpdir(), "bi-wt-legacy-full-"));
    try {
      const legacyState = CheckpointStore.createInitial({
        profile: "presentation",
        pace: "presentation",
        mode: "full",
        serviceDate: "2026-12-13",
        runId: "pres-legacy",
        rehearsalTag: "pleg",
        restartAfterOnboarding: true,
      });
      delete legacyState.executionScope;
      delete legacyState.plannedSegments;
      delete legacyState.choreography;
      const legacyCkpt = new CheckpointStore(legacyDir, legacyState);
      legacyCkpt.markSegmentComplete("seg01-health", { summary: "ok" });
      legacyCkpt.markSegmentComplete("seg02-onboarding", { summary: "ok" });
      const resumeLegacy = parseCliArgs(["--profile=presentation", "--mode=resume", "--run-id=pres-legacy"]);
      assert.equal(isValidationScope(resumeLegacy, legacyCkpt), false);
      assert.equal(isValidationOnboarding(resumeLegacy, legacyCkpt), false);
      assert.deepEqual(
        selectSegmentsToRun(resumeLegacy, legacyCkpt).map((s) => s.id),
        SEGMENT_ORDER.slice(2),
      );
    } finally {
      rmSync(legacyDir, { recursive: true, force: true });
    }
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("formatResumeCommand preserves pace, memory profile, and presentation choreography options", () => {
  const cmd1 = formatResumeCommand({
    profile: "rehearsal",
    pace: "presentation",
    memoryProfileId: "low-memory",
    runId: "val-01",
    choreography: {
      mode: "auto",
      enabled: true,
      showCursor: true,
      showOverlay: false,
      terminalWindow: false,
    },
    restartAfterOnboarding: false,
    noForegroundSwitch: false,
    recordVideo: false,
  });
  assert.equal(
    cmd1,
    "npm --prefix apps/web run demo:walkthrough -- --profile=rehearsal --pace=presentation --memory-profile=low-memory --no-overlay --no-terminal-window --restart-after-onboarding=false --mode=resume --run-id=val-01",
  );

  const cmd2 = formatResumeCommand({
    profile: "presentation",
    pace: "presentation",
    memoryProfileId: "standard",
    runId: "pres-01",
    choreography: { mode: "off", enabled: false, showCursor: false, showOverlay: false, terminalWindow: false },
  });
  assert.equal(
    cmd2,
    "npm --prefix apps/web run demo:walkthrough -- --profile=presentation --pace=presentation --no-choreography --mode=resume --run-id=pres-01",
  );
});

test("assertDhakaWindowAllowed rejects after-hours validation and Bank S-D payment runs across UTC/Dhaka date boundary", () => {
  const afterHoursClock = checkDhakaWindow(new Date("2026-12-12T18:35:00Z")); // 00:35 Asia/Dhaka on 2026-12-13 vs UTC 2026-12-12
  assert.equal(afterHoursClock.inWindow, false);
  assert.equal(afterHoursClock.dhakaDate, "2026-12-13");
  assert.equal(afterHoursClock.utcDate, "2026-12-12");

  const valAfterHours = parseCliArgs(["--mode=validation", "--allow-after-hours"]);
  assert.throws(
    () =>
      assertDhakaWindowAllowed({
        clock: afterHoursClock,
        opts: valAfterHours,
        selectedSegments: [{ id: "seg01-health" }, { id: "seg02-onboarding" }, { id: "seg03-s1-auto-payout" }, { id: "seg13-dossier-tamper" }],
        serviceDate: "2026-12-13",
      }),
    /--allow-after-hours cannot permit validation or Bank S-D payment-capable runs/i,
  );

  // Even resuming a validation checkpoint with --allow-after-hours is rejected when UTC/Dhaka dates differ
  const resumeValAfterHours = parseCliArgs(["--mode=resume", "--run-id=val-01", "--allow-after-hours"]);
  assert.throws(
    () =>
      assertDhakaWindowAllowed({
        clock: afterHoursClock,
        opts: resumeValAfterHours,
        checkpoint: { state: { executionScope: "validation" } },
        selectedSegments: [{ id: "seg13-dossier-tamper" }],
        serviceDate: "2026-12-13",
      }),
    /--allow-after-hours cannot permit validation/i,
  );

  // Explicit non-payment single-segment check remains permitted with --allow-after-hours
  const healthOnlyOpts = parseCliArgs(["--mode=scenario", "--scenario=seg01-health", "--allow-after-hours"]);
  assert.equal(
    assertDhakaWindowAllowed({
      clock: afterHoursClock,
      opts: healthOnlyOpts,
      selectedSegments: [{ id: "seg01-health" }],
      serviceDate: "2026-12-13",
    }).nonPaymentAfterHours,
    true,
  );
});

test("historical presentation is opt-in and survives checkpoint and resume formatting", () => {
  const args = ["--profile=presentation", "--pace=presentation", "--memory-profile=low-memory"];
  assert.equal(parseCliArgs(args).allowHistorical, false);
  assert.throws(() => parseCliArgs(["--profile=rehearsal", "--allow-historical"]), /full presentation/);
  const opts = parseCliArgs([...args, "--allow-historical"]);
  const state = CheckpointStore.createInitial({ ...opts, runId: "mixed-test" });
  assert.equal(state.allowHistorical, true);
  const cmd = formatResumeCommand({ ...state, memoryProfileId: "low-memory" });
  const resume = parseCliArgs(cmd.split(" -- ")[1].split(" "));
  assert.equal(resume.mode, "resume");
  assert.equal(resume.allowHistorical, true);
  assert.equal(resume.memoryProfile.id, "low-memory");
});

test("mixed presentation accepts projected OOD panels only with valid routes", () => {
  const plan = buildWalkthroughPlan({ profile: "presentation", serviceDate: "2026-12-13", runId: "mixed" });
  const rows = ["S1_clean_auto_payout", "S2_unpaid_timeout", "S5_ml_high_risk", "S8_audit_sampling"]
    .map(id => ({ id, ood: true, round1: "PANEL_REVIEW" }));
  const report = { rows, s1Go: false, s5Go: false };
  assert.throws(() => verifyPresentationRoutes(plan, report), /no verified fixture/);
  plan.allowHistorical = true;
  verifyPresentationRoutes(plan, report);
  for (const row of rows) {
    assert.throws(() => verifyPresentationRoutes(plan, { ...report, rows: rows.filter(r => r !== row) }));
    assert.throws(() => verifyPresentationRoutes(plan, { ...report, rows: rows.map(r =>
      r === row ? { ...r, round1: "UNKNOWN" } : r) }));
  }
});

test("defence only runs one live claim and resumes inside its six stages", () => {
  const opts = parseCliArgs(["--profile=presentation", "--mode=defence", "--memory-profile=low-memory"]);
  assert.equal(opts.pace, "presentation");
  assert.equal(opts.allowHistorical, true);
  assert.throws(() => parseCliArgs(["--profile=rehearsal", "--mode=defence"]));
  const order = ["seg01-health", "seg02-onboarding", "seg03-s1-auto-payout",
    "defence-outcomes", "seg13-dossier-tamper", "seg14-final-health"];
  assert.deepEqual(selectSegmentsToRun(opts, null).map(s => s.id), order);
  const state = CheckpointStore.createInitial({ ...opts, executionScope: "defence", plannedSegments: order });
  state.segments[order[0]] = { status: "completed" };
  const resume = { mode: "resume" };
  assert.deepEqual(selectSegmentsToRun(resume, { state }).map(s => s.id), order.slice(1));
  assert.throws(() => selectSegmentsToRun({ ...resume, scenario: SEGMENT_ORDER[5] }, { state }));
  assert.equal(selectSegmentsToRun({ mode: "full" }, null).length, 14);
  verifyPresentationRoutes({ defence: true }, { rows: [{ id: "S1_clean_auto_payout", round1: "PANEL_REVIEW" }] });
  assert.throws(() => verifyPresentationRoutes({ defence: true }, { rows: [] }));
});

test("defence always restores workers and avoids a second outage on recovery", async () => {
  const { withDefenceQuorum } = await import("../segments/seg03-s1-auto-payout.mjs");
  const calls = [];
  const S1 = {};
  const ctx = { plan: { defence: true }, speed: "fast",
    checkpoint: { state: { scenarios: { S1 } }, recordScenario: (_, patch) => Object.assign(S1, patch) },
    terminal: { banner: async () => {}, ensureWorkerTopology: async nums => calls.push(nums),
      restoreAllWorkersVerified: async () => calls.push("restored") } };
  await assert.rejects(withDefenceQuorum(ctx, async () => { throw new Error("interrupted"); }), /interrupted/);
  await withDefenceQuorum(ctx, async () => calls.push("resumed"));
  assert.deepEqual(calls, [[1, 2], "restored", "resumed"]);
});

test("defence requires proof of a sealed evidence rejection", () => {
  const claim = { id: HISTORICAL_EXAMPLES.rejection.claimId, status: "REJECTED" };
  const record = { channel: "insurance-dev-lite-190", sections: { claim,
    reviewRounds: [{ claimId: claim.id, status: claim.status, commitmentsCast: 4 }],
    auditorDecisions: [{ reasonCode: "INSUFFICIENT_REQUIRED_EVIDENCE" }] } };
  assert.equal(verifyHistoricalReadback("rejection", record).decision, "REJECTED");
  record.sections.auditorDecisions = [];
  assert.throws(() => verifyHistoricalReadback("rejection", record));
});
