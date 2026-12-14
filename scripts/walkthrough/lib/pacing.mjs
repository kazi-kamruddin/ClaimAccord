import { setTimeout as delay } from "node:timers/promises";
import { MAX_STANDALONE_WAIT_MS } from "./config.mjs";

export const PACE_PROFILES = Object.freeze({
  turbo: {
    typeDelayMs: 0,
    cursorMinMs: 0,
    cursorMaxMs: 0,
    preClickPauseMs: 0,
    betweenFieldsMs: 0,
    afterScrollMs: 0,
    newRoleDashboardMs: 80,
    beforeActionMs: 0,
    afterActionMs: 40,
    afterQuoteMs: 120,
    afterOcrMs: 120,
    afterOracleDecisionMs: 120,
    afterCertificateMs: 120,
    afterSettlementMs: 120,
    afterRoleDenialMs: 120,
    afterProofMs: 120,
    afterTerminalCommandMs: 120,
    roleSwitchSettleMs: 60,
  },
  brisk: {
    typeDelayMs: 8,
    cursorMinMs: 140,
    cursorMaxMs: 260,
    preClickPauseMs: 180,
    betweenFieldsMs: 140,
    afterScrollMs: 260,
    newRoleDashboardMs: 900,
    beforeActionMs: 120,
    afterActionMs: 600,
    afterQuoteMs: 1400,
    afterOcrMs: 1800,
    afterOracleDecisionMs: 1600,
    afterCertificateMs: 1400,
    afterSettlementMs: 1400,
    afterRoleDenialMs: 1200,
    afterProofMs: 1800,
    afterTerminalCommandMs: 1200,
    roleSwitchSettleMs: 350,
  },
  fast: {
    typeDelayMs: 0,
    cursorMinMs: 0,
    cursorMaxMs: 0,
    preClickPauseMs: 0,
    betweenFieldsMs: 0,
    afterScrollMs: 40,
    newRoleDashboardMs: 200,
    beforeActionMs: 50,
    afterActionMs: 150,
    afterQuoteMs: 400,
    afterOcrMs: 500,
    afterOracleDecisionMs: 600,
    afterCertificateMs: 600,
    afterSettlementMs: 600,
    afterRoleDenialMs: 500,
    afterProofMs: 600,
    afterTerminalCommandMs: 600,
    roleSwitchSettleMs: 200,
  },
  presentation: {
    typeDelayMs: 28,
    cursorMinMs: 400,
    cursorMaxMs: 800,
    preClickPauseMs: 620,
    betweenFieldsMs: 520,
    afterScrollMs: 950,
    newRoleDashboardMs: 3400,
    beforeActionMs: 450,
    afterActionMs: 2400,
    afterQuoteMs: 6000,
    afterOcrMs: 9000,
    afterOracleDecisionMs: 7000,
    afterCertificateMs: 6500,
    afterSettlementMs: 7000,
    afterRoleDenialMs: 4500,
    afterProofMs: 8500,
    afterTerminalCommandMs: 4500,
    roleSwitchSettleMs: 850,
  },
});

export function computeCursorTravelMs(distancePx, speedKey) {
  const { cursorMinMs = 0, cursorMaxMs = 0 } = profileFor(speedKey);
  if (cursorMaxMs <= 0) return 0;
  const dist = Number.isFinite(distancePx) && distancePx >= 0 ? distancePx : 0;
  const raw = Math.round(cursorMinMs + dist * 0.45);
  return Math.max(cursorMinMs, Math.min(cursorMaxMs, raw));
}

export function resolveSpeed(basePace, deadlineIso, nowMs = Date.now()) {
  if (!["fast", "presentation"].includes(basePace)) {
    throw new Error(`Unsupported base pace: ${basePace}`);
  }
  if (!deadlineIso) return basePace;
  const deadlineMs = Date.parse(deadlineIso);
  if (!Number.isFinite(deadlineMs)) return basePace;
  const remainingMs = deadlineMs - nowMs;
  if (remainingMs < 75_000) return "turbo";
  if (remainingMs < 150_000) return basePace === "presentation" ? "brisk" : "turbo";
  return basePace;
}

export function profileFor(speedKey) {
  return PACE_PROFILES[speedKey] ?? PACE_PROFILES.fast;
}

export function throwIfAborted(signal) {
  if (signal?.aborted) {
    const err = signal.reason instanceof Error ? signal.reason : new Error(String(signal.reason || "Operation aborted"));
    if (err.name !== "AbortError") {
      try {
        err.name = "AbortError";
      } catch {
        // Native DOMException exposes a getter-only name property.
      }
    }
    throw err;
  }
}

export async function sleepAbortable(ms, signal) {
  throwIfAborted(signal);
  if (ms <= 0) return;
  await delay(ms, undefined, signal ? { signal } : undefined);
}

export async function pause(speedKey, kind = "afterActionMs", signal) {
  throwIfAborted(signal);
  const profile = profileFor(speedKey);
  const ms = profile[kind] ?? 0;
  if (ms <= 0) return 0;
  await delay(ms, undefined, signal ? { signal } : undefined);
  return ms;
}

export async function smoothScrollIntoView(locator, speedKey, signal) {
  throwIfAborted(signal);
  for (let attempt = 0; ; attempt++) {
    try {
      if (typeof locator?.evaluate === "function") {
        await locator.evaluate((el) => {
          if (el && typeof el.scrollIntoView === "function") {
            el.scrollIntoView({ behavior: "smooth", block: "center", inline: "nearest" });
          }
        });
      } else {
        await locator.scrollIntoViewIfNeeded();
      }
      break;
    } catch (error) {
      if (attempt >= 2 || !/not attached to the DOM|Execution context was destroyed/i.test(error.message)) throw error;
      throwIfAborted(signal);
    }
  }
  const settle = speedKey === "presentation" ? 320 : speedKey === "brisk" ? 140 : speedKey === "turbo" ? 0 : 40;
  if (settle > 0) await delay(settle, undefined, signal ? { signal } : undefined);
}

export async function typeHuman(locator, value, speedKey, signal) {
  throwIfAborted(signal);
  const text = String(value);
  await smoothScrollIntoView(locator, speedKey, signal);
  const { typeDelayMs } = profileFor(speedKey);
  if (typeDelayMs <= 0) {
    await locator.fill(text);
    return;
  }
  await locator.fill("");
  await locator.pressSequentially(text, { delay: typeDelayMs });
}

export async function waitUntilDeadline(
  deadlineIso,
  {
    label = "deadline",
    bufferMs = 2_000,
    maxWaitMs = MAX_STANDALONE_WAIT_MS,
    tickMs = 2_000,
    onTick,
    signal,
  } = {},
) {
  throwIfAborted(signal);
  const targetMs = Date.parse(deadlineIso);
  if (!Number.isFinite(targetMs)) {
    throw new Error(`Invalid deadline timestamp for ${label}: ${deadlineIso}`);
  }
  const effectiveTarget = targetMs + bufferMs;
  const remaining = effectiveTarget - Date.now();
  if (remaining > maxWaitMs) {
    return {
      completed: false,
      exceededCap: true,
      remainingMs: remaining,
      maxWaitMs,
      reason: `${label} requires ${Math.ceil(remaining / 1000)}s, exceeding ${Math.ceil(maxWaitMs / 1000)}s cap.`,
    };
  }
  while (Date.now() < effectiveTarget) {
    throwIfAborted(signal);
    const waitLeft = Math.max(0, effectiveTarget - Date.now());
    if (onTick) await onTick(waitLeft);
    const step = Math.min(tickMs, waitLeft);
    if (step > 0) {
      await delay(step, undefined, signal ? { signal } : undefined);
    }
  }
  throwIfAborted(signal);
  return {
    completed: true,
    exceededCap: false,
    remainingMs: 0,
    maxWaitMs,
    reason: `${label} reached.`,
  };
}
