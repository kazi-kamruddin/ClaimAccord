import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  BASE_URL,
  REPO_ROOT,
  SEGMENT_ORDER,
  VALIDATION_SEGMENT_ORDER,
  WALKTHROUGH_RUNS_ROOT,
  checkDhakaWindow,
  formatCliUsage,
  parseCliArgs,
} from "./lib/config.mjs";
import { BrowserManager } from "./lib/browser-manager.mjs";
import { CheckpointStore } from "./lib/checkpoint.mjs";
import { ChoreographyController } from "./lib/choreography.mjs";
import { CryptoVault } from "./lib/crypto-vault.mjs";
import { EvidenceCollector } from "./lib/evidence.mjs";
import { resolveOrCreateWalkthroughPlan } from "./lib/fixtures.mjs";
import { MemoryTelemetry } from "./lib/memory-telemetry.mjs";
import { TerminalRunner } from "./lib/terminal.mjs";
import { setActiveWalkthroughChoreography, setActiveWalkthroughTelemetry } from "./lib/ui-actions.mjs";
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

import * as outcomes from "./segments/defence-outcomes.mjs";

const defenceSegments = [seg01, seg02, seg03, outcomes, seg13, seg14];
const defenceOrder = Object.freeze(defenceSegments.map(s => s.id));

export function isDefence(opts, checkpoint) {
  return opts.mode === "defence" || checkpoint?.state?.executionScope === "defence";
}

export const SEGMENTS = [
  seg01, seg02, seg03, seg04, seg05, seg06, seg07,
  seg08, seg09, seg10, seg11, seg12, seg13, seg14,
];

function makeRunId(profile, now = new Date()) {
  const stamp = now.toISOString().replace(/[:.]/g, "-").slice(0, 19);
  return `${profile}-${stamp}`;
}

const PAYMENT_CAPABLE_SEGMENTS = new Set([
  "seg03-s1-auto-payout",
  "seg04-s2-timeout-reject",
  "seg06-s3b-appeal-isolation",
  "seg09-s6-duplicate",
  "seg10-s7-fault-tolerance",
  "seg12-supplementary",
]);

export function isValidationScope(opts, checkpoint) {
  return Boolean(
    opts?.mode === "validation" ||
      checkpoint?.state?.executionScope === "validation" ||
      checkpoint?.state?.mode === "validation",
  );
}

export function resolveScopeSegmentOrder(opts, checkpoint) {
  if (isDefence(opts, checkpoint)) return defenceOrder;
  if (isValidationScope(opts, checkpoint)) {
    const saved = checkpoint?.state?.plannedSegments;
    if (Array.isArray(saved) && saved.length > 0) {
      return saved;
    }
    return VALIDATION_SEGMENT_ORDER;
  }
  return SEGMENT_ORDER;
}

export function assertDhakaWindowAllowed({ clock, opts, checkpoint = null, selectedSegments = [], serviceDate = "" } = {}) {
  if (clock?.inWindow) {
    return { allowed: true };
  }
  if (!opts?.allowAfterHours) {
    throw new Error(
      `Dhaka Time-of-Day Guard blocked run: ${clock?.reason ?? "Outside 06:00-23:55 Asia/Dhaka"}\n` +
        `Wait until 06:00 Asia/Dhaka (or pass --allow-after-hours only for non-payment checks).`,
    );
  }
  const hasDateMismatch = Boolean(
    clock && (clock.dhakaDate !== clock.utcDate || (serviceDate && serviceDate !== clock.utcDate)),
  );
  const includesPaymentSegment = (selectedSegments ?? []).some((seg) => PAYMENT_CAPABLE_SEGMENTS.has(seg.id));
  if (hasDateMismatch && (isValidationScope(opts, checkpoint) || includesPaymentSegment)) {
    const targetDate = serviceDate || clock.dhakaDate;
    throw new Error(
      `--allow-after-hours cannot permit validation or Bank S-D payment-capable runs while UTC date (${clock.utcDate}) ` +
        `differs from Asia/Dhaka/service date (${targetDate}) at ${clock.dhakaTimeHHMM} Asia/Dhaka.\n` +
        `Wait until 06:00 Asia/Dhaka (23:55 cutoff) so Bank S-D attestations align cleanly.`,
    );
  }
  return { allowed: true, nonPaymentAfterHours: true };
}

export function formatResumeCommand({
  profile,
  pace,
  memoryProfileId = "standard",
  runId,
  choreography = null,
  restartAfterOnboarding = true,
  noForegroundSwitch = false,
  allowHistorical = false,
  recordVideo = false,
} = {}) {
  const parts = [
    "npm --prefix apps/web run demo:walkthrough --",
    `--profile=${profile}`,
    `--pace=${pace}`,
  ];
  if (memoryProfileId && memoryProfileId !== "standard") {
    parts.push(`--memory-profile=${memoryProfileId}`);
  }
  if (choreography) {
    if (!choreography.enabled) {
      if (pace === "presentation" || choreography.mode === "off") {
        parts.push("--no-choreography");
      }
    } else {
      if (choreography.mode === "on" && pace !== "presentation") {
        parts.push("--choreography=on");
      }
      if (!choreography.showOverlay) parts.push("--no-overlay");
      if (!choreography.showCursor) parts.push("--no-cursor");
      if (!choreography.terminalWindow && !noForegroundSwitch) parts.push("--no-terminal-window");
    }
  }
  if (noForegroundSwitch) parts.push("--no-foreground-switch");
  if (restartAfterOnboarding === false) parts.push("--restart-after-onboarding=false");
  if (allowHistorical) parts.push("--allow-historical");
  if (recordVideo) parts.push("--record-video");
  parts.push("--mode=resume", `--run-id=${runId}`);
  return parts.join(" ");
}

// The appeal clock runs while later independent segments are on screen.
// Give a deferred release exactly one more chance before the final health check.
export function revisitDeferredRelease(queue, index, result) {
  if (queue[index]?.id !== seg11.id || result?.status !== "deferred_wait_cap") return;
  const final = queue.findIndex(s => s.id === seg14.id);
  if (final > index + 1) queue.splice(final, 0, seg11);
}

export function selectSegmentsToRun(opts, checkpoint) {
  if (isDefence(opts, checkpoint)) {
    if (opts.scenario || opts.mode === "scenario") throw new Error("Resume defence without a scenario override.");
    return defenceSegments.filter(s => checkpoint?.state?.segments?.[s.id]?.status !== "completed");
  }
  if (opts.mode === "scenario") {
    if (checkpoint && isValidationScope(opts, checkpoint)) {
      const scopeOrder = resolveScopeSegmentOrder(opts, checkpoint);
      if (!scopeOrder.includes(opts.scenario)) {
        throw new Error(
          `Cannot expand validation checkpoint "${checkpoint.state?.runId ?? ""}" with non-validation scenario "${opts.scenario}". ` +
            `Allowed validation segments: ${scopeOrder.join(", ")}.`,
        );
      }
    }
    return SEGMENTS.filter((s) => s.id === opts.scenario);
  }
  if (opts.mode === "validation") {
    return SEGMENTS.filter((s) => VALIDATION_SEGMENT_ORDER.includes(s.id));
  }
  if (opts.mode === "resume") {
    const scopeOrder = resolveScopeSegmentOrder(opts, checkpoint);
    const scopedSegments = SEGMENTS.filter((s) => scopeOrder.includes(s.id));
    if (opts.scenario) {
      const idx = scopedSegments.findIndex((s) => s.id === opts.scenario);
      if (idx === -1) {
        throw new Error(
          `Cannot expand validation checkpoint "${checkpoint?.state?.runId ?? ""}" with non-validation scenario "${opts.scenario}". ` +
            `Allowed validation segments: ${scopeOrder.join(", ")}.`,
        );
      }
      return scopedSegments.slice(idx);
    }
    return scopedSegments.filter((s) => checkpoint?.state?.segments?.[s.id]?.status !== "completed");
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
    assertDhakaWindowAllowed({ clock, opts, serviceDate: opts.serviceDate });
  }

  const runId = opts.runId || makeRunId(opts.profile);
  const runDir = path.join(WALKTHROUGH_RUNS_ROOT, opts.profile, runId);
  const stateFilePath = path.join(runDir, "state.json");
  if (opts.mode === "defence" && existsSync(stateFilePath)) throw new Error("Use --mode=resume for an existing defence run.");
  const shouldLoadExisting = opts.mode === "resume" || (opts.mode === "scenario" && opts.runId && existsSync(stateFilePath));

  if (!shouldLoadExisting) {
    assertDhakaWindowAllowed({
      clock,
      opts,
      checkpoint: null,
      selectedSegments: selectSegmentsToRun(opts, null),
      serviceDate: opts.serviceDate,
    });
  }

  mkdirSync(runDir, { recursive: true });

  let checkpoint;
  let plan;
  let activeMemoryProfile = opts.memoryProfile;
  let activePace = opts.pace;
  let activeChoreography = opts.choreography;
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
    if (!opts.paceExplicit && checkpoint.state.pace) {
      activePace = checkpoint.state.pace;
    }
    if (!opts.choreographyExplicit && checkpoint.state.choreography) {
      const savedChoreo = checkpoint.state.choreography;
      const enabled =
        savedChoreo.mode === "on"
          ? true
          : savedChoreo.mode === "off"
            ? false
            : typeof savedChoreo.enabled === "boolean"
              ? savedChoreo.enabled
              : activePace === "presentation";
      activeChoreography = {
        mode: savedChoreo.mode ?? "auto",
        enabled,
        showCursor: enabled && savedChoreo.showCursor !== false,
        showOverlay: enabled && savedChoreo.showOverlay !== false,
        terminalWindow: enabled && savedChoreo.terminalWindow !== false && !opts.noForegroundSwitch,
      };
    } else if (!opts.choreographyExplicit && opts.paceExplicit) {
      const enabled = activePace === "presentation";
      activeChoreography = {
        mode: "auto",
        enabled,
        showCursor: enabled,
        showOverlay: enabled,
        terminalWindow: enabled && !opts.noForegroundSwitch,
      };
    }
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
      pace: activePace,
      mode: opts.mode,
      allowHistorical: opts.allowHistorical,
      executionScope: opts.mode === "defence" ? "defence" : opts.mode === "validation" ? "validation" : "full",
      plannedSegments: resolveScopeSegmentOrder(opts, null),
      choreography: activeChoreography,
      serviceDate: plan.serviceDate,
      runId,
      rehearsalTag: plan.tag,
      memoryProfile: activeMemoryProfile.id,
      writeMemoryFloorMiB: activeMemoryProfile.writeMemoryFloorMiB,
      restartAfterOnboarding: opts.restartAfterOnboarding,
    });
    checkpoint = new CheckpointStore(runDir, init);
  }

  if (opts.allowHistorical && !checkpoint.state.allowHistorical) {
    throw new Error("Cannot switch a strict presentation checkpoint to historical mode.");
  }
  plan.defence = isDefence(opts, checkpoint);
  plan.allowHistorical = plan.profile === "presentation" && checkpoint.state.allowHistorical === true;
  if (plan.allowHistorical && plan.serviceDate !== clock.dhakaDate) {
    throw new Error("Mixed presentation requires today's Dhaka service date.");
  }
  const selected = [...selectSegmentsToRun(opts, checkpoint)];
  if (plan.allowHistorical && !selected.some(s => s.id === seg01.id) &&
      !checkpoint.state.historicalPreflight) {
    throw new Error("Complete historical proof preflight in seg01-health before continuing.");
  }
  assertDhakaWindowAllowed({
    clock,
    opts,
    checkpoint,
    selectedSegments: selected,
    serviceDate: plan.serviceDate,
  });

  if (plan.profile === "presentation") {
    verifyPresentationPdfsExist(plan.defence ? { ...plan, scenarios: { S1: plan.scenarios.S1 } } : plan);
  } else if (!existsSync(plan.receiptsDir)) {
    generateRehearsalPdfsSync(plan);
  }

  const prevMemoryEnv = process.env[MEMORY_PROFILE_ENV];
  process.env[MEMORY_PROFILE_ENV] = activeMemoryProfile.id;

  const vault = new CryptoVault(runDir);
  const choreography = new ChoreographyController({
    enabled: activeChoreography?.enabled ?? activePace === "presentation",
    showCursor: activeChoreography?.showCursor ?? activePace === "presentation",
    showOverlay: activeChoreography?.showOverlay ?? activePace === "presentation",
    basePace: activePace,
  });
  setActiveWalkthroughChoreography(choreography);
  const terminal = new TerminalRunner({
    runDir,
    checkpoint,
    foregroundSwitch: !opts.noForegroundSwitch,
    presentationTerminal: activeChoreography?.terminalWindow ?? false,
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
    pace: activePace,
    recordVideo: opts.recordVideo,
    foregroundSwitch: !opts.noForegroundSwitch,
    choreography,
  });
  const abortController = new AbortController();

  const ctx = {
    opts,
    plan,
    checkpoint,
    vault,
    choreography,
    terminal,
    telemetry,
    memoryProfile: activeMemoryProfile,
    evidence,
    browser,
    speed: activePace,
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

  const scopeLabel = plan.defence ? "defence" : isValidationScope(opts, checkpoint) ? "validation" : "full";
  const scopeTotal = resolveScopeSegmentOrder(opts, checkpoint).length;
  await terminal.banner(
    `Block-Insure Automated Walkthrough (${plan.profile.toUpperCase()} | mode=${opts.mode} | scope=${scopeLabel} | pace=${activePace} | memory=${activeMemoryProfile.id}:${activeMemoryProfile.writeMemoryFloorMiB}MiB)`,
    `Run ID: ${runId} | Service Date: ${plan.serviceDate} | Segments: ${selected.length}/${scopeTotal}`,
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
    setActiveWalkthroughChoreography(null);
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
    await terminal.closePresenter().catch(() => undefined);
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
      const resumeCmd = formatResumeCommand({
        profile: plan.profile,
        pace: activePace,
        memoryProfileId: activeMemoryProfile.id,
        runId,
        choreography: activeChoreography,
        restartAfterOnboarding: checkpoint.state.restartAfterOnboarding ?? opts.restartAfterOnboarding,
        noForegroundSwitch: opts.noForegroundSwitch,
        allowHistorical: plan.allowHistorical,
        recordVideo: opts.recordVideo,
      });
      console.log(`Resume command:\n  ${resumeCmd}`);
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
