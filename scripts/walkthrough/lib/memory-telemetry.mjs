import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { freemem } from "node:os";
import path from "node:path";
import { MIB, bytesToMiB, resolveMemoryProfile } from "../../lib/memory-profile.mjs";

const PRESSURE_DROP_MIB = 250;
const MAX_EVENTS = 500;

function createBucketStats() {
  return {
    sampleCount: 0,
    minAvailableMiB: null,
    maxAvailableMiB: null,
    sumAvailableMiB: 0,
    peakProcessRssMiB: 0,
    timeBelow700MiBMs: 0,
    timeBelow600MiBMs: 0,
    lowMemoryPressureEvents: 0,
    memoryWaitCount: 0,
    totalMemoryWaitMs: 0,
    memoryRefusalCount: 0,
    memoryRetryCount: 0,
    serviceMemoryFailures: 0,
  };
}

function finalizeBucket(bucket) {
  return {
    sampleCount: bucket.sampleCount,
    minAvailableMiB: bucket.minAvailableMiB,
    avgAvailableMiB:
      bucket.sampleCount > 0 ? Math.round((bucket.sumAvailableMiB / bucket.sampleCount) * 10) / 10 : null,
    maxAvailableMiB: bucket.maxAvailableMiB,
    peakProcessRssMiB: bucket.peakProcessRssMiB,
    timeBelow700MiBMs: bucket.timeBelow700MiBMs,
    timeBelow600MiBMs: bucket.timeBelow600MiBMs,
    lowMemoryPressureEvents: bucket.lowMemoryPressureEvents,
    memoryWaitCount: bucket.memoryWaitCount,
    totalMemoryWaitMs: bucket.totalMemoryWaitMs,
    memoryRefusalCount: bucket.memoryRefusalCount,
    memoryRetryCount: bucket.memoryRetryCount,
    serviceMemoryFailures: bucket.serviceMemoryFailures,
  };
}

export class MemoryTelemetry {
  constructor({
    runDir = null,
    memoryProfile = "standard",
    sampleIntervalMs = 5_000,
    availableMemory = freemem,
    now = Date.now,
  } = {}) {
    this.runDir = runDir;
    this.memoryProfile = resolveMemoryProfile(memoryProfile);
    this.sampleIntervalMs = sampleIntervalMs;
    this.availableMemory = availableMemory;
    this.now = now;
    this.startedAt = new Date(this.now()).toISOString();
    this.stoppedAt = null;
    this.currentSegmentId = "startup";
    this.global = createBucketStats();
    this.segments = {};
    this.events = [];
    this.timer = null;
    this.lastSampleAtMs = null;
    this.lastAvailableMiB = null;
  }

  _bucket(segmentId = this.currentSegmentId) {
    const key = segmentId || "global";
    if (!this.segments[key]) {
      this.segments[key] = createBucketStats();
    }
    return this.segments[key];
  }

  _pushEvent(event) {
    if (this.events.length >= MAX_EVENTS) return;
    this.events.push({
      at: new Date(this.now()).toISOString(),
      segmentId: this.currentSegmentId,
      ...event,
    });
  }

  setSegment(segmentId) {
    this.currentSegmentId = segmentId || "unknown";
    this._bucket(this.currentSegmentId);
    this.recordSample();
  }

  start() {
    if (this.timer) return;
    this.recordSample();
    this.timer = setInterval(() => {
      try {
        this.recordSample();
      } catch {
        // Never crash walkthrough from background telemetry tick
      }
    }, this.sampleIntervalMs);
    this.timer.unref?.();
  }

  stop() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    this._accumulateElapsed(this.now());
    this.stoppedAt = new Date(this.now()).toISOString();
    return this.snapshot();
  }

  _accumulateElapsed(nowMs) {
    if (this.lastSampleAtMs === null || this.lastAvailableMiB === null) return;
    const rawDelta = Math.max(0, nowMs - this.lastSampleAtMs);
    const boundedDelta = Math.min(rawDelta, this.sampleIntervalMs * 2);
    const segBucket = this._bucket(this.currentSegmentId);
    if (this.lastAvailableMiB < 700) {
      this.global.timeBelow700MiBMs += boundedDelta;
      segBucket.timeBelow700MiBMs += boundedDelta;
    }
    if (this.lastAvailableMiB < 600) {
      this.global.timeBelow600MiBMs += boundedDelta;
      segBucket.timeBelow600MiBMs += boundedDelta;
    }
  }

  recordSample(explicitBytes) {
    const nowMs = this.now();
    this._accumulateElapsed(nowMs);
    const bytes = explicitBytes !== undefined ? explicitBytes : this.availableMemory();
    const availableMiB = bytesToMiB(bytes);
    const rssMiB = Math.floor(process.memoryUsage().rss / MIB);
    const segBucket = this._bucket(this.currentSegmentId);

    for (const bucket of [this.global, segBucket]) {
      bucket.sampleCount++;
      bucket.sumAvailableMiB += availableMiB;
      bucket.minAvailableMiB =
        bucket.minAvailableMiB === null ? availableMiB : Math.min(bucket.minAvailableMiB, availableMiB);
      bucket.maxAvailableMiB =
        bucket.maxAvailableMiB === null ? availableMiB : Math.max(bucket.maxAvailableMiB, availableMiB);
      bucket.peakProcessRssMiB = Math.max(bucket.peakProcessRssMiB, rssMiB);
    }

    const sharpDrop =
      this.lastAvailableMiB !== null && this.lastAvailableMiB - availableMiB >= PRESSURE_DROP_MIB;
    if (availableMiB < 600 || sharpDrop) {
      this.global.lowMemoryPressureEvents++;
      segBucket.lowMemoryPressureEvents++;
      this._pushEvent({
        kind: "pressure",
        availableMiB,
        previousMiB: this.lastAvailableMiB,
        reason: availableMiB < 600 ? "below_600_mib" : "rapid_drop",
      });
    }

    this.lastSampleAtMs = nowMs;
    this.lastAvailableMiB = availableMiB;
    return availableMiB;
  }

  recordWait({ segmentId = this.currentSegmentId, component, label, waitedMs, initialMiB, finalMiB, requiredMiB }) {
    const bucket = this._bucket(segmentId);
    for (const target of [this.global, bucket]) {
      target.memoryWaitCount++;
      target.totalMemoryWaitMs += Math.max(0, Math.round(waitedMs ?? 0));
    }
    this._pushEvent({
      kind: "wait",
      segmentId,
      component: component ?? "Walkthrough write guard",
      label,
      waitedMs: Math.round(waitedMs ?? 0),
      initialMiB,
      finalMiB,
      requiredMiB,
    });
  }

  recordRefusal({
    segmentId = this.currentSegmentId,
    component,
    availableMiB,
    requiredMiB,
    detail,
    retried = false,
  }) {
    const bucket = this._bucket(segmentId);
    for (const target of [this.global, bucket]) {
      target.memoryRefusalCount++;
      if (retried) target.memoryRetryCount++;
    }
    this._pushEvent({
      kind: "refusal",
      segmentId,
      component,
      availableMiB,
      requiredMiB,
      retried,
      detail,
    });
  }

  recordFailure({ segmentId = this.currentSegmentId, component, message, availableMiB = bytesToMiB(this.availableMemory()) }) {
    const isMemoryFailure = /700\s*Mi?B|600\s*Mi?B|memory floor|ORACLE_MEMORY_FLOOR|PUBLISHER_MEMORY_FLOOR/i.test(
      String(message ?? ""),
    );
    const bucket = this._bucket(segmentId);
    if (isMemoryFailure) {
      this.global.serviceMemoryFailures++;
      bucket.serviceMemoryFailures++;
    }
    this._pushEvent({
      kind: isMemoryFailure ? "memory_failure" : "segment_failure",
      segmentId,
      component: component ?? segmentId,
      availableMiB,
      message: String(message ?? ""),
    });
    return isMemoryFailure;
  }

  snapshot() {
    const perSegment = {};
    for (const [segId, bucket] of Object.entries(this.segments)) {
      perSegment[segId] = finalizeBucket(bucket);
    }
    return {
      schemaVersion: 1,
      memoryProfile: {
        id: this.memoryProfile.id,
        cliName: this.memoryProfile.cliName,
        lifecycleMemoryFloorMiB: this.memoryProfile.lifecycleMemoryFloorMiB,
        writeMemoryFloorMiB: this.memoryProfile.writeMemoryFloorMiB,
        screenshotMemoryFloorMiB: this.memoryProfile.screenshotMemoryFloorMiB,
        recommendedWarmedHeadroomMiB: this.memoryProfile.recommendedWarmedHeadroomMiB,
        recommendedPreStartHeadroomMiB: this.memoryProfile.recommendedPreStartHeadroomMiB,
      },
      startedAt: this.startedAt,
      stoppedAt: this.stoppedAt,
      sampleIntervalMs: this.sampleIntervalMs,
      global: finalizeBucket(this.global),
      perSegment,
      events: [...this.events],
    };
  }

  writeReport(targetRunDir = this.runDir) {
    if (!targetRunDir) return null;
    mkdirSync(targetRunDir, { recursive: true });
    const outPath = path.join(targetRunDir, "memory-telemetry.json");
    const tmpPath = `${outPath}.tmp.${process.pid}`;
    writeFileSync(tmpPath, `${JSON.stringify(this.snapshot(), null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
    renameSync(tmpPath, outPath);
    return outPath;
  }
}
