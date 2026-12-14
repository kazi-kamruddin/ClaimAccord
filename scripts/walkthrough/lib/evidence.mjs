import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { redactSensitive } from "./checkpoint.mjs";

export class EvidenceCollector {
  constructor({ runDir, checkpoint }) {
    this.runDir = runDir;
    this.checkpoint = checkpoint;
    this.screenshotsDir = path.join(runDir, "screenshots");
    this.dossiersDir = path.join(runDir, "dossiers");
    this.downloadsDir = path.join(runDir, "downloads");
    mkdirSync(this.screenshotsDir, { recursive: true });
    mkdirSync(this.dossiersDir, { recursive: true });
    mkdirSync(this.downloadsDir, { recursive: true });
    this.screenshotCounter = checkpoint?.state?.screenshots?.length ?? 0;
  }

  async captureScreenshot(page, segmentId, label, { fullPage = false } = {}) {
    if (!page || page.isClosed()) return null;
    this.screenshotCounter++;
    const num = String(this.screenshotCounter).padStart(3, "0");
    const safeLabel = label.replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^-|-$/g, "");
    const fileName = `${num}-${segmentId}-${safeLabel}.png`;
    const filePath = path.join(this.screenshotsDir, fileName);
    await page.screenshot({ path: filePath, fullPage });
    const entry = {
      index: this.screenshotCounter,
      segmentId,
      label,
      filePath,
      capturedAt: new Date().toISOString(),
    };
    this.checkpoint?.recordScreenshot(entry);
    return entry;
  }

  dossierPath(name) {
    return path.join(this.dossiersDir, name);
  }

  writeReports() {
    const state = redactSensitive(this.checkpoint.state);
    for (const segment of Object.values(state.segments ?? {})) {
      if (segment.status === "completed") {
        delete segment.error;
        delete segment.failedAt;
      }
    }
    const summaryPath = path.join(this.runDir, "summary.json");
    writeFileSync(summaryPath, `${JSON.stringify(state, null, 2)}\n`, "utf8");

    const lines = [
      `# Block-Insure Walkthrough Recording Index (${state.profile})`,
      "",
      `- **Run ID:** \`${state.runId}\``,
      `- **Profile / Pace:** \`${state.profile}\` / \`${state.pace}\``,
      `- **Service Date:** \`${state.serviceDate}\``,
      `- **Memory Profile:** \`${state.memoryProfile ?? "standard"}\` (${state.writeMemoryFloorMiB ?? 700} MiB business-write floor)`,
      `- **Started:** ${state.startedAt}`,
      `- **Updated:** ${state.updatedAt}`,
      `- **Post-Stage-0 Restart Without -Onboarding:** ${state.restartedWithoutOnboarding}`,
      "",
      "## Segment Results",
      "",
      "| Segment | Status | Duration (s) | Notes |",
      "|---|---|---:|---|",
    ];

    for (const [id, seg] of Object.entries(state.segments ?? {})) {
      const secs = seg.durationMs ? (seg.durationMs / 1000).toFixed(1) : "—";
      const note = seg.error ? `Error: ${seg.error}` : seg.summary ?? "";
      lines.push(`| \`${id}\` | ${seg.status} | ${secs} | ${note.replaceAll("|", "/").replace(/\s+/g, " ")} |`);
    }

    lines.push("", "## Scenarios & Claim Artifacts", "");
    lines.push("| Scenario | Customer | Claim ID | Status | Payable BDT | Notes |");
    lines.push("|---|---|---|---|---:|---|");
    for (const [key, sc] of Object.entries(state.scenarios ?? {})) {
      lines.push(
        `| \`${key}\` | ${sc.customerName ?? "—"} | \`${sc.claimId ?? "—"}\` | ${sc.finalStatus ?? sc.status ?? "—"} | ${sc.payableBdt ?? "—"} | ${(sc.note ?? "").replaceAll("|", "/")} |`,
      );
    }

    const historicalItems = Object.values(state.historicalDemonstrations ?? {});
    if (historicalItems.length > 0) {
      lines.push("", "## Verified Historical Alternatives (Read-Only Retained Ledger)", "");
      lines.push("| Key | Claim ID | Block Height | Segment | Description |");
      lines.push("|---|---|---:|---|---|");
      for (const h of historicalItems) {
        lines.push(
          `| \`${h.key}\` | \`${h.claimId}\` | ${h.blockHeight ?? "—"} | \`${h.segmentId ?? "—"}\` | ${(h.description ?? "").replaceAll("|", "/")} |`,
        );
      }
    }

    lines.push("", "## RAM Telemetry", "");
    lines.push("| Label | Status | Available MiB | Floor MiB | Profile | Workers | Adapters |");
    lines.push("|---|---|---:|---:|---|---|---|");
    for (const ram of state.ramSamples ?? []) {
      lines.push(
        `| ${ram.label} | ${ram.status} | ${ram.availableMemoryMb ?? "—"} | ${ram.businessWriteFloorMb ?? 700} | ${ram.memoryProfile ?? state.memoryProfile ?? "standard"} | ${(ram.workers ?? []).join(", ")} | ${ram.adapterListeners ?? "—"} |`,
      );
    }

    if (state.telemetrySummary?.global) {
      const g = state.telemetrySummary.global;
      lines.push("", "## Memory Telemetry Summary", "");
      lines.push(
        `- **Samples:** ${g.sampleCount} | **Min / Avg / Max Available:** ${g.minAvailableMiB ?? "—"} / ${g.avgAvailableMiB ?? "—"} / ${g.maxAvailableMiB ?? "—"} MiB | **Peak Runner RSS:** ${g.peakProcessRssMiB ?? "—"} MiB`,
      );
      lines.push(
        `- **Time Below 700 MiB:** ${((g.timeBelow700MiBMs ?? 0) / 1000).toFixed(1)} s | **Time Below 600 MiB:** ${((g.timeBelow600MiBMs ?? 0) / 1000).toFixed(1)} s | **Pressure Events:** ${g.lowMemoryPressureEvents ?? 0}`,
      );
      lines.push(
        `- **Memory Waits / Total Wait:** ${g.memoryWaitCount ?? 0} / ${((g.totalMemoryWaitMs ?? 0) / 1000).toFixed(1)} s | **Refusals / Retries / Service Failures:** ${g.memoryRefusalCount ?? 0} / ${g.memoryRetryCount ?? 0} / ${g.serviceMemoryFailures ?? 0}`,
      );
      const segRows = Object.entries(state.telemetrySummary.perSegment ?? {});
      if (segRows.length > 0) {
        lines.push("", "| Segment | Samples | Min MiB | Avg MiB | Max MiB | <700s | <600s | Waits | Refusals | Retries |");
        lines.push("|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|");
        for (const [segId, s] of segRows) {
          lines.push(
            `| \`${segId}\` | ${s.sampleCount} | ${s.minAvailableMiB ?? "—"} | ${s.avgAvailableMiB ?? "—"} | ${s.maxAvailableMiB ?? "—"} | ${((s.timeBelow700MiBMs ?? 0) / 1000).toFixed(1)} | ${((s.timeBelow600MiBMs ?? 0) / 1000).toFixed(1)} | ${s.memoryWaitCount ?? 0} | ${s.memoryRefusalCount ?? 0} | ${s.memoryRetryCount ?? 0} |`,
          );
        }
      }
      if (existsSync(path.join(this.runDir, "memory-telemetry.json"))) {
        lines.push("", `- Memory Telemetry JSON: \`${path.join(this.runDir, "memory-telemetry.json")}\``);
      }
    }

    lines.push("", `## Screenshots (${(state.screenshots ?? []).length})`, "");
    for (const shot of state.screenshots ?? []) {
      lines.push(`- ${String(shot.index).padStart(3, "0")} [${shot.segmentId}] ${shot.label}: \`${path.basename(shot.filePath)}\``);
    }

    if (existsSync(path.join(this.runDir, "summary.json"))) {
      lines.push("", "## Output Files", "", `- Summary JSON: \`${summaryPath}\``);
    }

    const indexPath = path.join(this.runDir, "recording-index.md");
    writeFileSync(indexPath, `${lines.join("\n")}\n`, "utf8");
    return { summaryPath, indexPath };
  }
}
