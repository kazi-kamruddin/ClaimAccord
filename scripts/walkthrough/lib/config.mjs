import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { resolveMemoryProfile, resolveMemoryProfileFromEnv } from "../../lib/memory-profile.mjs";

export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

export const DEV_LITE_PROFILE = Object.freeze(
  JSON.parse(readFileSync(path.join(REPO_ROOT, "scripts/profiles/dev-lite-190.json"), "utf8")),
);

export const BASE_URL = `http://127.0.0.1:${DEV_LITE_PROFILE.webPort ?? 3219}`;
export const MAX_STANDALONE_WAIT_MS = 10 * 60_000;
export const WALKTHROUGH_RUNS_ROOT = path.join(REPO_ROOT, "data/dev-lite/walkthrough-runs");

export const SEGMENT_ORDER = Object.freeze([
  "seg01-health",
  "seg02-onboarding",
  "seg03-s1-auto-payout",
  "seg04-s2-timeout-reject",
  "seg05-s3a-mismatch",
  "seg06-s3b-appeal-isolation",
  "seg07-s5-ml-override",
  "seg08-s4-tariff-ood",
  "seg09-s6-duplicate",
  "seg10-s7-fault-tolerance",
  "seg11-s2-reservation-release",
  "seg12-supplementary",
  "seg13-dossier-tamper",
  "seg14-final-health",
]);

export const VALIDATION_SEGMENT_ORDER = Object.freeze([
  "seg01-health",
  "seg02-onboarding",
  "seg03-s1-auto-payout",
  "seg13-dossier-tamper",
]);

export const STAFF_ACCOUNTS = Object.freeze({
  insurer: {
    accountId: "insurer-admin",
    displayName: "Insurer Administrator",
    workspace: "insurer",
    organization: "InsurerMSP",
  },
  hospital2: {
    accountId: "hospital-officer-2",
    displayName: "Chattogram Metropolitan Hospital",
    workspace: "hospital",
    organization: "HospitalMSP",
    hospitalId: "hospital-2",
  },
  bank: {
    accountId: "bank-officer",
    displayName: "Bangladesh Commercial Bank",
    workspace: "bank",
    organization: "BankMSP",
    bankId: "bank-demo",
  },
  auditor1: {
    accountId: "auditor",
    displayName: "Independent Auditor One",
    workspace: "auditor",
    subjectId: "auditor1",
    organization: "AuditorMSP",
  },
  auditor2: {
    accountId: "auditor-2",
    displayName: "Independent Auditor Two",
    workspace: "auditor",
    subjectId: "auditor2",
    organization: "AuditorMSP",
  },
  auditor3: {
    accountId: "auditor-3",
    displayName: "Independent Auditor Three",
    workspace: "auditor",
    subjectId: "auditor3",
    organization: "AuditorMSP",
  },
  auditor4: {
    accountId: "auditor-4",
    displayName: "Independent Auditor Four",
    workspace: "auditor",
    subjectId: "auditor4",
    organization: "AuditorMSP",
  },
  auditor5: {
    accountId: "auditor-5",
    displayName: "Independent Auditor Five",
    workspace: "auditor",
    subjectId: "auditor5",
    organization: "AuditorMSP",
  },
  auditor6: {
    accountId: "auditor-6",
    displayName: "Independent Auditor Six",
    workspace: "auditor",
    subjectId: "auditor6",
    organization: "AuditorMSP",
  },
});

export function auditorRoleKeyFromSubjectId(subjectId) {
  const entry = Object.entries(STAFF_ACCOUNTS).find(
    ([key, account]) => key.startsWith("auditor") && account.subjectId === subjectId,
  );
  if (!entry) {
    throw new Error(`Unknown auditor subject ID: ${subjectId}`);
  }
  return entry[0];
}

export function formatDhakaDate(now = new Date()) {
  const dhakaMs = now.getTime() + 6 * 3_600_000;
  return new Date(dhakaMs).toISOString().slice(0, 10);
}

/**
 * Checks whether Asia/Dhaka wall-clock time is inside [06:00, 23:55].
 * Bank S-D payment attestations use the UTC date (medical-publisher-v3.mjs),
 * so 00:00-05:59 Asia/Dhaka falls on the previous UTC day and would fail
 * paymentDate >= serviceDate checks.
 */
export function checkDhakaWindow(now = new Date()) {
  const dhaka = new Date(now.getTime() + 6 * 3_600_000);
  const hours = dhaka.getUTCHours();
  const minutes = dhaka.getUTCMinutes();
  const totalMinutes = hours * 60 + minutes;
  const hhmm = `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
  const dhakaDate = dhaka.toISOString().slice(0, 10);
  const utcDate = now.toISOString().slice(0, 10);
  const inWindow = totalMinutes >= 6 * 60 && totalMinutes <= 23 * 60 + 55;
  return {
    inWindow,
    dhakaDate,
    utcDate,
    dhakaTimeHHMM: hhmm,
    reason: inWindow
      ? `Dhaka clock ${hhmm} (${dhakaDate}) aligns with UTC date ${utcDate}.`
      : `Dhaka clock ${hhmm} is outside 06:00-23:55; UTC date (${utcDate}) differs or is within 5 min of midnight.`,
  };
}

function parseBoolFlag(raw, fallback) {
  if (raw === undefined) return fallback;
  const text = String(raw).trim().toLowerCase();
  if (text === "true" || text === "1" || text === "yes") return true;
  if (text === "false" || text === "0" || text === "no") return false;
  throw new Error(`Invalid boolean value "${raw}". Use true or false.`);
}

export function parseCliArgs(argv, now = new Date()) {
  const { values } = parseArgs({
    args: argv,
    strict: true,
    allowPositionals: false,
    options: {
      profile: { type: "string", default: "rehearsal" },
      pace: { type: "string" },
      mode: { type: "string", default: "full" },
      scenario: { type: "string", default: "" },
      "run-id": { type: "string", default: "" },
      resume: { type: "boolean", default: false },
      date: { type: "string", default: "" },
      "memory-profile": { type: "string" },
      "restart-after-onboarding": { type: "string" },
      "allow-historical": { type: "boolean", default: false },
      "record-video": { type: "boolean", default: false },
      "allow-after-hours": { type: "boolean", default: false },
      "no-foreground-switch": { type: "boolean", default: false },
      choreography: { type: "string", default: "auto" },
      "no-choreography": { type: "boolean", default: false },
      "no-overlay": { type: "boolean", default: false },
      "no-cursor": { type: "boolean", default: false },
      "no-terminal-window": { type: "boolean", default: false },
      help: { type: "boolean", short: "h", default: false },
    },
  });

  if (values.help) {
    return { help: true };
  }

  const profile = values.profile;
  if (!["rehearsal", "presentation"].includes(profile)) {
    throw new Error(`Invalid --profile "${profile}". Expected "rehearsal" or "presentation".`);
  }

  let mode = values.mode;
  if (values.resume && mode === "full") {
    mode = "resume";
  }
  if (!["full", "scenario", "resume", "validation", "defence"].includes(mode)) {
    throw new Error(`Invalid --mode "${mode}". Expected "full", "scenario", "resume", "validation", or "defence".`);
  }
  if (mode === "validation" && profile === "presentation") {
    throw new Error('--mode=validation requires synthetic rehearsal identities (--profile=rehearsal), never --profile=presentation.');
  }

  if (mode === "defence" && profile !== "presentation") {
    throw new Error("Defence mode requires --profile=presentation.");
  }
  if (values["allow-historical"] && (profile !== "presentation" || !["full", "resume", "defence"].includes(mode))) {
    throw new Error("--allow-historical requires a full presentation or its resume.");
  }
  const defaultPace = profile === "presentation" || mode === "validation" ? "presentation" : "fast";
  const pace = values.pace ?? defaultPace;
  if (!["fast", "presentation"].includes(pace)) {
    throw new Error(`Invalid --pace "${pace}". Expected "fast" or "presentation".`);
  }

  const rawChoreo = String(values.choreography ?? "auto").trim().toLowerCase();
  if (!["auto", "on", "off"].includes(rawChoreo)) {
    throw new Error(`Invalid --choreography "${values.choreography}". Expected "auto", "on", or "off".`);
  }
  const choreographyExplicit =
    rawChoreo !== "auto" ||
    Boolean(values["no-choreography"] || values["no-overlay"] || values["no-cursor"] || values["no-terminal-window"]);
  const choreographyMode = values["no-choreography"] ? "off" : rawChoreo;
  const choreographyEnabled =
    choreographyMode === "on" ? true : choreographyMode === "off" ? false : pace === "presentation";
  const choreography = Object.freeze({
    mode: choreographyMode,
    enabled: choreographyEnabled,
    showCursor: choreographyEnabled && !values["no-cursor"],
    showOverlay: choreographyEnabled && !values["no-overlay"],
    terminalWindow: choreographyEnabled && !values["no-terminal-window"] && !values["no-foreground-switch"],
  });

  const scenario = values.scenario.trim();
  if (mode === "scenario") {
    if (!scenario || !SEGMENT_ORDER.includes(scenario)) {
      throw new Error(
        `--mode=scenario requires --scenario to be one of: ${SEGMENT_ORDER.join(", ")}`,
      );
    }
  } else if (scenario && !SEGMENT_ORDER.includes(scenario)) {
    throw new Error(`Unknown --scenario "${scenario}". Valid segments: ${SEGMENT_ORDER.join(", ")}`);
  }

  const runIdArg = values["run-id"].trim();
  if (mode === "resume" && !runIdArg) {
    throw new Error("--mode=resume (or --resume) requires --run-id <existing-run-id>.");
  }
  if (runIdArg && !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(runIdArg)) {
    throw new Error(`Invalid --run-id "${runIdArg}". Use alphanumeric, dot, underscore, or hyphen.`);
  }

  const serviceDate = values.date.trim() || formatDhakaDate(now);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(serviceDate) || Number.isNaN(Date.parse(serviceDate))) {
    throw new Error(`Invalid --date "${serviceDate}". Use YYYY-MM-DD.`);
  }

  const restartAfterOnboarding = parseBoolFlag(values["restart-after-onboarding"], true);
  const memoryProfileExplicit = values["memory-profile"] !== undefined;
  const memoryProfile = memoryProfileExplicit
    ? resolveMemoryProfile(values["memory-profile"])
    : resolveMemoryProfileFromEnv();

  return {
    help: false,
    allowHistorical: mode === "defence" || values["allow-historical"],
    profile,
    pace,
    mode,
    scenario,
    runId: runIdArg,
    serviceDate,
    memoryProfile,
    memoryProfileExplicit,
    restartAfterOnboarding,
    recordVideo: Boolean(values["record-video"]),
    allowAfterHours: Boolean(values["allow-after-hours"]),
    noForegroundSwitch: Boolean(values["no-foreground-switch"]),
    paceExplicit: values.pace !== undefined,
    choreographyExplicit,
    choreography,
  };
}

export function formatCliUsage() {
  return [
    "Block-Insure Fabric Automated Headed Walkthrough",
    "",
    "Usage:",
    "  npm --prefix apps/web run demo:walkthrough -- [options]",
    "  powershell -NoProfile -ExecutionPolicy Bypass -File .\\scripts\\run-walkthrough.ps1 [options]",
    "",
    "Options:",
    "  --profile <rehearsal|presentation>       Fixture isolation profile (default: rehearsal)",
    "  --pace <fast|presentation>               Adaptive UI pacing (default matches profile/validation)",
    "  --mode <full|scenario|resume|validation|defence> Execution mode (default: full; validation=short recorded S1+dossier check)",
    "  --scenario <seg01-health|...>            Target segment for scenario mode or resume override",
    "  --run-id <id>                            Run directory ID (required for resume)",
    "  --resume                                 Alias for --mode=resume",
    "  --date <YYYY-MM-DD>                      Service date in Asia/Dhaka (default: today Dhaka)",
    "  --memory-profile <standard|low-memory>   Business-write memory floor (default: standard=700 MiB)",
    "  --restart-after-onboarding <true|false>  Restart stack without -Onboarding after Stage 0 (default: true)",
    "  --choreography <auto|on|off>             Presentation cursor, overlay, framing & terminal mode (default: auto)",
    "  --no-choreography                        Disable presentation cursor, overlay, and terminal window",
    "  --no-overlay                             Hide the presentation guidance overlay",
    "  --no-cursor                              Hide the injected demonstration cursor & click ripple",
    "  --no-terminal-window                     Keep CLI output in parent console instead of presenter window",
    "  --mode=defence                          One live presentation customer plus verified historical outcomes",
    "  --allow-historical                       Presentation only: verified historical examples alongside live panels",
    "  --record-video                           Also save Playwright per-context videos (off by default)",
    "  --allow-after-hours                      Bypass 06:00-23:55 Asia/Dhaka clock guard",
    "  --no-foreground-switch                   Skip OS SetForegroundWindow calls",
    "  -h, --help                               Show help",
    "",
    "Segments:",
    ...SEGMENT_ORDER.map((seg, i) => `  ${String(i + 1).padStart(2, " ")}. ${seg}`),
  ].join("\n");
}
