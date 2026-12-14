import { pause, profileFor, resolveSpeed, sleepAbortable, smoothScrollIntoView, throwIfAborted } from "./pacing.mjs";

const SENSITIVE_PATTERNS = [
  [/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[protected-email]"],
  [/\b(?:passphrase|password|recovery\s*key|secret|salt)\s*[:=]\s*\S+/gi, "[protected]"],
  [/\b(?:0x)?[a-f0-9]{24,}\b/gi, (m) => `${m.slice(0, 8)}...`],
];

export function sanitizeOverlayText(value, maxLen = 140) {
  let text = String(value ?? "").replace(/\s+/g, " ").trim();
  if (!text) return "";
  for (const [pattern, replacement] of SENSITIVE_PATTERNS) {
    text = text.replace(pattern, replacement);
  }
  if (text.length > maxLen) {
    return `${text.slice(0, maxLen - 1)}…`;
  }
  return text;
}

export function formatElapsedMMSS(ms) {
  const totalSec = Math.max(0, Math.floor((Number.isFinite(ms) ? ms : 0) / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export function formatOracleWaitDetail(oracle) {
  if (!oracle || typeof oracle !== "object") {
    return "Awaiting independent Oracle responses";
  }
  const parts = [];
  if (Number.isFinite(Number(oracle.evidenceRound)) && Number(oracle.evidenceRound) > 0) {
    parts.push(`Round ${oracle.evidenceRound}`);
  }
  if (oracle.status) {
    parts.push(`Status: ${String(oracle.status).replace(/_/g, " ")}`);
  }
  const commitCount = Number.isFinite(Number(oracle.commitCount))
    ? Number(oracle.commitCount)
    : Array.isArray(oracle.commitments)
      ? oracle.commitments.length
      : null;
  const revealCount = Number.isFinite(Number(oracle.revealCount))
    ? Number(oracle.revealCount)
    : Array.isArray(oracle.reveals)
      ? oracle.reveals.length
      : null;
  const totalNodes = Number.isFinite(Number(oracle.totalOracles))
    ? Number(oracle.totalOracles)
    : Number.isFinite(Number(oracle.workerCount))
      ? Number(oracle.workerCount)
      : 3;
  const requiredQuorum = Number.isFinite(Number(oracle.requiredQuorum))
    ? Number(oracle.requiredQuorum)
    : 2;

  if (commitCount !== null) {
    parts.push(`Commits ${commitCount}/${totalNodes}`);
  }
  if (revealCount !== null) {
    parts.push(`Reveals ${revealCount}/${requiredQuorum}`);
  }
  if (parts.length === 0) {
    return "Awaiting independent Oracle responses";
  }
  return parts.join(" · ");
}

function rectsOverlap(a, b, pad = 12) {
  if (!a || !b) return false;
  return !(
    a.x + a.width + pad <= b.x ||
    b.x + b.width + pad <= a.x ||
    a.y + a.height + pad <= b.y ||
    b.y + b.height + pad <= a.y
  );
}

/**
 * Picks a non-overlapping corner for the presentation guidance overlay.
 * Avoids the sticky top bar and prefers bottom-right when free.
 */
export function chooseOverlayCorner(targetRect, viewport = { width: 1440, height: 860 }) {
  if (!targetRect || !Number.isFinite(targetRect.x) || !Number.isFinite(targetRect.y)) {
    return { corner: "bottom-right", dimmed: false };
  }
  const vw = Number.isFinite(viewport?.width) && viewport.width > 0 ? viewport.width : 1440;
  const vh = Number.isFinite(viewport?.height) && viewport.height > 0 ? viewport.height : 860;
  const boxW = Math.min(410, Math.round(vw * 0.34));
  const boxH = 126;
  const margin = 18;
  const topClearance = 78;

  const candidates = {
    "bottom-right": { x: vw - boxW - margin, y: vh - boxH - margin, width: boxW, height: boxH },
    "bottom-left": { x: margin, y: vh - boxH - margin, width: boxW, height: boxH },
    "top-right": { x: vw - boxW - margin, y: topClearance, width: boxW, height: boxH },
    "top-left": { x: margin, y: topClearance, width: boxW, height: boxH },
  };

  for (const corner of ["bottom-right", "bottom-left", "top-right", "top-left"]) {
    if (!rectsOverlap(targetRect, candidates[corner])) {
      return { corner, dimmed: false };
    }
  }
  return { corner: "bottom-right", dimmed: true };
}

export const CHOREOGRAPHY_INIT_SCRIPT = () => {
  if (typeof window === "undefined" || window.__BI_CHOREO__) return;

  const state = {
    cursorEnabled: false,
    overlayEnabled: false,
    cursorX: 120,
    cursorY: 120,
    cursorVisible: false,
    stage: null,
    wait: null,
    corner: "bottom-right",
    dimmed: false,
    spotlight: null,
    waitTimer: null,
  };

  const STYLE_ID = "bi-choreo-style";
  const ROOT_ID = "bi-choreo-root";

  const CSS_TEXT = `
    #${ROOT_ID} {
      position: fixed;
      inset: 0;
      pointer-events: none;
      z-index: 2147483645;
      font-family: 'Kanit', ui-sans-serif, system-ui, -apple-system, 'Segoe UI', sans-serif;
    }
    #${ROOT_ID} * {
      pointer-events: none !important;
      box-sizing: border-box;
    }
    #bi-demo-spotlight {
      position: fixed;
      left: 0;
      top: 0;
      width: 0;
      height: 0;
      border-radius: 10px;
      border: 2px solid rgba(45, 212, 191, 0.85);
      background: rgba(45, 212, 191, 0.06);
      box-shadow: 0 0 0 4px rgba(15, 118, 110, 0.16), 0 8px 24px rgba(0, 0, 0, 0.18);
      opacity: 0;
      transition: opacity 180ms ease, left 180ms ease, top 180ms ease, width 180ms ease, height 180ms ease;
    }
    #bi-demo-spotlight.is-visible {
      opacity: 1;
    }
    #bi-demo-cursor {
      position: fixed;
      left: 0;
      top: 0;
      width: 26px;
      height: 26px;
      margin-left: -3px;
      margin-top: -2px;
      opacity: 0;
      transform: translate3d(120px, 120px, 0);
      transition-property: transform, opacity;
      transition-timing-function: cubic-bezier(0.22, 1, 0.36, 1), ease;
      transition-duration: 450ms, 180ms;
      filter: drop-shadow(0 3px 6px rgba(0, 0, 0, 0.42));
      will-change: transform;
    }
    #bi-demo-cursor.is-visible {
      opacity: 1;
    }
    #bi-demo-ripple {
      position: fixed;
      left: 0;
      top: 0;
      width: 34px;
      height: 34px;
      margin-left: -17px;
      margin-top: -17px;
      border-radius: 9999px;
      border: 2.5px solid #2dd4bf;
      background: rgba(45, 212, 191, 0.22);
      opacity: 0;
      transform: scale(0.35);
    }
    @keyframes biDemoRipple {
      0% { opacity: 0.92; transform: scale(0.35); }
      100% { opacity: 0; transform: scale(1.85); }
    }
    #bi-demo-ripple.is-active {
      animation: biDemoRipple 480ms cubic-bezier(0.16, 1, 0.3, 1) forwards;
    }
    #bi-demo-overlay {
      position: fixed;
      max-width: 410px;
      min-width: 270px;
      padding: 11px 14px;
      border-radius: 12px;
      background: rgba(11, 20, 22, 0.90);
      backdrop-filter: blur(8px);
      -webkit-backdrop-filter: blur(8px);
      border: 1px solid rgba(45, 212, 191, 0.34);
      box-shadow: 0 14px 30px rgba(0, 0, 0, 0.34);
      color: #f0fdfa;
      opacity: 0;
      transition: opacity 220ms ease, transform 220ms ease;
    }
    #bi-demo-overlay.is-visible {
      opacity: 1;
    }
    #bi-demo-overlay.is-visible.is-dimmed {
      opacity: 0.36;
    }
    #bi-demo-overlay[data-corner="bottom-right"] {
      right: 18px;
      bottom: 18px;
    }
    #bi-demo-overlay[data-corner="bottom-left"] {
      left: 18px;
      bottom: 18px;
    }
    #bi-demo-overlay[data-corner="top-right"] {
      right: 18px;
      top: 78px;
    }
    #bi-demo-overlay[data-corner="top-left"] {
      left: 18px;
      top: 78px;
    }
    .bi-ov-top {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      margin-bottom: 4px;
      font-size: 11px;
      letter-spacing: 0.04em;
      text-transform: uppercase;
      color: #5eead4;
      font-weight: 600;
    }
    .bi-ov-badge-hist {
      display: inline-block;
      padding: 1px 6px;
      border-radius: 5px;
      background: rgba(245, 158, 11, 0.22);
      border: 1px solid rgba(251, 191, 36, 0.55);
      color: #fde68a;
      font-size: 10px;
      margin-right: 6px;
    }
    .bi-ov-progress {
      color: #cbd5e1;
      font-weight: 500;
      white-space: nowrap;
    }
    .bi-ov-main {
      font-size: 13.5px;
      line-height: 1.35;
      color: #f8fafc;
      font-weight: 500;
    }
    .bi-ov-wait {
      margin-top: 8px;
      padding-top: 8px;
      border-top: 1px solid rgba(148, 163, 184, 0.24);
      font-size: 12px;
      line-height: 1.35;
      color: #cbd5e1;
    }
    .bi-ov-wait-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      color: #99f6e4;
      font-weight: 600;
    }
    .bi-ov-wait-dot {
      display: inline-block;
      width: 7px;
      height: 7px;
      border-radius: 999px;
      background: #2dd4bf;
      margin-right: 6px;
    }
    .bi-ov-wait-detail {
      margin-top: 2px;
      font-size: 11.5px;
      color: #94a3b8;
    }
  `;

  function fmtElapsed(ms) {
    const s = Math.max(0, Math.floor(ms / 1000));
    const m = Math.floor(s / 60);
    const r = s % 60;
    return `${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}`;
  }

  function ensureMounted() {
    if (!document.head || !document.body) return null;
    if (!document.getElementById(STYLE_ID)) {
      const style = document.createElement("style");
      style.id = STYLE_ID;
      style.textContent = CSS_TEXT;
      document.head.appendChild(style);
    }
    let root = document.getElementById(ROOT_ID);
    if (!root) {
      root = document.createElement("div");
      root.id = ROOT_ID;
      root.setAttribute("aria-hidden", "true");
      root.innerHTML = `
        <div id="bi-demo-spotlight"></div>
        <div id="bi-demo-ripple"></div>
        <div id="bi-demo-cursor">
          <svg width="26" height="26" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
            <path d="M4.5 2.8L19.4 11.1L12.1 13.1L9.4 20.2L4.5 2.8Z" fill="#14b8a6" stroke="#ffffff" stroke-width="1.9" stroke-linejoin="round"/>
          </svg>
        </div>
        <div id="bi-demo-overlay" data-corner="bottom-right">
          <div class="bi-ov-top">
            <span class="bi-ov-scenario"></span>
            <span class="bi-ov-progress"></span>
          </div>
          <div class="bi-ov-main"></div>
          <div class="bi-ov-wait" style="display:none">
            <div class="bi-ov-wait-head">
              <span><span class="bi-ov-wait-dot"></span><span class="bi-ov-wait-title"></span></span>
              <span class="bi-ov-wait-elapsed"></span>
            </div>
            <div class="bi-ov-wait-detail"></div>
          </div>
        </div>
      `;
      document.body.appendChild(root);
      renderAll();
    }
    return root;
  }

  function renderWaitElapsed() {
    const el = document.querySelector("#bi-demo-overlay .bi-ov-wait-elapsed");
    if (!el || !state.wait) return;
    const elapsedMs = Date.now() - (state.wait.startedAtMs || Date.now());
    const remSec = Number.isFinite(state.wait.remainingMs) ? Math.max(0, Math.ceil(state.wait.remainingMs / 1000)) : null;
    el.textContent = remSec !== null
      ? `Elapsed ${fmtElapsed(elapsedMs)} · ~${remSec}s left`
      : `Elapsed time — ${fmtElapsed(elapsedMs)}`;
  }

  function renderAll() {
    const overlay = document.getElementById("bi-demo-overlay");
    if (overlay) {
      overlay.setAttribute("data-corner", state.corner || "bottom-right");
      overlay.classList.toggle("is-dimmed", Boolean(state.dimmed));
      const hasStage = Boolean(state.overlayEnabled && state.stage && (state.stage.scenario || state.stage.action));
      overlay.classList.toggle("is-visible", hasStage);
      if (state.stage) {
        const scenEl = overlay.querySelector(".bi-ov-scenario");
        const progEl = overlay.querySelector(".bi-ov-progress");
        const mainEl = overlay.querySelector(".bi-ov-main");
        if (scenEl) {
          scenEl.textContent = "";
          if (state.stage.historical) {
            const b = document.createElement("span");
            b.className = "bi-ov-badge-hist";
            b.textContent = "HISTORICAL · READ-ONLY";
            scenEl.appendChild(b);
          }
          scenEl.appendChild(document.createTextNode(state.stage.scenario || ""));
        }
        if (progEl) {
          progEl.textContent = state.stage.progress || "";
        }
        if (mainEl) {
          const role = state.stage.role ? `${state.stage.role} — ` : "";
          mainEl.textContent = `${role}${state.stage.action || ""}`;
        }
      }
      const waitBox = overlay.querySelector(".bi-ov-wait");
      if (waitBox) {
        if (state.wait && state.overlayEnabled) {
          waitBox.style.display = "block";
          const titleEl = waitBox.querySelector(".bi-ov-wait-title");
          const detailEl = waitBox.querySelector(".bi-ov-wait-detail");
          if (titleEl) titleEl.textContent = state.wait.title || "Processing";
          if (detailEl) detailEl.textContent = state.wait.detail || "";
          renderWaitElapsed();
        } else {
          waitBox.style.display = "none";
        }
      }
    }

    const cursor = document.getElementById("bi-demo-cursor");
    if (cursor) {
      cursor.classList.toggle("is-visible", Boolean(state.cursorEnabled && state.cursorVisible));
      cursor.style.transform = `translate3d(${Math.round(state.cursorX)}px, ${Math.round(state.cursorY)}px, 0)`;
    }
  }

  window.__BI_CHOREO__ = {
    configure(opts = {}) {
      state.cursorEnabled = Boolean(opts.cursorEnabled);
      state.overlayEnabled = Boolean(opts.overlayEnabled);
      ensureMounted();
      renderAll();
    },
    getCursorPos() {
      return { x: state.cursorX, y: state.cursorY };
    },
    moveCursor(x, y, durationMs = 450) {
      ensureMounted();
      if (!state.cursorEnabled) return;
      const cursor = document.getElementById("bi-demo-cursor");
      state.cursorX = x;
      state.cursorY = y;
      state.cursorVisible = true;
      if (cursor) {
        cursor.style.transitionDuration = `${Math.max(0, Math.round(durationMs))}ms, 160ms`;
        cursor.classList.add("is-visible");
        cursor.style.transform = `translate3d(${Math.round(x)}px, ${Math.round(y)}px, 0)`;
      }
    },
    clickRipple(x, y) {
      ensureMounted();
      if (!state.cursorEnabled) return;
      const ripple = document.getElementById("bi-demo-ripple");
      if (!ripple) return;
      ripple.classList.remove("is-active");
      ripple.style.left = `${Math.round(x)}px`;
      ripple.style.top = `${Math.round(y)}px`;
      void ripple.offsetWidth;
      ripple.classList.add("is-active");
    },
    spotlightRect(rect) {
      ensureMounted();
      state.spotlight = rect || null;
      const spot = document.getElementById("bi-demo-spotlight");
      if (!spot) return;
      if (!state.cursorEnabled || !rect) {
        spot.classList.remove("is-visible");
        return;
      }
      const padX = 6;
      const padY = 4;
      spot.style.left = `${Math.round(rect.x - padX)}px`;
      spot.style.top = `${Math.round(rect.y - padY)}px`;
      spot.style.width = `${Math.max(8, Math.round(rect.width + padX * 2))}px`;
      spot.style.height = `${Math.max(8, Math.round(rect.height + padY * 2))}px`;
      spot.classList.add("is-visible");
    },
    setOverlay(stage) {
      state.stage = stage || null;
      ensureMounted();
      renderAll();
    },
    setOverlayCorner(corner, dimmed = false) {
      state.corner = corner || "bottom-right";
      state.dimmed = Boolean(dimmed);
      ensureMounted();
      renderAll();
    },
    setWait(wait) {
      state.wait = wait || null;
      if (state.waitTimer) {
        clearInterval(state.waitTimer);
        state.waitTimer = null;
      }
      if (state.wait && state.overlayEnabled) {
        state.waitTimer = setInterval(renderWaitElapsed, 1000);
      }
      ensureMounted();
      renderAll();
    },
  };

  if (document.readyState !== "loading") {
    ensureMounted();
  } else {
    document.addEventListener("DOMContentLoaded", ensureMounted, { once: true });
  }
};

export class ChoreographyController {
  constructor({ enabled = false, showCursor = false, showOverlay = false, basePace = "fast" } = {}) {
    this.enabled = Boolean(enabled);
    this.showCursor = Boolean(enabled && showCursor);
    this.showOverlay = Boolean(enabled && showOverlay);
    this.basePace = basePace;
    this.stage = null;
    this.wait = null;
    this.corner = "bottom-right";
    this.dimmed = false;
    this.seenWorkflows = new Set();
    this.visitedRoles = new Set();
    this.cursorPositions = new WeakMap();
    this.attachedPages = new WeakSet();
  }

  hasSeenWorkflow(key) {
    return this.seenWorkflows.has(key);
  }

  markWorkflowSeen(key) {
    if (key) this.seenWorkflows.add(key);
  }

  markRoleVisited(roleKey) {
    if (!roleKey) return false;
    const isNew = !this.visitedRoles.has(roleKey);
    this.visitedRoles.add(roleKey);
    return isNew;
  }

  /**
   * Preserves deadline safety via resolveSpeed while accelerating subsequent
   * occurrences of repetitive workflows (e.g. customers 2-5 or Stage A setup).
   */
  resolveInteractionSpeed(baseSpeed = this.basePace, { workflowKey, deadlineIso } = {}) {
    const deadlineSpeed = resolveSpeed(baseSpeed, deadlineIso);
    if (deadlineSpeed === "turbo") return "turbo";
    if (deadlineSpeed === "brisk") return "brisk";
    if (workflowKey && baseSpeed === "presentation" && this.hasSeenWorkflow(workflowKey)) {
      return "brisk";
    }
    return deadlineSpeed;
  }

  async installOnContext(context) {
    if (!this.enabled || typeof context?.addInitScript !== "function") return;
    await context.addInitScript(CHOREOGRAPHY_INIT_SCRIPT);
  }

  attachPage(page) {
    if (!this.enabled || !page || this.attachedPages.has(page)) return;
    this.attachedPages.add(page);
    if (typeof page.on === "function") {
      page.on("load", () => {
        this.syncToPage(page).catch(() => undefined);
      });
      page.on("domcontentloaded", () => {
        this.syncToPage(page).catch(() => undefined);
      });
    }
  }

  async syncToPage(page) {
    if (!this.enabled || typeof page?.evaluate !== "function") return;
    try {
      await page.evaluate(
        ({ initSrc, cursorEnabled, overlayEnabled, stage, wait, corner, dimmed }) => {
          if (!window.__BI_CHOREO__) {
            // Re-bootstrap in already-open pages cleanly
            eval(`(${initSrc})()`);
          }
          window.__BI_CHOREO__?.configure({ cursorEnabled, overlayEnabled });
          window.__BI_CHOREO__?.setOverlayCorner(corner, dimmed);
          if (stage) window.__BI_CHOREO__?.setOverlay(stage);
          if (wait) window.__BI_CHOREO__?.setWait(wait);
        },
        {
          initSrc: CHOREOGRAPHY_INIT_SCRIPT.toString(),
          cursorEnabled: this.showCursor,
          overlayEnabled: this.showOverlay,
          stage: this.stage,
          wait: this.wait,
          corner: this.corner,
          dimmed: this.dimmed,
        },
      );
    } catch {
      // Page may be closing or navigating mid-evaluate; load handler will re-sync
    }
  }

  async setStage(page, { scenario, role, action, progress = "", historical = false } = {}) {
    this.stage = {
      scenario: sanitizeOverlayText(scenario ?? this.stage?.scenario ?? "", 72),
      role: sanitizeOverlayText(role ?? "", 40),
      action: sanitizeOverlayText(action ?? "", 120),
      progress: sanitizeOverlayText(progress, 36),
      historical: Boolean(historical),
    };
    if (page) await this.syncToPage(page);
  }

  async setWait(page, { title, detail = "", startedAtMs, remainingMs = null } = {}) {
    this.wait = {
      title: sanitizeOverlayText(title || "Processing", 72),
      detail: sanitizeOverlayText(detail, 110),
      startedAtMs: Number.isFinite(startedAtMs) ? startedAtMs : Date.now(),
      remainingMs: Number.isFinite(remainingMs) ? remainingMs : null,
    };
    if (page) await this.syncToPage(page);
  }

  async clearWait(page) {
    this.wait = null;
    if (!this.enabled || typeof page?.evaluate !== "function") return;
    try {
      await page.evaluate(() => window.__BI_CHOREO__?.setWait(null));
    } catch {
      // Ignore if closing
    }
  }

  async setOverlayCorner(page, corner, dimmed = false) {
    this.corner = corner || "bottom-right";
    this.dimmed = Boolean(dimmed);
    if (!this.enabled || typeof page?.evaluate !== "function") return;
    try {
      await page.evaluate(({ c, d }) => window.__BI_CHOREO__?.setOverlayCorner(c, d), {
        c: this.corner,
        d: this.dimmed,
      });
    } catch {
      // Ignore navigation race
    }
  }

  async clearSpotlight(page) {
    if (!this.enabled || typeof page?.evaluate !== "function") return;
    try {
      await page.evaluate(() => window.__BI_CHOREO__?.spotlightRect(null));
    } catch {
      // Ignore navigation race
    }
  }
}

async function getViewportSizeSafe(page) {
  if (typeof page?.viewportSize === "function") {
    const vs = page.viewportSize();
    if (vs?.width && vs?.height) return vs;
  }
  return { width: 1440, height: 860 };
}

async function getBoxSafe(locator) {
  if (typeof locator?.boundingBox !== "function") return null;
  try {
    return await locator.boundingBox();
  } catch {
    return null;
  }
}

/**
 * Frames a target locator comfortably inside the usable viewport (respecting sticky
 * top navigation) without unnecessary jumps when already well-positioned, and adapts
 * the presentation overlay corner to avoid covering the framed element.
 */
export async function frameElement(
  page,
  locator,
  { speedKey = "fast", signal, choreography = null, skipIfComfortable = true } = {},
) {
  throwIfAborted(signal);
  const viewport = await getViewportSizeSafe(page);
  const boxBefore = await getBoxSafe(locator);
  const minComfortTop = 94;
  const maxComfortBottom = viewport.height - 44;

  const isComfortable = Boolean(
    boxBefore &&
      boxBefore.y >= minComfortTop &&
      boxBefore.y + Math.min(boxBefore.height, 260) <= maxComfortBottom,
  );

  if (!skipIfComfortable || !isComfortable) {
    await smoothScrollIntoView(locator, speedKey, signal);
    // Keep tall elements' top heading visible below the sticky bar when centering pushes top under header
    const afterCenter = await getBoxSafe(locator);
    if (afterCenter && afterCenter.y < minComfortTop && typeof page?.evaluate === "function") {
      const delta = afterCenter.y - minComfortTop;
      await page
        .evaluate((dy) => {
          window.scrollBy({ top: dy, behavior: "smooth" });
        }, delta)
        .catch(() => undefined);
      await sleepAbortable(speedKey === "presentation" ? 260 : 80, signal);
    }
    const { afterScrollMs = 0 } = profileFor(speedKey);
    if (afterScrollMs > 0) {
      await sleepAbortable(afterScrollMs, signal);
    }
  }

  const finalBox = await getBoxSafe(locator);
  if (choreography?.enabled && finalBox) {
    const { corner, dimmed } = chooseOverlayCorner(finalBox, viewport);
    await choreography.setOverlayCorner(page, corner, dimmed);
  }
  return finalBox;
}

export async function moveCursorToLocator(
  page,
  locator,
  { speedKey = "fast", signal, choreography = null, highlight = true, travelMsOverride } = {},
) {
  throwIfAborted(signal);
  if (!choreography?.enabled || !choreography.showCursor || typeof page?.evaluate !== "function") {
    return null;
  }
  const box = await getBoxSafe(locator);
  if (!box || box.width <= 0 || box.height <= 0) return null;
  const tx = box.x + Math.min(box.width * 0.52, Math.max(12, box.width - 14));
  const ty = box.y + Math.min(box.height * 0.52, Math.max(10, box.height - 10));

  const prev = choreography.cursorPositions.get(page) ?? { x: 120, y: 120 };
  const dist = Math.hypot(tx - prev.x, ty - prev.y);
  const { cursorMinMs = 0, cursorMaxMs = 0 } = profileFor(speedKey);
  const travelMs =
    Number.isFinite(travelMsOverride)
      ? travelMsOverride
      : cursorMaxMs > 0
        ? Math.max(cursorMinMs, Math.min(cursorMaxMs, Math.round(cursorMinMs + dist * 0.45)))
        : 0;

  await choreography.syncToPage(page);
  await page
    .evaluate(
      ({ x, y, duration, rect, showHighlight }) => {
        window.__BI_CHOREO__?.moveCursor(x, y, duration);
        window.__BI_CHOREO__?.spotlightRect(showHighlight ? rect : null);
      },
      { x: tx, y: ty, duration: travelMs, rect: box, showHighlight: highlight },
    )
    .catch(() => undefined);

  choreography.cursorPositions.set(page, { x: tx, y: ty });
  if (travelMs > 0) {
    await sleepAbortable(travelMs, signal);
  }
  return { x: tx, y: ty, box };
}

export async function presentClick(
  page,
  locator,
  { speedKey = "fast", signal, choreography = null, highlight = true, skipScroll = false, clickOptions } = {},
) {
  throwIfAborted(signal);
  if (!skipScroll) {
    await frameElement(page, locator, { speedKey, signal, choreography });
  }
  const pos = await moveCursorToLocator(page, locator, { speedKey, signal, choreography, highlight });
  const { preClickPauseMs = 0 } = profileFor(speedKey);
  if (choreography?.enabled && preClickPauseMs > 0) {
    await sleepAbortable(preClickPauseMs, signal);
  }
  if (pos && choreography?.showCursor && typeof page?.evaluate === "function") {
    await page
      .evaluate(({ x, y }) => window.__BI_CHOREO__?.clickRipple(x, y), { x: pos.x, y: pos.y })
      .catch(() => undefined);
  }
  await locator.click(clickOptions);
  await choreography?.clearSpotlight(page);
}

export async function presentType(
  page,
  locator,
  value,
  { speedKey = "fast", signal, choreography = null, fastFill = false } = {},
) {
  throwIfAborted(signal);
  await frameElement(page, locator, { speedKey, signal, choreography });
  await moveCursorToLocator(page, locator, { speedKey, signal, choreography, highlight: true });
  const { typeDelayMs = 0, betweenFieldsMs = 0 } = profileFor(speedKey);
  const text = String(value);
  if (fastFill || typeDelayMs <= 0 || typeof locator?.pressSequentially !== "function") {
    await locator.fill(text);
  } else {
    await locator.fill("");
    await locator.pressSequentially(text, { delay: typeDelayMs });
  }
  await choreography?.clearSpotlight(page);
  if (choreography?.enabled && betweenFieldsMs > 0) {
    await sleepAbortable(betweenFieldsMs, signal);
  }
}

export async function presentSelect(
  page,
  locator,
  value,
  { speedKey = "fast", signal, choreography = null } = {},
) {
  throwIfAborted(signal);
  await frameElement(page, locator, { speedKey, signal, choreography });
  const pos = await moveCursorToLocator(page, locator, { speedKey, signal, choreography, highlight: true });
  const { preClickPauseMs = 0, betweenFieldsMs = 0 } = profileFor(speedKey);
  if (choreography?.enabled && preClickPauseMs > 0) {
    await sleepAbortable(Math.min(450, preClickPauseMs), signal);
  }
  if (pos && choreography?.showCursor && typeof page?.evaluate === "function") {
    await page
      .evaluate(({ x, y }) => window.__BI_CHOREO__?.clickRipple(x, y), { x: pos.x, y: pos.y })
      .catch(() => undefined);
  }
  await locator.selectOption(value);
  await choreography?.clearSpotlight(page);
  if (choreography?.enabled && betweenFieldsMs > 0) {
    await sleepAbortable(betweenFieldsMs, signal);
  }
}

export async function presentCheck(
  page,
  locator,
  { speedKey = "fast", signal, choreography = null } = {},
) {
  throwIfAborted(signal);
  await frameElement(page, locator, { speedKey, signal, choreography });
  const pos = await moveCursorToLocator(page, locator, { speedKey, signal, choreography, highlight: true });
  const { preClickPauseMs = 0, betweenFieldsMs = 0 } = profileFor(speedKey);
  if (choreography?.enabled && preClickPauseMs > 0) {
    await sleepAbortable(Math.min(450, preClickPauseMs), signal);
  }
  if (pos && choreography?.showCursor && typeof page?.evaluate === "function") {
    await page
      .evaluate(({ x, y }) => window.__BI_CHOREO__?.clickRipple(x, y), { x: pos.x, y: pos.y })
      .catch(() => undefined);
  }
  await locator.check();
  await choreography?.clearSpotlight(page);
  if (choreography?.enabled && betweenFieldsMs > 0) {
    await sleepAbortable(betweenFieldsMs, signal);
  }
}

/**
 * Frames a rendered result/card/status banner, keeps the guidance overlay out of its way,
 * highlights it cleanly, and only then runs the semantic reading pause.
 */
export async function presentFrameResult(
  page,
  locator,
  {
    speedKey = "fast",
    pauseKind = "afterActionMs",
    signal,
    choreography = null,
    highlight = true,
    timeout = 30_000,
    skipIfComfortable = false,
  } = {},
) {
  throwIfAborted(signal);
  await locator.waitFor({ state: "visible", timeout });
  const box = await frameElement(page, locator, {
    speedKey,
    signal,
    choreography,
    skipIfComfortable,
  });
  if (choreography?.enabled && highlight && box && typeof page?.evaluate === "function") {
    await choreography.syncToPage(page);
    await page
      .evaluate((rect) => window.__BI_CHOREO__?.spotlightRect(rect), box)
      .catch(() => undefined);
  }
  if (pauseKind) {
    await pause(speedKey, pauseKind, signal);
  }
  await choreography?.clearSpotlight(page);
  return box;
}
