import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const MEMORY_PROFILE_ENV = "FABRIC_MEMORY_PROFILE";
export const MIB = 1024 * 1024;

const PROFILE_JSON_PATH = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../profiles/dev-lite-190.json",
);

function freezeProfile(raw, expectedId) {
  if (!raw || typeof raw !== "object" || raw.id !== expectedId) {
    throw new Error(`Invalid centralized memory profile definition for "${expectedId}".`);
  }
  const fields = [
    "lifecycleMemoryFloorMiB",
    "writeMemoryFloorMiB",
    "screenshotMemoryFloorMiB",
    "recommendedWarmedHeadroomMiB",
    "recommendedPreStartHeadroomMiB",
  ];
  for (const field of fields) {
    if (!Number.isInteger(raw[field]) || raw[field] <= 0) {
      throw new Error(`Memory profile "${expectedId}" field "${field}" must be a positive integer MiB value.`);
    }
  }
  return Object.freeze({
    id: raw.id,
    cliName: raw.cliName,
    lifecycleMemoryFloorMiB: raw.lifecycleMemoryFloorMiB,
    writeMemoryFloorMiB: raw.writeMemoryFloorMiB,
    screenshotMemoryFloorMiB: raw.screenshotMemoryFloorMiB,
    recommendedWarmedHeadroomMiB: raw.recommendedWarmedHeadroomMiB,
    recommendedPreStartHeadroomMiB: raw.recommendedPreStartHeadroomMiB,
    lifecycleMemoryFloorBytes: raw.lifecycleMemoryFloorMiB * MIB,
    writeMemoryFloorBytes: raw.writeMemoryFloorMiB * MIB,
    screenshotMemoryFloorBytes: raw.screenshotMemoryFloorMiB * MIB,
  });
}

function loadProfilesFromDisk() {
  const parsed = JSON.parse(readFileSync(PROFILE_JSON_PATH, "utf8"));
  const profiles = parsed?.r2Demo?.memoryProfiles;
  if (!profiles?.standard || !profiles?.["low-memory"]) {
    throw new Error(`Missing r2Demo.memoryProfiles definitions in ${PROFILE_JSON_PATH}.`);
  }
  return Object.freeze({
    standard: freezeProfile(profiles.standard, "standard"),
    "low-memory": freezeProfile(profiles["low-memory"], "low-memory"),
  });
}

export const MEMORY_PROFILES = loadProfilesFromDisk();

/**
 * Strictly normalizes user/env memory profile inputs using an explicit allowlist.
 * Unset/blank defaults to "standard" (700 MiB). Arbitrary numbers or disable flags throw.
 */
export function normalizeMemoryProfileId(raw) {
  if (raw === undefined || raw === null) return "standard";
  const text = String(raw).trim();
  if (!text) return "standard";
  const lowered = text.toLowerCase();
  if (lowered === "standard") return "standard";
  if (lowered === "low-memory" || lowered === "lowmemory" || lowered === "low_memory") {
    return "low-memory";
  }
  throw new Error(
    `Invalid memory profile "${raw}". Supported profiles: standard (700 MiB), low-memory (600 MiB).`,
  );
}

export function toPowerShellMemoryProfile(raw) {
  return normalizeMemoryProfileId(raw) === "low-memory" ? "LowMemory" : "Standard";
}

export function resolveMemoryProfile(input) {
  if (input && typeof input === "object" && typeof input.id === "string" && Number.isInteger(input.writeMemoryFloorMiB)) {
    const normalizedId = normalizeMemoryProfileId(input.id);
    const canonical = MEMORY_PROFILES[normalizedId];
    if (
      input.writeMemoryFloorMiB !== canonical.writeMemoryFloorMiB ||
      input.lifecycleMemoryFloorMiB !== canonical.lifecycleMemoryFloorMiB
    ) {
      throw new Error(
        `Memory profile object for "${normalizedId}" does not match centralized thresholds.`,
      );
    }
    return canonical;
  }
  return MEMORY_PROFILES[normalizeMemoryProfileId(input)];
}

export function resolveMemoryProfileFromEnv(env = process.env) {
  return resolveMemoryProfile(env?.[MEMORY_PROFILE_ENV]);
}

export function bytesToMiB(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return 0;
  return Math.floor(bytes / MIB);
}

export function formatMemoryRefusal({ component, availableMiB, requiredMiB, profileId, stage } = {}) {
  const actor = component ? `${component}: ` : "";
  const phase = stage ? ` [${stage}]` : "";
  return `${actor}Host available memory ${availableMiB} MiB is below the ${requiredMiB} MiB business-write floor${phase} (profile: ${profileId}).`;
}

export function checkWriteMemoryFloor(availableBytes, profileInput, component = "Ledger operation", stage) {
  const profile = resolveMemoryProfile(profileInput);
  const numericBytes = Number(availableBytes);
  const availableMiB = bytesToMiB(numericBytes);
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
      : formatMemoryRefusal({ component, availableMiB, requiredMiB, profileId: profile.id, stage }),
  };
}
