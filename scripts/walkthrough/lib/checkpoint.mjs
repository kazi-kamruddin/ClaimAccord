import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";

const SENSITIVE_KEY_RE = /^(otp|passphrase|password|salt|backupPassword|demoCode|displayCode|encryptionKey|recoverySecret)$/i;

export function redactSensitive(value) {
  if (value === null || value === undefined) return value;
  if (Array.isArray(value)) return value.map((item) => redactSensitive(item));
  if (typeof value === "object") {
    const out = {};
    for (const [key, val] of Object.entries(value)) {
      if (SENSITIVE_KEY_RE.test(key)) {
        out[key] = "[REDACTED]";
      } else {
        out[key] = redactSensitive(val);
      }
    }
    return out;
  }
  return value;
}

export class CheckpointStore {
  constructor(runDir, initialData = null) {
    this.runDir = runDir;
    this.filePath = path.join(runDir, "state.json");
    this.prevPath = path.join(runDir, "state.prev.json");
    mkdirSync(runDir, { recursive: true });
    if (initialData) {
      this.state = redactSensitive(structuredClone(initialData));
      this.save();
    } else if (existsSync(this.filePath)) {
      this.state = this.load();
    } else {
      throw new Error(`Checkpoint file not found at ${this.filePath}`);
    }
  }

  static createInitial({
    profile,
    pace,
    mode,
    allowHistorical = false,
    executionScope,
    plannedSegments,
    choreography,
    serviceDate,
    runId,
    rehearsalTag,
    restartAfterOnboarding,
    memoryProfile = "standard",
    writeMemoryFloorMiB = 700,
  }) {
    const scope = executionScope ?? (mode === "validation" ? "validation" : "full");
    return {
      schemaVersion: 1,
      runId,
      profile,
      pace,
      mode,
      allowHistorical,
      executionScope: scope,
      ...(Array.isArray(plannedSegments) && plannedSegments.length > 0
        ? { plannedSegments: [...plannedSegments] }
        : {}),
      ...(choreography && typeof choreography === "object"
        ? {
            choreography: {
              mode: choreography.mode ?? "auto",
              enabled: Boolean(choreography.enabled),
              showCursor: Boolean(choreography.showCursor),
              showOverlay: Boolean(choreography.showOverlay),
              terminalWindow: Boolean(choreography.terminalWindow),
            },
          }
        : {}),
      serviceDate,
      rehearsalTag,
      memoryProfile,
      writeMemoryFloorMiB,
      restartAfterOnboarding,
      startedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      restartedWithoutOnboarding: false,
      stoppedWorkers: [],
      liveE4Report: null,
      customers: {},
      scenarios: {},
      segments: {},
      sealedBallotMetadata: {},
      auditSampling: {},
      historicalDemonstrations: {},
      ramSamples: [],
      telemetrySummary: null,
      screenshots: [],
      artifacts: {},
      errors: [],
    };
  }

  load() {
    const tryParse = (target) => {
      if (!existsSync(target)) return null;
      const raw = readFileSync(target, "utf8");
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object" || parsed.schemaVersion !== 1) {
        throw new Error("Invalid checkpoint schemaVersion");
      }
      return parsed;
    };
    try {
      const primary = tryParse(this.filePath);
      if (primary) return primary;
    } catch (primaryErr) {
      if (existsSync(this.prevPath)) {
        const backup = tryParse(this.prevPath);
        if (backup) {
          console.warn(`Warning: primary checkpoint corrupt (${primaryErr.message}); restored state.prev.json`);
          return backup;
        }
      }
      throw new Error(`Unable to read checkpoint (${primaryErr.message})`);
    }
    throw new Error(`Checkpoint not found: ${this.filePath}`);
  }

  save() {
    this.state.updatedAt = new Date().toISOString();
    const sanitized = redactSensitive(this.state);
    const payload = `${JSON.stringify(sanitized, null, 2)}\n`;
    const tmpPath = `${this.filePath}.tmp.${process.pid}`;
    writeFileSync(tmpPath, payload, { encoding: "utf8", mode: 0o600 });
    if (existsSync(this.filePath)) {
      copyFileSync(this.filePath, this.prevPath);
    }
    renameSync(tmpPath, this.filePath);
  }

  mutate(fn) {
    fn(this.state);
    this.save();
    return this.state;
  }

  markSegmentStart(segmentId) {
    return this.mutate((s) => {
      const prior = s.segments[segmentId] ?? {};
      s.segments[segmentId] = {
        ...prior,
        id: segmentId,
        status: "running",
        startedAt: prior.startedAt ?? new Date().toISOString(),
        lastAttemptAt: new Date().toISOString(),
      };
    });
  }

  markSegmentComplete(segmentId, details = {}) {
    return this.mutate((s) => {
      const prior = s.segments[segmentId] ?? {};
      const startedMs = prior.startedAt ? Date.parse(prior.startedAt) : Date.now();
      // Attempt history stays in s.errors. The current result reflects this attempt.
      delete prior.error;
      delete prior.failedAt;
      s.segments[segmentId] = {
        ...prior,
        ...redactSensitive(details),
        id: segmentId,
        status: details.status ?? "completed",
        completedAt: new Date().toISOString(),
        durationMs: Number.isFinite(startedMs) ? Date.now() - startedMs : 0,
      };
    });
  }

  markSegmentFailed(segmentId, error) {
    const message = error instanceof Error ? error.message : String(error);
    return this.mutate((s) => {
      const prior = s.segments[segmentId] ?? {};
      s.segments[segmentId] = {
        ...prior,
        id: segmentId,
        status: "failed",
        failedAt: new Date().toISOString(),
        error: message,
      };
      s.errors.push({
        at: new Date().toISOString(),
        segmentId,
        message,
      });
    });
  }

  recordWorkerStopped(workerNum) {
    return this.mutate((s) => {
      if (!s.stoppedWorkers.includes(workerNum)) {
        s.stoppedWorkers.push(workerNum);
      }
    });
  }

  recordWorkerRestored(workerNum) {
    return this.mutate((s) => {
      s.stoppedWorkers = s.stoppedWorkers.filter((w) => w !== workerNum);
    });
  }

  recordScenario(scenarioKey, patch) {
    return this.mutate((s) => {
      s.scenarios[scenarioKey] = {
        ...(s.scenarios[scenarioKey] ?? {}),
        ...redactSensitive(patch),
        updatedAt: new Date().toISOString(),
      };
    });
  }

  recordCustomer(customerKey, patch) {
    return this.mutate((s) => {
      s.customers[customerKey] = {
        ...(s.customers[customerKey] ?? {}),
        ...redactSensitive(patch),
        updatedAt: new Date().toISOString(),
      };
    });
  }

  recordRamSample(sample) {
    return this.mutate((s) => {
      s.ramSamples.push({
        at: new Date().toISOString(),
        ...sample,
      });
    });
  }

  recordScreenshot(entry) {
    return this.mutate((s) => {
      s.screenshots.push(entry);
    });
  }
}
