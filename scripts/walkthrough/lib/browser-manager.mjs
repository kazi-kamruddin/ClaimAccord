import { existsSync, mkdirSync, renameSync } from "node:fs";
import { freemem } from "node:os";
import { createRequire } from "node:module";
import path from "node:path";
import { BASE_URL, REPO_ROOT } from "./config.mjs";
import { pause } from "./pacing.mjs";
import { focusWindow } from "./windows-focus.mjs";

const requireFromWeb = createRequire(path.join(REPO_ROOT, "apps/web/package.json"));

function loadChromium() {
  const pw = requireFromWeb("@playwright/test");
  return pw.chromium;
}

export class BrowserManager {
  constructor({
    runDir,
    pace = "fast",
    recordVideo = false,
    foregroundSwitch = true,
    maxIdleContexts = 2,
  }) {
    this.runDir = runDir;
    this.storageDir = path.join(runDir, "storage");
    this.videosDir = path.join(runDir, "videos");
    this.downloadsDir = path.join(runDir, "downloads");
    mkdirSync(this.storageDir, { recursive: true });
    mkdirSync(this.downloadsDir, { recursive: true });
    if (recordVideo) mkdirSync(this.videosDir, { recursive: true });
    this.pace = pace;
    this.recordVideo = recordVideo;
    this.foregroundSwitch = foregroundSwitch;
    this.maxIdleContexts = maxIdleContexts;
    this.browser = null;
    this.contexts = new Map(); // roleKey -> { context, page, lastUsedAt, persistentCategory }
    this.panelMode = false;
  }

  async launch() {
    if (this.browser) return this.browser;
    const chromium = loadChromium();
    this.browser = await chromium.launch({
      channel: "msedge",
      headless: false,
      args: [
        "--window-position=40,20",
        "--window-size=1440,900",
        "--disable-extensions",
        "--disable-background-networking",
        "--disable-component-update",
        "--renderer-process-limit=2",
        "--disable-features=msEdgeSidebarV2,Translate,OptimizationHints",
      ],
    });
    return this.browser;
  }

  storagePath(roleKey) {
    return path.join(this.storageDir, `${roleKey}.json`);
  }

  setPanelMode(enabled) {
    this.panelMode = Boolean(enabled);
  }

  async saveStorage(roleKey) {
    const entry = this.contexts.get(roleKey);
    if (!entry) return;
    const file = this.storagePath(roleKey);
    await entry.context.storageState({ path: file + ".tmp" });
    renameSync(file + ".tmp", file);
  }

  async closeContext(roleKey) {
    const entry = this.contexts.get(roleKey);
    if (!entry) return;
    try {
      await this.saveStorage(roleKey);
    } catch {
      // Ignore storage flush error during teardown if page/context already closed
    }
    this.contexts.delete(roleKey);
    await entry.context.close().catch(() => undefined);
  }

  async closeAuditorContexts() {
    const auditorKeys = [...this.contexts.keys()].filter((k) => k.startsWith("auditor"));
    for (const k of auditorKeys) {
      await this.closeContext(k);
    }
  }

  async closeAllContexts() {
    for (const key of [...this.contexts.keys()]) {
      await this.closeContext(key);
    }
  }

  async evictIfNeeded(keepKey) {
    const limit = this.panelMode ? (freemem() > 1400 * 1048576 ? 5 : 1) : this.maxIdleContexts;
    while (this.contexts.size > limit) {
      let oldestKey = null;
      let oldestTime = Infinity;
      for (const [key, entry] of this.contexts.entries()) {
        if (key === keepKey) continue;
        if (entry.lastUsedAt < oldestTime) {
          oldestTime = entry.lastUsedAt;
          oldestKey = key;
        }
      }
      if (!oldestKey) break;
      await this.closeContext(oldestKey);
    }
  }

  async getRolePage(roleKey, { authenticateFn, expectedIdentity, expectedWorkspace } = {}) {
    await this.launch();
    let entry = this.contexts.get(roleKey);
    if (!entry) {
      const storageFile = this.storagePath(roleKey);
      const context = await this.browser.newContext({
        baseURL: BASE_URL,
        viewport: { width: 1440, height: 860 },
        acceptDownloads: true,
        ...(existsSync(storageFile) ? { storageState: storageFile } : {}),
        ...(this.recordVideo
          ? { recordVideo: { dir: path.join(this.videosDir, roleKey), size: { width: 1440, height: 860 } } }
          : {}),
      });
      context.setDefaultTimeout(35_000);
      context.setDefaultNavigationTimeout(45_000);
      const page = await context.newPage();
      entry = { context, page, lastUsedAt: Date.now() };
      this.contexts.set(roleKey, entry);
      await this.evictIfNeeded(roleKey);
    }

    entry.lastUsedAt = Date.now();
    const { page } = entry;
    await page.bringToFront();
    focusWindow("edge", { enabled: this.foregroundSwitch });

    if (expectedWorkspace) {
      const targetUrl = `/workspace/${expectedWorkspace}`;
      const currentPath = (() => {
        try {
          return new URL(page.url()).pathname;
        } catch {
          return "";
        }
      })();
      if (!currentPath.startsWith(targetUrl)) {
        await page.goto(targetUrl);
      }
      const identitySidebar = page.getByRole("complementary", { name: "Workspace" });
      await identitySidebar.waitFor({state:"visible", timeout:2000}).catch(() => {});
      const needsAuth = !(await identitySidebar.isVisible().catch(() => false)) ||
        (expectedIdentity && !(await identitySidebar.getByText(expectedIdentity, { exact: true }).isVisible().catch(() => false)));

      if (needsAuth) {
        if (!authenticateFn) {
          throw new Error(`Role "${roleKey}" is not authenticated and no authenticateFn was supplied.`);
        }
        await authenticateFn(page);
        await this.saveStorage(roleKey);
      }
    }

    await pause(this.pace, "roleSwitchSettleMs");
    return page;
  }

  async close() {
    await this.closeAllContexts();
    if (this.browser) {
      await this.browser.close().catch(() => undefined);
      this.browser = null;
    }
  }
}
