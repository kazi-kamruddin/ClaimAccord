import { spawn } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { redactSensitive } from "./checkpoint.mjs";
import { focusWindow } from "./windows-focus.mjs";

const VIEWER_SCRIPT_PATH = path.join(path.dirname(fileURLToPath(import.meta.url)), "terminal-viewer.ps1");

const TERMINAL_SECRET_PATTERNS = [
  [/([A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})/g, "[redacted-email]"],
  [/\b(passphrase|password|recoverySecret|encryptionKey|otp|demoCode)\s*[:=]\s*["']?[^"'\s,}]+["']?/gi, "$1=[REDACTED]"],
];

export function sanitizeTerminalText(input) {
  let text = typeof input === "string" ? input : JSON.stringify(redactSensitive(input));
  if (!text) return "";
  for (const [pattern, replacement] of TERMINAL_SECRET_PATTERNS) {
    text = text.replace(pattern, replacement);
  }
  return text;
}

export class PresentationTerminal {
  constructor({ runDir, enabled = true, foregroundSwitch = true } = {}) {
    this.logsDir = path.join(runDir, "logs");
    mkdirSync(this.logsDir, { recursive: true });
    this.feedPath = path.join(this.logsDir, "presentation-terminal.jsonl");
    this.windowInfoPath = path.join(this.logsDir, "presentation-terminal-window.json");
    this.enabled = Boolean(enabled && process.platform === "win32");
    this.foregroundSwitch = Boolean(foregroundSwitch);
    this.child = null;
    this.windowInfo = null;
  }

  _appendEvent(event) {
    try {
      appendFileSync(this.feedPath, `${JSON.stringify({ at: new Date().toISOString(), ...event })}\n`, "utf8");
    } catch {
      // Non-fatal presentation feed error
    }
  }

  _readWindowInfo() {
    if (!existsSync(this.windowInfoPath)) return null;
    try {
      const parsed = JSON.parse(readFileSync(this.windowInfoPath, "utf8"));
      if (parsed && (parsed.hwnd || parsed.pid)) {
        this.windowInfo = parsed;
        return parsed;
      }
    } catch {
      // Retry on next tick if writer was mid-flush
    }
    return null;
  }

  async ensureOpen() {
    if (!this.enabled) return false;
    if (this.child && !this.child.killed && this.child.exitCode === null) {
      return true;
    }
    writeFileSync(this.feedPath, "", "utf8");
    try {
      this.child = spawn(
        "powershell.exe",
        [
          "-NoProfile",
          "-NoLogo",
          "-ExecutionPolicy",
          "Bypass",
          "-File",
          VIEWER_SCRIPT_PATH,
          "-FeedPath",
          this.feedPath,
          "-WindowInfoPath",
          this.windowInfoPath,
          "-ParentPid",
          String(process.pid),
        ],
        {
          detached: true,
          windowsHide: false,
          stdio: "ignore",
        },
      );
      this.child.unref();
    } catch {
      this.child = null;
      return false;
    }

    const started = Date.now();
    while (Date.now() - started < 4500) {
      if (this._readWindowInfo()) break;
      await new Promise((r) => setTimeout(r, 120));
    }
    return Boolean(this.child);
  }

  async focus() {
    if (!this.enabled || !this.foregroundSwitch) return false;
    await this.ensureOpen();
    const info = this.windowInfo ?? this._readWindowInfo();
    if (info?.hwnd) {
      if (focusWindow("hwnd", { enabled: true, hwnd: info.hwnd })) return true;
    }
    if (info?.pid ?? this.child?.pid) {
      return focusWindow("pid", { enabled: true, pid: info?.pid ?? this.child?.pid });
    }
    return false;
  }

  async writeBanner(title, subtitle = "") {
    if (!this.enabled) return;
    await this.focus();
    this._appendEvent({
      kind: "banner",
      title: sanitizeTerminalText(title),
      subtitle: sanitizeTerminalText(subtitle),
    });
  }

  async writeCommand(commandLine) {
    if (!this.enabled) return;
    await this.focus();
    this._appendEvent({
      kind: "command",
      text: sanitizeTerminalText(commandLine),
    });
  }

  writeChunk(stream, text) {
    if (!this.enabled || !text) return;
    this._appendEvent({
      kind: stream === "stderr" ? "stderr" : "stdout",
      text: sanitizeTerminalText(text),
    });
  }

  writeResult(code, durationMs) {
    if (!this.enabled) return;
    this._appendEvent({
      kind: "result",
      code: Number(code),
      durationMs: Math.max(0, Math.round(durationMs)),
    });
  }

  async close() {
    if (!this.enabled) return;
    this._appendEvent({ kind: "close" });
    await new Promise((r) => setTimeout(r, 350));
    if (this.child && this.child.exitCode === null) {
      try {
        process.kill(this.child.pid);
      } catch {
        // Already exited
      }
    }
    this.child = null;
    this.windowInfo = null;
  }
}
