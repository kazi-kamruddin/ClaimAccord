// Optional read-only supplement to a synthetic rehearsal. No new claim or workflow actions.
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { BASE_URL, REPO_ROOT, STAFF_ACCOUNTS, WALKTHROUGH_RUNS_ROOT } from "./lib/config.mjs";
import { TerminalRunner } from "./lib/terminal.mjs";
import { loadMedicalCaseUI } from "./lib/ui-actions.mjs";

const id = process.argv[2];
assert.match(id ?? "", /^rehearsal-[\w-]+$/);
const runDir = path.join(WALKTHROUGH_RUNS_ROOT, "rehearsal", id);
const state = JSON.parse(readFileSync(path.join(runDir, "state.json"), "utf8"));
assert.equal(state.profile, "rehearsal");
const out = path.join(runDir, "historical");
mkdirSync(out, {recursive:true});
const terminal = new TerminalRunner({runDir:out, foregroundSwitch:false});
const ids = {
  "automatic": "medical-1cc852c6-5045-46d0-80ad-ecec06375ac3",
  "timeout": "medical-515bad74-4134-4a28-97c4-11dc327776e4",
  "duplicate": "CLM-2026-SESSION-A-K2",
  "audit": "CLM-2026-SESSION-A-AUDIT"
};
const notes = {
  automatic: "E4 requested evidence. Round two confirmed payment and approved the claim automatically. The bank settled it.",
  timeout: "The payment evidence deadline expired. The claim later settled through review.",
  duplicate: "The earlier v2 Oracle approved the claim. Duplicate screening required review.",
  audit: "The earlier audit period had three commitments and two reveals. Seed default selected the claim for review.",
};
const report = ["# Historical cases from the retained demo ledger", "",
  "These are read-only examples. They do not count as new transactions in the rehearsal.", ""];
const records = {};
for (const [key, claimId] of Object.entries(ids)) {
  const file = path.join(out, key + "-peer.json");
  await terminal.exportReadback(claimId, file);
  const {channel, sections, blockHeight} = JSON.parse(readFileSync(file,"utf8"));
  assert.equal(channel, "insurance-dev-lite-190");
  const {claim,oracleRequests: requests,auditSampling} = sections;
  assert.equal(claim.id, claimId);
  const requested = requests.find(r => r.decision === "REQUEST_EVIDENCE" && r.evidenceRound === 1);
  const approved = requests.find(r => r.decision === "AUTO_APPROVE");
  if (key === "automatic") {
    assert.equal(claim.status, "SETTLED");
    assert.ok(requested && approved && approved.claimVersion === requested.claimVersion && approved.evidenceRound === 2);
    const facts = JSON.parse(approved.factVectorJSON);
    assert.equal(facts.facts.paymentOccurred.status, "PASS");
    assert.equal(Number(facts.oodFlag), 0);
  } else if (key === "timeout") {
    assert.ok(requested && requests.some(r => r.finalizationCode === "TIMEOUT" && r.evidenceRound === 2 && r.claimVersion === requested.claimVersion));
    assert.equal(claim.status,"SETTLED");
  } else if (key === "duplicate") {
    assert.ok(approved && claim.medicalDuplicateReview && claim.status === "MEDICAL_REVIEW_REQUIRED");
  } else {
    const sample = auditSampling.find(s => s.selection.claimId === claimId && s.selection.selected && s.selection.status === "AUDIT_SEED_DEFAULTED");
    assert.equal(sample.period.shares.length,3);
    assert.equal(sample.period.shares.filter(s => s.share).length,2);
    records.period = sample.period.id;
  }
  report.push("## " + key, "", notes[key], "", "Claim `" + claimId + "` at block height " + blockHeight + ".", "");
  console.log("[HISTORICAL]", key, notes[key]);
}
const {chromium} = createRequire(path.join(REPO_ROOT,"apps/web/package.json"))("@playwright/test");
const browser = await chromium.launch({channel:"msedge", headless:false});
try {
  const context = await browser.newContext({baseURL:BASE_URL, storageState:path.join(runDir,"storage/insurer.json"),
    viewport:{width:1440,height:860}, serviceWorkers:"block"});
  await context.route("**/api/**", route => ["GET","HEAD"].includes(route.request().method()) ? route.continue() : route.abort());
  const page = await context.newPage();
  await page.goto("/workspace/insurer/claims");
  await page.getByRole("complementary",{name:"Workspace"}).getByText(STAFF_ACCOUNTS.insurer.displayName,{exact:true}).waitFor();
  for (const [key,claim] of Object.entries(ids)) {
    const view = await loadMedicalCaseUI(page, "claims",claim,"presentation");
    assert.equal(view.claim.id,claim);
    const card = page.locator("#medical-review");
    await card.scrollIntoViewIfNeeded();
    await card.screenshot({path:path.join(out,key+".png")});
    report.push("[Historical " + key + " case](" + key + ".png)", "");
  }
  const period = page.locator("details.auditPeriodCard");
  if ((await period.getAttribute("open")) === null) await period.locator("summary").click();
  await period.getByLabel("Audit period ID",{exact:true}).fill(records.period);
  const response = page.waitForResponse(r=>r.url().includes("/api/medical/audit-period?") && r.request().method()==="GET");
  await period.getByRole("button",{name:"Read period",exact:true}).click();
  const result = await (await response).json();
  assert.equal(result.period.status,"AUDIT_SEED_DEFAULTED");
  await period.locator(".reviewSummaryRow").waitFor();
  await period.screenshot({path:path.join(out,"audit-period.png")});
  report.push("[Audit period](audit-period.png)", "");
  writeFileSync(path.join(out,"examples.md"),report.join("\n"));
} finally {
  await browser.close();
}
