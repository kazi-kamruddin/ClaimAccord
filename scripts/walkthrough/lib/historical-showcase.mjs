import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { STAFF_ACCOUNTS } from "./config.mjs";
import { presentClick, presentFrameResult } from "./choreography.mjs";
import { pause } from "./pacing.mjs";
import { getActiveWalkthroughChoreography, loadMedicalCaseUI, signInStaffUI } from "./ui-actions.mjs";

export const HISTORICAL_EXAMPLES = Object.freeze({
  rejection: Object.freeze({
    key: "rejection",
    claimId: "medical-efabb649-c290-49c5-9fdb-b2e3ae8de728",
    title: "Auditor rejection for insufficient evidence",
    description: "The panel rejected the claim because the required evidence was insufficient.",
  }),
  panel: Object.freeze({
    key: "panel",
    claimId: "medical-e9e163cf-7503-424d-ae5a-52c07499ebe1",
    title: "Sealed auditor approval and bank settlement",
    description: "The panel approved a referred claim that the bank subsequently settled.",
  }),
  automatic: Object.freeze({
    key: "automatic",
    claimId: "medical-1cc852c6-5045-46d0-80ad-ecec06375ac3",
    title: "Automatic Two-Round Oracle Consensus + Bank S-D Settlement",
    description:
      "Historical retained demo claim: E4 requested Bank S-D evidence in Round 1, confirmed PASS payment in Round 2 (oodFlag=0), issued AUTO_APPROVE, and settled via Bank transfer.",
  }),
  timeout: Object.freeze({
    key: "timeout",
    claimId: "medical-515bad74-4134-4a28-97c4-11dc327776e4",
    title: "Genuine 180s Bank S-D Payment Evidence Timeout",
    description:
      "Historical retained demo claim: Round 1 requested payment evidence (REQUEST_EVIDENCE), Round 2 expired with finalizationCode=TIMEOUT on missing Bank S-D confirmation, and was later resolved through panel review.",
  }),
  duplicate: Object.freeze({
    key: "duplicate",
    claimId: "CLM-2026-SESSION-A-K2",
    title: "Duplicate Screening Overriding Oracle AUTO_APPROVE",
    description:
      "Historical retained demo claim (v2 Oracle protocol): Oracle returned AUTO_APPROVE, and on-chain medicalDuplicateReview overrode automatic settlement to MEDICAL_REVIEW_REQUIRED.",
  }),
  audit: Object.freeze({
    key: "audit",
    claimId: "CLM-2026-SESSION-A-AUDIT",
    title: "Audit Sampling Period, 2/3 Seed Default & Governed Review Referral",
    description:
      "Historical retained demo claim (v2 Oracle protocol): 3-org seed commit period with 2 of 3 reveals produced AUDIT_SEED_DEFAULTED and selected the held claim for governed auditor review.",
  }),
});

export function verifyHistoricalReadback(key, readback) {
  const spec = HISTORICAL_EXAMPLES[key];
  if (!spec) {
    throw new Error(`Unknown historical example key: ${key}`);
  }
  assert.equal(readback?.channel, "insurance-dev-lite-190", `Expected channel insurance-dev-lite-190 for ${key}`);
  const { sections, blockHeight } = readback;
  const claim = sections?.claim;
  const requests = sections?.oracleRequests ?? [];
  const auditSampling = sections?.auditSampling ?? [];

  assert.ok(claim, `Missing claim in peer readback for historical "${key}"`);
  assert.equal(claim.id, spec.claimId, `Claim ID mismatch for historical "${key}"`);

  const requested = requests.find((r) => r.decision === "REQUEST_EVIDENCE" && r.evidenceRound === 1);
  const approved = requests.find((r) => r.decision === "AUTO_APPROVE");

  if (key === "automatic") {
    assert.equal(claim.status, "SETTLED");
    assert.ok(requested, "Missing Round 1 REQUEST_EVIDENCE in historical automatic readback");
    assert.ok(
      approved && approved.claimVersion === requested.claimVersion && approved.evidenceRound === 2,
      "Missing Round 2 AUTO_APPROVE in historical automatic readback",
    );
    const facts = JSON.parse(approved.factVectorJSON);
    assert.equal(facts.facts?.paymentOccurred?.status, "PASS");
    assert.equal(Number(facts.oodFlag), 0);
    return { claim, blockHeight, decision: approved.decision, periodId: null };
  }

  if (key === "timeout") {
    assert.ok(requested, "Missing Round 1 REQUEST_EVIDENCE in historical timeout readback");
    assert.ok(
      requests.some(
        (r) => r.finalizationCode === "TIMEOUT" && r.evidenceRound === 2 && r.claimVersion === requested.claimVersion,
      ),
      "Missing Round 2 TIMEOUT Oracle request in historical timeout readback",
    );
    assert.equal(claim.status, "SETTLED");
    return { claim, blockHeight, decision: "TIMEOUT", periodId: null };
  }

  if (key === "duplicate") {
    assert.ok(approved, "Missing AUTO_APPROVE in historical duplicate readback");
    assert.ok(claim.medicalDuplicateReview, "Missing medicalDuplicateReview in historical duplicate readback");
    assert.equal(claim.status, "MEDICAL_REVIEW_REQUIRED");
    return { claim, blockHeight, decision: approved.decision, periodId: null };
  }

  if (key === "rejection" || key === "panel") {
    const rejected = key === "rejection";
    const decision = rejected ? "REJECTED" : "APPROVED";
    assert.equal(claim.status, rejected ? "REJECTED" : "SETTLED");
    assert.ok(sections.reviewRounds?.some(r => r.claimId === claim.id && r.status === decision && r.commitmentsCast > 0));
    if (rejected) assert.ok(sections.auditorDecisions?.some(d => d.reasonCode === "INSUFFICIENT_REQUIRED_EVIDENCE"));
    return { claim, blockHeight, decision, periodId: null };
  }

  // key === "audit"
  const sample = auditSampling.find(
    (s) => s.selection?.claimId === spec.claimId && s.selection?.selected && s.selection?.status === "AUDIT_SEED_DEFAULTED",
  );
  assert.ok(sample, "Missing AUDIT_SEED_DEFAULTED sample in historical audit readback");
  assert.equal(sample.period?.shares?.length, 3);
  assert.equal(sample.period.shares.filter((s) => s.share).length, 2);
  return { claim, blockHeight, decision: claim.status, periodId: sample.period.id };
}

function writeHistoricalMarkdown(outDir, demonstrations) {
  const lines = [
    "# Historical Cases from the Retained Demo Ledger (Integrated In-Walkthrough)",
    "",
    "These are **read-only historical retained-ledger demonstrations**. They do not count as newly submitted transactions in this run.",
    "",
  ];
  for (const [key, item] of Object.entries(demonstrations)) {
    const spec = HISTORICAL_EXAMPLES[key];
    lines.push(`## ${key} — ${spec?.title ?? key}`);
    lines.push("");
    lines.push(spec?.description ?? "");
    lines.push("");
    lines.push(`- **Claim:** \`${item.claimId}\``);
    lines.push(`- **Block Height:** ${item.blockHeight}`);
    lines.push(`- **Captured in Segment:** \`${item.segmentId}\``);
    if (item.periodId) lines.push(`- **Audit Period:** \`${item.periodId}\``);
    if (item.screenshot) lines.push(`- **Screenshot:** \`${path.basename(item.screenshot)}\``);
    lines.push("");
  }
  writeFileSync(path.join(outDir, "examples.md"), `${lines.join("\n")}\n`, "utf8");
}

export async function demonstrateHistoricalExample(ctx, key, { segmentId, screenshotPrefix } = {}) {
  const { checkpoint, browser, evidence, terminal, speed, signal } = ctx;
  const choreography = ctx.choreography ?? getActiveWalkthroughChoreography();
  const spec = HISTORICAL_EXAMPLES[key];
  if (!spec) {
    throw new Error(`Unknown historical example key: ${key}`);
  }

  const runDir = checkpoint?.runDir ?? terminal?.logsDir?.replace(/[\\/]logs$/, "") ?? ".";
  const outDir = path.join(runDir, "historical");
  mkdirSync(outDir, { recursive: true });

  await terminal.banner(
    `[HISTORICAL — READ-ONLY RETAINED LEDGER] ${spec.title}`,
    `Claim: ${spec.claimId} (not a new transaction; existing retained Fabric state)`,
    { showTerminal: true },
  );

  // A resumed segment needs fresh proof. The exporter deliberately refuses overwrites.
  let readbackPath = path.join(outDir, `${key}-peer.json`);
  if (existsSync(readbackPath)) readbackPath = path.join(outDir, `${key}-peer-${Date.now()}.json`);
  await terminal.exportReadback(spec.claimId, readbackPath);
  const readback = JSON.parse(readFileSync(readbackPath, "utf8"));
  const verified = verifyHistoricalReadback(key, readback);

  if (key === "automatic" || key === "timeout") {
    await terminal.inspectOracleProof(readbackPath, `historical-${key}`);
  } else {
    const summaryPayload = {
      historicalReadOnly: true,
      key,
      claimId: spec.claimId,
      channel: readback.channel,
      blockHeight: verified.blockHeight,
      claimStatus: verified.claim.status,
      decision: verified.decision,
      ...(verified.claim.medicalDuplicateReview ? { medicalDuplicateReview: verified.claim.medicalDuplicateReview } : {}),
      ...(verified.periodId ? { auditPeriodId: verified.periodId, auditStatus: "AUDIT_SEED_DEFAULTED" } : {}),
    };
    const formatted = JSON.stringify(summaryPayload, null, 2);
    console.log(`[HISTORICAL — READ-ONLY] Verified peer readback:\n${formatted}`);
    await terminal.writePresenterOutput?.(`[HISTORICAL — READ-ONLY] Verified Peer Readback (${spec.claimId})`, formatted);
  }
  await pause(speed, "afterProofMs", signal);

  const insurerPage = await browser.getRolePage("insurer", {
    expectedWorkspace: "insurer",
    expectedIdentity: STAFF_ACCOUNTS.insurer.displayName,
    authenticateFn: (p) => signInStaffUI(p, "insurer", speed, signal),
  });
  await choreography?.setStage(insurerPage, {
    scenario: spec.title,
    role: "Insurer Administrator",
    action: spec.title,
    progress: "Read-Only Reference",
    historical: true,
  });

  const view = await loadMedicalCaseUI(insurerPage, "claims", spec.claimId, speed, signal);
  if (view.claim?.id !== spec.claimId) {
    throw new Error(`Historical UI readback returned claim ${view.claim?.id}, expected ${spec.claimId}`);
  }

  const reviewCard = insurerPage.locator("#medical-review");
  await presentFrameResult(insurerPage, reviewCard, {
    speedKey: speed,
    pauseKind: "afterProofMs",
    signal,
    choreography,
  });

  const prefix = screenshotPrefix || key;
  const mainShot = await evidence.captureScreenshot(insurerPage, segmentId || key, `${prefix}-historical-${key}`);

  let periodShot = null;
  if (key === "audit" && verified.periodId) {
    const periodCard = insurerPage.locator("details.auditPeriodCard");
    if ((await periodCard.getAttribute("open")) === null) {
      await presentClick(insurerPage, periodCard.locator("summary"), {
        speedKey: speed,
        signal,
        choreography,
      });
    }
    await periodCard.getByLabel("Audit period ID", { exact: true }).fill(verified.periodId);
    const respPromise = insurerPage.waitForResponse(
      (r) => r.url().includes("/api/medical/audit-period?") && r.request().method() === "GET",
    );
    await presentClick(insurerPage, periodCard.getByRole("button", { name: "Read period", exact: true }), {
      speedKey: speed,
      signal,
      choreography,
    });
    const resp = await respPromise;
    const result = await resp.json();
    if (!resp.ok() || result?.period?.status !== "AUDIT_SEED_DEFAULTED") {
      throw new Error(
        `Historical audit period ${verified.periodId} expected AUDIT_SEED_DEFAULTED, got ${result?.period?.status} (HTTP ${resp.status()})`,
      );
    }
    await presentFrameResult(insurerPage, periodCard.locator(".reviewSummaryRow"), {
      speedKey: speed,
      pauseKind: "afterProofMs",
      signal,
      choreography,
      timeout: 25_000,
    });
    periodShot = await evidence.captureScreenshot(insurerPage, segmentId || key, `${prefix}-historical-audit-period`);
  }

  const record = {
    key,
    claimId: spec.claimId,
    title: spec.title,
    description: spec.description,
    blockHeight: verified.blockHeight,
    claimStatus: verified.claim.status,
    decision: verified.decision,
    periodId: verified.periodId,
    readbackPath,
    screenshot: mainShot?.filePath ?? null,
    periodScreenshot: periodShot?.filePath ?? null,
    segmentId: segmentId || key,
    readOnly: true,
    verifiedAt: new Date().toISOString(),
  };

  let allHistorical = {};
  checkpoint?.mutate((s) => {
    s.historicalDemonstrations = s.historicalDemonstrations ?? {};
    s.historicalDemonstrations[key] = record;
    allHistorical = s.historicalDemonstrations;
  });
  writeHistoricalMarkdown(outDir, allHistorical);

  return record;
}
