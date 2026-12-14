import { describe, expect, it } from "vitest";
import {
  MIB,
  MEMORY_PROFILE_ENV,
  MEMORY_PROFILES,
  assertWriteMemoryAvailable,
  checkWriteMemoryFloor,
  normalizeMemoryProfileId,
  resolveActiveMemoryProfile,
  resolveMemoryProfile,
} from "./memory-profile";

describe("web Gateway memory profiles", () => {
  it("defaults to standard (700 MiB) when unset and preserves shared floors", () => {
    const profile = resolveActiveMemoryProfile({});
    expect(profile.id).toBe("standard");
    expect(profile.lifecycleMemoryFloorMiB).toBe(500);
    expect(profile.writeMemoryFloorMiB).toBe(700);
    expect(profile.screenshotMemoryFloorMiB).toBe(900);
    expect(profile.recommendedWarmedHeadroomMiB).toBe(1000);
    expect(profile.recommendedPreStartHeadroomMiB).toBe(2700);
    expect(profile.writeMemoryFloorBytes).toBe(700 * MIB);
  });

  it("supports opt-in low-memory (600 MiB) without weakening other floors", () => {
    expect(normalizeMemoryProfileId("LowMemory")).toBe("low-memory");
    const profile = resolveActiveMemoryProfile({ [MEMORY_PROFILE_ENV]: "low-memory" });
    expect(profile.id).toBe("low-memory");
    expect(profile.lifecycleMemoryFloorMiB).toBe(500);
    expect(profile.writeMemoryFloorMiB).toBe(600);
    expect(profile.screenshotMemoryFloorMiB).toBe(900);
    expect(profile.writeMemoryFloorBytes).toBe(600 * MIB);
  });

  it("rejects invalid profiles and arbitrary numeric overrides", () => {
    for (const invalid of ["500", "650", "0", "off", "disabled", "none", "arbitrary"]) {
      expect(() => resolveMemoryProfile(invalid)).toThrow(/Invalid memory profile/);
      expect(() =>
        resolveActiveMemoryProfile({ [MEMORY_PROFILE_ENV]: invalid })
      ).toThrow(/Invalid memory profile/);
    }
  });

  it("enforces exact boundary thresholds at 599, 600, 601, 699, 700, 701 MiB", () => {
    const matrix: Array<["standard" | "low-memory", number, boolean]> = [
      ["standard", 599, false],
      ["standard", 600, false],
      ["standard", 601, false],
      ["standard", 699, false],
      ["standard", 700, true],
      ["standard", 701, true],
      ["low-memory", 599, false],
      ["low-memory", 600, true],
      ["low-memory", 601, true],
      ["low-memory", 699, true],
      ["low-memory", 700, true],
      ["low-memory", 701, true],
    ];

    for (const [profileId, availableMiB, expectedOk] of matrix) {
      const check = checkWriteMemoryFloor(availableMiB * MIB, MEMORY_PROFILES[profileId], "Web Gateway");
      expect(check.ok).toBe(expectedOk);
      expect(check.availableMiB).toBe(availableMiB);
      expect(check.requiredMiB).toBe(MEMORY_PROFILES[profileId].writeMemoryFloorMiB);

      const env = { [MEMORY_PROFILE_ENV]: profileId };
      if (expectedOk) {
        expect(() =>
          assertWriteMemoryAvailable("Web Gateway", availableMiB * MIB, env)
        ).not.toThrow();
      } else {
        expect(() =>
          assertWriteMemoryAvailable("Web Gateway", availableMiB * MIB, env)
        ).toThrow(
          new RegExp(
            `Web Gateway needs at least ${check.requiredMiB} MiB of available host memory to write to the ledger \\(observed ${availableMiB} MiB; profile: ${profileId}\\)`
          )
        );
      }
    }
  });
});
