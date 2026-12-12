import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  BASE_URL,
  REPO_ROOT,
  SEGMENT_ORDER,
  WALKTHROUGH_RUNS_ROOT,
  checkDhakaWindow,
  formatCliUsage,
  parseCliArgs,
} from "./lib/config.mjs";
import { BrowserManager } from "./lib/browser-manager.mjs";
import { CheckpointStore } from "./lib/checkpoint.mjs";
import { CryptoVault } from "./lib/crypto-vault.mjs";
import { EvidenceCollector } from "./lib/evidence.mjs";
import { resolveOrCreateWalkthroughPlan } from "./lib/fixtures.mjs";
import { MemoryTelemetry } from "./lib/memory-telemetry.mjs";
import { TerminalRunner } from "./lib/terminal.mjs";
import { setActiveWalkthroughTelemetry } from "./lib/ui-actions.mjs";
import { MEMORY_PROFILE_ENV, resolveMemoryProfile } from "../lib/memory-profile.mjs";

import * as seg01 from "./segments/seg01-health.mjs";
import * as seg02 from "./segments/seg02-onboarding.mjs";
import * as seg03 from "./segments/seg03-s1-auto-payout.mjs";
import * as seg04 from "./segments/seg04-s2-timeout-reject.mjs";
import * as seg05 from "./segments/seg05-s3a-mismatch.mjs";
import * as seg06 from "./segments/seg06-s3b-appeal-isolation.mjs";
import * as seg07 from "./segments/seg07-s5-ml-override.mjs";
import * as seg08 from "./segments/seg08-s4-tariff-ood.mjs";
import * as seg09 from "./segments/seg09-s6-duplicate.mjs";
import * as seg10 from "./segments/seg10-s7-fault-tolerance.mjs";
import * as seg11 from "./segments/seg11-s2-reservation-release.mjs";
import * as seg12 from "./segments/seg12-supplementary.mjs";
import * as seg13 from "./segments/seg13-dossier-tamper.mjs";
import * as seg14 from "./segments/seg14-final-health.mjs";

export const SEGMENTS = [
  seg01, seg02, seg03, seg04, seg05, seg06, seg07,
  seg08, seg09, seg10, seg11, seg12, seg13, seg14,
];

function makeRunId(profile, now = new Date()) {
  const stamp = now.toISOString().replace(/[:.]/g, "-").slice(0, 19);
  return `${profile}-${stamp}`;
}

// The appeal clock runs while later independent segments are on screen.
// Give a deferred release exactly one more chance before the final health check.
export function revisitDeferredRelease(queue, index, result) {
  if (queue[index]?.id !== seg11.id || result?.status !== "deferred_wait_cap") return;
  const final = queue.findIndex(s => s.id === seg14.id);
  if (final > index + 1) queue.splice(final, 0, seg11);
}

export function selectSegmentsToRun(opts, checkpoint) {
  if (opts.mode === "scenario") {
    return SEGMENTS.filter((s) => s.id === opts.scenario);
  }
  if (opts.mode === "resume") {
    if (opts.scenario) {
      const idx = SEGMENT_ORDER.indexOf(opts.scenario);
      return SEGMENTS.slice(idx);
    }
    return SEGMENTS.filter((s) => checkpoint.state.segments[s.id]?.status !== "completed");
  }
  return SEGMENTS;
}

function verifyPresentationPdfsExist(plan) {
  const missing = [];
  for (const [key, sc] of Object.entries(plan.scenarios)) {
    if (!existsSync(sc.pdfPath)) {
      missing.push(`${key}: ${sc.pdfPath}`);
    }
  }
  if (missing.length > 0) {
    throw new Error(
      `Missing presentation PDFs for serviceDate=${plan.serviceDate}:\n${missing.join("\n")}\n` +
        `Run: python -B data\\dev-lite\\hands-on-readiness\\generate-recording-pack.py --date ${plan.serviceDate}`,
    );
  }
}

function generateRehearsalPdfsSync(plan) {
  const scriptPath = path.join(REPO_ROOT, "scripts/walkthrough/generate-rehearsal-pdfs.py");
  const res = spawnSync(
    "python",
    ["-B", scriptPath, "--date", plan.serviceDate, "--tag", plan.tag, "--output-dir", plan.receiptsDir],
    { cwd: REPO_ROOT, encoding: "utf8" },
  );
  if (res.status !== 0) {
    throw new Error(`Rehearsal PDF generation failed:\n${res.stdout}\n${res.stderr}`);
  }
}

export async function runWalkthroughCli(argv) {
  const opts = parseCliArgs(argv);
  if (opts.help) {
    console.log(formatCliUsage());
    return 0;
  }

  const clock = checkDhakaWindow(new Date());
  if (!clock.inWindow && !opts.allowAfterHours) {
    throw new Error(
      `Dhaka Time-of-Day Guard blocked run: ${clock.reason}\n` +
        `Wait until 06:00 Asia/Dhaka (or pass --allow-after-hours only for non-payment checks).`,
    );
  }

  const runId = opts.runId || makeRunId(opts.profile);
  const runDir = path.join(WALKTHROUGH_RUNS_ROOT, opts.profile, runId);
  mkdirSync(runDir, { recursive: true });

  const stateFilePath = path.join(runDir, "state.json");
  const shouldLoadExisting = opts.mode === "resume" || (opts.mode === "scenario" && opts.runId && existsSync(stateFilePath));
  let checkpoint;
  let plan;
  let activeMemoryProfile = opts.memoryProfile;
  if (shouldLoadExisting) {
    checkpoint = new CheckpointStore(runDir, null);
    if (checkpoint.state.profile !== opts.profile) {
      throw new Error(
        `Profile mismatch: checkpoint "${runId}" is profile="${checkpoint.state.profile}", got --profile="${opts.profile}".`,
      );
    }
    const ckptMemoryId = checkpoint.state.memoryProfile ?? "standard";
    const resolvedCkptProfile = resolveMemoryProfile(ckptMemoryId);
    if (opts.memoryProfileExplicit && opts.memoryProfile.id !== resolvedCkptProfile.id) {
      throw new Error(
        `Memory profile mismatch: checkpoint "${runId}" was created with "${resolvedCkptProfile.id}", got --memory-profile="${opts.memoryProfile.id}". Resume with the original memory profile.`,
      );
    }
    activeMemoryProfile = resolvedCkptProfile;
    plan = resolveOrCreateWalkthroughPlan({
      runDir,
      profile: opts.profile,
      serviceDate: checkpoint.state.serviceDate,
      runId,
      shouldLoadExisting: true,
    });
  } else {
    plan = resolveOrCreateWalkthroughPlan({
      runDir,
      profile: opts.profile,
      serviceDate: opts.serviceDate,
      runId,
      shouldLoadExisting: false,
    });
    const init = CheckpointStore.createInitial({
      profile: opts.profile,
      pace: opts.pace,
      mode: opts.mode,
      serviceDate: plan.serviceDate,
      runId,
      rehearsalTag: plan.tag,
      memoryProfile: activeMemoryProfile.id,
      writeMemoryFloorMiB: activeMemoryProfile.writeMemoryFloorMiB,
      restartAfterOnboarding: opts.restartAfterOnboarding,
    });
    checkpoint = new CheckpointStore(runDir, init);
  }

  if (plan.profile === "presentation") {
    verifyPresentationPdfsExist(plan);
  } else if (!existsSync(plan.receiptsDir)) {
    generateRehearsalPdfsSync(plan);
  }

  const prevMemoryEnv = process.env[MEMORY_PROFILE_ENV];
  process.env[MEMORY_PROFILE_ENV] = activeMemoryProfile.id;

  const vault = new CryptoVault(runDir);
  const terminal = new TerminalRunner({
    runDir,
    checkpoint,
    foregroundSwitch: !opts.noForegroundSwitch,
  });
  const telemetry = new MemoryTelemetry({
    runDir,
    memoryProfile: activeMemoryProfile,
  });
  telemetry.start();
  setActiveWalkthroughTelemetry(telemetry);
  const evidence = new EvidenceCollector({ runDir, checkpoint });
  const browser = new BrowserManager({
    runDir,
    pace: opts.pace,
    recordVideo: opts.recordVideo,
    foregroundSwitch: !opts.noForegroundSwitch,
  });
  const abortController = new AbortController();

  const ctx = {
    opts,
    plan,
    checkpoint,
    vault,
    terminal,
    telemetry,
    memoryProfile: activeMemoryProfile,
    evidence,
    browser,
    speed: opts.pace,
    baseUrl: BASE_URL,
    signal: abortController.signal,
  };

  let interrupted = false;
  const onSignal = (sig) => {
    interrupted = true;
    console.error(`\n[signal] Received ${sig}; aborting active wait, restoring stopped workers, and saving checkpoint...`);
    abortController.abort(new Error(`Walkthrough interrupted by ${sig}`));
  };
  process.on("SIGINT", onSignal);
  process.on("SIGTERM", onSignal);

  const selected = [...selectSegmentsToRun(opts, checkpoint)];
  terminal.banner(
    `Block-Insure Automated Walkthrough (${plan.profile.toUpperCase()} | pace=${opts.pace} | memory=${activeMemoryProfile.id}:${activeMemoryProfile.writeMemoryFloorMiB}MiB)`,
    `Run ID: ${runId} | Service Date: ${plan.serviceDate} | Segments: ${selected.length}/${SEGMENTS.length}`,
  );

  let exitCode = 0;
  try {
    for (const [index, seg] of selected.entries()) {
      if (interrupted || abortController.signal.aborted) {
        exitCode = 130;
        break;
      }
      telemetry.setSegment(seg.id);
      checkpoint.markSegmentStart(seg.id);
      try {
        const result = await seg.run(ctx);
        checkpoint.markSegmentComplete(seg.id, result ?? {});
        revisitDeferredRelease(selected, index, result);
        const label = result?.status && result.status !== "completed" ? result.status.toUpperCase() : "PASS";
        console.log(`\n[${label}] ${seg.id}: ${result?.summary ?? "completed"}\n`);
      } catch (err) {
        exitCode = interrupted || err?.name === "AbortError" ? 130 : 1;
        telemetry.recordFailure({ segmentId: seg.id, component: seg.id, message: err.message });
        checkpoint.markSegmentFailed(seg.id, err);
        console.error(`\n[${exitCode === 130 ? "ABORTED" : "FAIL"}] ${seg.id}: ${err.message}\n`);
        for (const [roleKey, entry] of browser.contexts.entries()) {
          await evidence.captureScreenshot(entry.page, seg.id, `failure-${roleKey}`).catch(() => undefined);
        }
        writeFileSync(
          path.join(runDir, "logs", `failure-${seg.id}.txt`),
          `${err.stack || err.message}\n`,
          "utf8",
        );
        break;
      }
    }
  } finally {
    process.off("SIGINT", onSignal);
    process.off("SIGTERM", onSignal);
    setActiveWalkthroughTelemetry(null);
    if (prevMemoryEnv === undefined) delete process.env[MEMORY_PROFILE_ENV];
    else process.env[MEMORY_PROFILE_ENV] = prevMemoryEnv;
    try {
      await terminal.ensureWorkersRestored();
    } catch (restoreErr) {
      exitCode = 1;
      console.error(`[CRITICAL] Worker restoration failed in cleanup: ${restoreErr.message}`);
      checkpoint.mutate((s) => {
        s.errors.push({
          at: new Date().toISOString(),
          segmentId: "cleanup",
          message: `Worker restoration failed: ${restoreErr.message}`,
        });
      });
    }
    await browser.close().catch(() => undefined);
    const telemetrySnapshot = telemetry.stop();
    const telemetryPath = telemetry.writeReport(runDir);
    checkpoint.mutate((s) => {
      s.telemetrySummary = {
        memoryProfile: telemetrySnapshot.memoryProfile,
        global: telemetrySnapshot.global,
        perSegment: telemetrySnapshot.perSegment,
      };
    });
    const reports = evidence.writeReports();
    console.log(`\nWalkthrough report written to:\n  - ${reports.indexPath}\n  - ${reports.summaryPath}${telemetryPath ? `\n  - ${telemetryPath}` : ""}`);
    if (exitCode !== 0) {
      const memFlag = activeMemoryProfile.id !== "standard" ? ` --memory-profile=${activeMemoryProfile.id}` : "";
      console.log(`Resume command:\n  npm --prefix apps/web run demo:walkthrough -- --profile=${plan.profile} --pace=${opts.pace}${memFlag} --mode=resume --run-id=${runId}`);
    }
  }
  return exitCode;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runWalkthroughCli(process.argv.slice(2))
    .then((code) => {
      process.exitCode = code;
    })
    .catch((err) => {
      console.error(err.stack || err.message);
      process.exitCode = 1;
    });
}
