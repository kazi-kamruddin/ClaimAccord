import { freemem } from "node:os";

export const MEMORY_PROFILE_ENV = "FABRIC_MEMORY_PROFILE";
export const MIB = 1024 * 1024;

export type MemoryProfileId = "standard" | "low-memory";

export interface MemoryProfileConfig {
  readonly id: MemoryProfileId;
  readonly cliName: "Standard" | "LowMemory";
  readonly lifecycleMemoryFloorMiB: number;
  readonly writeMemoryFloorMiB: number;
  readonly screenshotMemoryFloorMiB: number;
  readonly recommendedWarmedHeadroomMiB: number;
  readonly recommendedPreStartHeadroomMiB: number;
  readonly lifecycleMemoryFloorBytes: number;
  readonly writeMemoryFloorBytes: number;
  readonly screenshotMemoryFloorBytes: number;
}

export const MEMORY_PROFILES: Readonly<Record<MemoryProfileId, MemoryProfileConfig>> = Object.freeze({
  standard: Object.freeze({
    id: "standard",
    cliName: "Standard",
    lifecycleMemoryFloorMiB: 500,
    writeMemoryFloorMiB: 700,
    screenshotMemoryFloorMiB: 900,
    recommendedWarmedHeadroomMiB: 1000,
    recommendedPreStartHeadroomMiB: 2700,
    lifecycleMemoryFloorBytes: 500 * MIB,
    writeMemoryFloorBytes: 700 * MIB,
    screenshotMemoryFloorBytes: 900 * MIB,
  }),
  "low-memory": Object.freeze({
    id: "low-memory",
    cliName: "LowMemory",
    lifecycleMemoryFloorMiB: 500,
    writeMemoryFloorMiB: 600,
    screenshotMemoryFloorMiB: 900,
    recommendedWarmedHeadroomMiB: 1000,
    recommendedPreStartHeadroomMiB: 2700,
    lifecycleMemoryFloorBytes: 500 * MIB,
    writeMemoryFloorBytes: 600 * MIB,
    screenshotMemoryFloorBytes: 900 * MIB,
  }),
});

export function normalizeMemoryProfileId(raw: unknown): MemoryProfileId {
  if (raw === undefined || raw === null) return "standard";
  const text = String(raw).trim();
  if (!text) return "standard";
  const lowered = text.toLowerCase();
  if (lowered === "standard") return "standard";
  if (lowered === "low-memory" || lowered === "lowmemory" || lowered === "low_memory") {
    return "low-memory";
  }
  throw new Error(
    `Invalid memory profile "${String(raw)}". Supported profiles: standard (700 MiB), low-memory (600 MiB).`,
  );
}

export function resolveMemoryProfile(input?: unknown): MemoryProfileConfig {
  return MEMORY_PROFILES[normalizeMemoryProfileId(input)];
}

export function resolveActiveMemoryProfile(env: Record<string, string | undefined> = process.env): MemoryProfileConfig {
  return resolveMemoryProfile(env[MEMORY_PROFILE_ENV]);
}

export function checkWriteMemoryFloor(
  availableBytes: number,
  profile: MemoryProfileConfig,
  component = "Web Gateway",
) {
  const numericBytes = Number(availableBytes);
  const availableMiB = Number.isFinite(numericBytes) && numericBytes >= 0 ? Math.floor(numericBytes / MIB) : 0;
  const requiredMiB = profile.writeMemoryFloorMiB;
  const ok = Number.isFinite(numericBytes) && numericBytes >= profile.writeMemoryFloorBytes;
  return {
    ok,
    availableMiB,
    requiredMiB,
    profileId: profile.id,
    component,
    message: ok
      ? null
      : `${component} needs at least ${requiredMiB} MiB of available host memory to write to the ledger (observed ${availableMiB} MiB; profile: ${profile.id}).`,
  };
}

export function assertWriteMemoryAvailable(
  component = "Web Gateway",
  availableBytes = freemem(),
  env: Record<string, string | undefined> = process.env,
): MemoryProfileConfig {
  const profile = resolveActiveMemoryProfile(env);
  const check = checkWriteMemoryFloor(availableBytes, profile, component);
  if (!check.ok) {
    throw new Error(check.message ?? `${component} needs at least ${profile.writeMemoryFloorMiB} MiB available.`);
  }
  return profile;
}
