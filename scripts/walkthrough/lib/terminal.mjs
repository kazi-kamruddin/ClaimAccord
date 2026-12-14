import { spawn } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { REPO_ROOT } from "./config.mjs";
import { PresentationTerminal, sanitizeTerminalText } from "./terminal-presenter.mjs";
import { focusWindow } from "./windows-focus.mjs";

export function parseR2StatusOutput(text) {
  const fields = {};
  for (const rawLine of String(text).split(/\r?\n/)) {
    const match = /^\s*([A-Za-z0-9_]+)\s*:\s*(.*?)\s*$/.exec(rawLine);
    if (match) {
      fields[match[1]] = match[2];
    }
  }
  const rawAvail = fields.AvailableMemoryMiB ?? fields.AvailableMemoryMB;
  const rawFloor = fields.BusinessWriteFloorMiB ?? fields.BusinessWriteFloorMB;
  const rawLifecycle = fields.LifecycleFloorMiB;
  const rawScreenshot = fields.ScreenshotFloorMiB;
  const availableMb = rawAvail !== undefined ? Number(rawAvail) : null;
  const floorMb = rawFloor !== undefined ? Number(rawFloor) : 700;
  const lifecycleFloorMiB = rawLifecycle !== undefined ? Number(rawLifecycle) : 500;
  const screenshotFloorMiB = rawScreenshot !== undefined ? Number(rawScreenshot) : 900;
  const workers = fields.Workers
    ? fields.Workers.split(",").map((s) => s.trim()).filter(Boolean)
    : [];
  return {
    status: fields.Status ?? "UNKNOWN",
    channel: fields.Channel ?? "",
    expectedSequence: fields.ExpectedSequence ? Number(fields.ExpectedSequence) : null,
    timingProfile: fields.TimingProfile ?? "",
    containers: fields.Containers ?? "",
    workers,
    adapterListeners: fields.AdapterListeners ?? "",
    web: fields.Web ?? "",
    memoryProfile: fields.MemoryProfile ?? "standard",
    memoryProfileSync: fields.MemoryProfileSync ?? "unavailable",
    availableMemoryMb: Number.isFinite(availableMb) ? availableMb : null,
    lifecycleFloorMiB: Number.isFinite(lifecycleFloorMiB) ? lifecycleFloorMiB : 500,
    businessWriteFloorMb: Number.isFinite(floorMb) ? floorMb : 700,
    screenshotFloorMiB: Number.isFinite(screenshotFloorMiB) ? screenshotFloorMiB : 900,
    businessMemoryReady: /^true$/i.test(fields.BusinessMemoryReady ?? ""),
  };
}

export function parseLiveE4Output(text) {
  const rows = [];
  let s1Go = null;
  let s5Go = null;
  for (const line of String(text).split(/\r?\n/)) {
    const m =
      /^(S[1-9][AB]?_[^\s|]+|BACKUP_[^\s|]+)\s*\|\s*BDT\s*([\d.]+)\s*\|\s*risk:\s*([\d.]+)%\s*\|\s*conf:\s*(\[[^\]]*\])\s*\|\s*ood:\s*(true|false)\s*\|\s*Round1:\s*([A-Z_]+)/.exec(
        line.trim(),
      );
    if (m) {
      rows.push({
        id: m[1],
        bdt: m[2],
        riskPercent: Number(m[3]),
        conformalSet: JSON.parse(m[4]),
        ood: m[5] === "true",
        round1: m[6],
      });
    }
    const goMatch = /Go\/No-Go Check:\s*S1=([^|]+)\|\s*S5=(.+)/.exec(line);
    if (goMatch) {
      s1Go = goMatch[1].trim() === "GO";
      s5Go = goMatch[2].trim() === "GO";
    }
  }
  return { rows, s1Go, s5Go };
}

export function createTamperedDossier(sourceObj, poishaDelta = 1) {
  const copy = structuredClone(sourceObj);
  if (copy.sections?.claim?.amountMinor !== undefined) {
    copy.sections.claim.amountMinor += poishaDelta;
  } else if (copy.claim?.amountMinor !== undefined) {
    copy.claim.amountMinor += poishaDelta;
  } else {
    throw new Error("Dossier object does not contain claim.amountMinor to tamper.");
  }
  return copy;
}

export class TerminalRunner {
  constructor({ runDir, checkpoint, foregroundSwitch = true, presentationTerminal = false, presenter = null }) {
    this.logsDir = path.join(runDir, "logs");
    mkdirSync(this.logsDir, { recursive: true });
    this.checkpoint = checkpoint;
    this.foregroundSwitch = foregroundSwitch;
    this.presenter =
      presenter ??
      (presentationTerminal
        ? new PresentationTerminal({ runDir, enabled: true, foregroundSwitch })
        : null);
    this.cmdCounter = readdirSync(this.logsDir).reduce((highest, file) =>
      Math.max(highest, Number(/^(\d+)-/.exec(file)?.[1] ?? 0)), 0);
  }

  async banner(title, subtitle = "", { showTerminal = false } = {}) {
    if (this.presenter && showTerminal) {
      await this.presenter.writeBanner(title, subtitle);
    } else if (!this.presenter && showTerminal && this.foregroundSwitch) {
      focusWindow("console", { enabled: true });
    }
    const bar = "=".repeat(76);
    console.log(`\n${bar}`);
    console.log(`  ${title}`);
    if (subtitle) console.log(`  ${subtitle}`);
    console.log(`${bar}\n`);
  }

  async writePresenterOutput(title, bodyText) {
    if (this.presenter) {
      if (title) await this.presenter.writeBanner(title);
      if (bodyText) this.presenter.writeChunk("stdout", `${bodyText}\n`);
    }
  }

  async closePresenter() {
    if (this.presenter) {
      await this.presenter.close();
    }
  }

  async runCommand(command, args, { label = command, logName, allowNonZero = false, timeoutMs = 300_000, quietTerminal = false } = {}) {
    this.cmdCounter++;
    const cmdLine = `${command} ${args.join(" ")}`;
    if (this.presenter && !quietTerminal) {
      await this.presenter.writeBanner(label);
      await this.presenter.writeCommand(cmdLine);
    } else if (!this.presenter && this.foregroundSwitch && !quietTerminal) {
      focusWindow("console", { enabled: true });
    }
    const stamp = String(this.cmdCounter).padStart(3, "0");
    const safeName = (logName || label).replace(/[^A-Za-z0-9._-]+/g, "_");
    const logPath = path.join(this.logsDir, `${stamp}-${safeName}.log`);

    console.log(`$ ${sanitizeTerminalText(cmdLine)}`);
    const started = Date.now();
    const { code, stdout, stderr } = await new Promise((resolve, reject) => {
      const child = spawn(command, args, {
        cwd: REPO_ROOT,
        windowsHide: true,
        stdio: ["ignore", "pipe", "pipe"],
      });
      let out = "";
      let err = "";
      const timer = setTimeout(() => {
        child.kill();
        reject(new Error(`Command timed out after ${timeoutMs}ms: ${label}`));
      }, timeoutMs);
      child.stdout.on("data", (chunk) => {
        const text = chunk.toString("utf8");
        out += text;
        process.stdout.write(text);
        if (this.presenter && !quietTerminal) {
          this.presenter.writeChunk("stdout", text);
        }
      });
      child.stderr.on("data", (chunk) => {
        const text = chunk.toString("utf8");
        err += text;
        process.stderr.write(text);
        if (this.presenter && !quietTerminal) {
          this.presenter.writeChunk("stderr", text);
        }
      });
      child.on("error", (error) => {
        clearTimeout(timer);
        reject(error);
      });
      // R2 services inherit the startup pipes and outlive their supervisor.
      const supervisor = args.some(a => /r2-demo\.ps1$/i.test(a)) &&
        args.some(a => /^(Start|RestartWorker)$/i.test(a));
      child.once(supervisor ? "exit" : "close", (exitCode) => {
        clearTimeout(timer);
        if (supervisor) {
          child.stdout.destroy();
          child.stderr.destroy();
        }
        resolve({ code: exitCode ?? 1, stdout: out, stderr: err });
      });
    });

    const elapsedMs = Date.now() - started;
    if (this.presenter && !quietTerminal) {
      this.presenter.writeResult(code, elapsedMs);
    }

    writeFileSync(
      logPath,
      `$ ${command} ${args.join(" ")}\nexit=${code} (${elapsedMs}ms)\n\n--- STDOUT ---\n${stdout}\n--- STDERR ---\n${stderr}\n`,
      "utf8",
    );

    if (code !== 0 && !allowNonZero) {
      throw new Error(`Command "${label}" failed (exit ${code}). Log: ${logPath}`);
    }
    return { code, stdout, stderr, logPath };
  }

  runPowerShell(args, options) {
    return this.runCommand(
      "powershell.exe",
      ["-NoProfile", "-ExecutionPolicy", "Bypass", ...args],
      options,
    );
  }

  async checkR2Status(label = "status", { quietTerminal = false } = {}) {
    const res = await this.runPowerShell(["-File", ".\\scripts\\r2-demo.ps1", "Status"], {
      label: `r2-demo Status (${label})`,
      logName: `r2-status-${label}`,
      quietTerminal,
    });
    const parsed = parseR2StatusOutput(res.stdout);
    this.checkpoint?.recordRamSample({ label, ...parsed });
    return { ...parsed, logPath: res.logPath };
  }

  async stopWorker(workerNum) {
    this.checkpoint?.recordWorkerStopped(workerNum);
    return this.runPowerShell(
      ["-File", ".\\scripts\\r2-demo.ps1", "StopWorker", "-Worker", String(workerNum)],
      { label: `Stop Oracle worker ${workerNum}`, logName: `stop-worker-${workerNum}` },
    );
  }

  async restartWorker(workerNum) {
    const res = await this.runPowerShell(
      ["-File", ".\\scripts\\r2-demo.ps1", "RestartWorker", "-Worker", String(workerNum)],
      { label: `Restart Oracle worker ${workerNum}`, logName: `restart-worker-${workerNum}` },
    );
    this.checkpoint?.recordWorkerRestored(workerNum);
    return res;
  }

  async ensureWorkerTopology(expectedWorkerNums, label = "topology") {
    const expected = [...new Set(expectedWorkerNums)].sort((a, b) => a - b);
    const expectedNames = expected.map((n) => `oracle${n}`);
    const pre = await this.checkR2Status(`${label}-pre`, { quietTerminal: true });
    const activeNums = new Set(
      (pre.workers ?? [])
        .map((name) => /^oracle([1-3])$/.exec(name)?.[1])
        .filter(Boolean)
        .map(Number),
    );

    const errs = [];
    for (const n of expected) {
      if (!activeNums.has(n)) {
        try {
          await this.restartWorker(n);
        } catch (err) {
          errs.push(`restart worker ${n}: ${err.message}`);
        }
      }
    }
    for (const n of [1, 2, 3]) {
      if (!expected.includes(n) && activeNums.has(n)) {
        try {
          await this.stopWorker(n);
        } catch (err) {
          errs.push(`stop worker ${n}: ${err.message}`);
        }
      }
    }

    if (errs.length > 0) {
      throw new Error(`Worker topology transition (${label} -> [${expectedNames.join(", ")}]) failed: ${errs.join("; ")}`);
    }

    const post = await this.checkR2Status(`${label}-verified`);
    const postSorted = [...(post.workers ?? [])].sort();
    if (
      postSorted.length !== expectedNames.length ||
      postSorted.some((name, idx) => name !== expectedNames[idx])
    ) {
      throw new Error(
        `Worker topology verification failed (${label}): expected [${expectedNames.join(", ")}], observed [${postSorted.join(", ")}] (status=${post.status}).`,
      );
    }
    return post;
  }

  async restoreAllWorkersVerified(label = "restore-3of3") {
    const post = await this.ensureWorkerTopology([1, 2, 3], label);
    if (post.status !== "HEALTHY") {
      throw new Error(
        `Restored all 3 Oracle workers but stack status is ${post.status} instead of HEALTHY (RAM=${post.availableMemoryMb} MB).`,
      );
    }
    return post;
  }

  async ensureWorkersRestored() {
    const stopped = [...(this.checkpoint?.state?.stoppedWorkers ?? [])];
    if (stopped.length === 0) return [];
    const post = await this.restoreAllWorkersVerified("cleanup");
    return post.workers;
  }

  async exportReadback(claimId, outPath) {
    return this.runCommand(
      "node",
      ["scripts/export-dossier-readback.mjs", claimId, "--output", outPath],
      { label: `Export peer readback for ${claimId}`, logName: `export-readback-${claimId}` },
    );
  }

  async verifyDossier(dossierPath, readbackPath, { requireReadback = true, allowFailure = false, logName } = {}) {
    const args = ["-B", "tools/verify-dossier/verify_dossier.py", dossierPath];
    if (readbackPath) {
      args.push("--readback", readbackPath);
      if (requireReadback) args.push("--require-readback");
    }
    return this.runCommand("python", args, {
      label: `Verify dossier (${path.basename(dossierPath)})`,
      logName: logName || `verify-${path.basename(dossierPath, ".json")}`,
      allowNonZero: allowFailure,
    });
  }

  async inspectOracleProof(jsonPath, labelName) {
    return this.runCommand(
      "node",
      ["data/dev-lite/hands-on-readiness/inspect-oracle-proof.mjs", jsonPath],
      { label: `Inspect Oracle E4 proof (${labelName})`, logName: `inspect-proof-${labelName}` },
    );
  }

  createTamperedCopy(sourcePath, tamperedPath) {
    const src = JSON.parse(readFileSync(sourcePath, "utf8"));
    const tampered = createTamperedDossier(src, 1);
    writeFileSync(tamperedPath, `${JSON.stringify(tampered, null, 2)}\n`, "utf8");
    return tamperedPath;
  }
}
