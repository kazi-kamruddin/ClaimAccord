import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import {
  MIB,
  MEMORY_PROFILE_ENV,
  MEMORY_PROFILES,
  bytesToMiB,
  checkWriteMemoryFloor,
  formatMemoryRefusal,
  normalizeMemoryProfileId,
  resolveMemoryProfile,
  resolveMemoryProfileFromEnv,
  toPowerShellMemoryProfile
} from "./lib/memory-profile.mjs";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("default memory profile retains 700 MiB business-write floor and shared invariants", () => {
  const standard = resolveMemoryProfile();
  assert.equal(standard.id, "standard");
  assert.equal(standard.cliName, "Standard");
  assert.equal(standard.lifecycleMemoryFloorMiB, 500);
  assert.equal(standard.writeMemoryFloorMiB, 700);
  assert.equal(standard.screenshotMemoryFloorMiB, 900);
  assert.equal(standard.recommendedWarmedHeadroomMiB, 1000);
  assert.equal(standard.recommendedPreStartHeadroomMiB, 2700);
  assert.equal(standard.writeMemoryFloorBytes, 700 * MIB);
  assert.equal(resolveMemoryProfileFromEnv({}).id, "standard");
});

test("low-memory profile lowers only the business-write floor to 600 MiB", () => {
  for (const variant of ["low-memory", "LowMemory", "LOW_MEMORY"]) {
    assert.equal(normalizeMemoryProfileId(variant), "low-memory");
    assert.equal(toPowerShellMemoryProfile(variant), "LowMemory");
    const resolved = resolveMemoryProfile(variant);
    assert.equal(resolved.id, "low-memory");
    assert.equal(resolved.lifecycleMemoryFloorMiB, 500);
    assert.equal(resolved.writeMemoryFloorMiB, 600);
    assert.equal(resolved.screenshotMemoryFloorMiB, 900);
    assert.equal(resolved.recommendedWarmedHeadroomMiB, 1000);
    assert.equal(resolved.recommendedPreStartHeadroomMiB, 2700);
    assert.equal(resolved.writeMemoryFloorBytes, 600 * MIB);
  }
  assert.equal(
    resolveMemoryProfileFromEnv({ [MEMORY_PROFILE_ENV]: "low-memory" }).writeMemoryFloorMiB,
    600
  );
});

test("rejects invalid or arbitrary memory thresholds and disable attempts", () => {
  for (const invalid of ["500", "650", "0", "low", "off", "disabled", "none", "unlimited", "custom", "true"]) {
    assert.throws(() => normalizeMemoryProfileId(invalid), /Invalid memory profile/);
    assert.throws(() => resolveMemoryProfile(invalid), /Invalid memory profile/);
    assert.throws(
      () => resolveMemoryProfileFromEnv({ [MEMORY_PROFILE_ENV]: invalid }),
      /Invalid memory profile/
    );
  }
});

test("checks exact boundary conditions at 599, 600, 601, 699, 700, 701 MiB", () => {
  const cases = [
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
    ["low-memory", 701, true]
  ];

  for (const [profile, availableMiB, expectedOk] of cases) {
    const res = checkWriteMemoryFloor(
      availableMiB * MIB,
      profile,
      "Test component",
      "unit-check"
    );
    assert.equal(res.ok, expectedOk, `${profile} @ ${availableMiB} MiB`);
    assert.equal(res.availableMiB, availableMiB);
    assert.equal(res.requiredMiB, profile === "low-memory" ? 600 : 700);
    if (!expectedOk) {
      assert.match(
        res.message,
        new RegExp(`Host available memory ${availableMiB} MiB is below the ${res.requiredMiB} MiB business-write floor \\[unit-check\\] \\(profile: ${profile}\\)`)
      );
      assert.match(res.message, /Test component:/);
    }
  }

  assert.equal(bytesToMiB(600 * MIB), 600);
  assert.match(
    formatMemoryRefusal({
      component: "Bank S-D payment publisher",
      availableMiB: 599,
      requiredMiB: 600,
      profileId: "low-memory"
    }),
    /Bank S-D payment publisher: Host available memory 599 MiB is below the 600 MiB business-write floor \(profile: low-memory\)/
  );
});

test("dev-lite-190.json, ESM helper, TypeScript helper, and PowerShell scripts share consistent profiles", () => {
  const profileJson = JSON.parse(
    fs.readFileSync(path.join(REPO_ROOT, "scripts", "profiles", "dev-lite-190.json"), "utf8")
  );
  assert.equal(profileJson.r2Demo.defaultMemoryProfile, "standard");
  assert.equal(profileJson.r2Demo.lifecycleMemoryFloorMb, 500);
  assert.equal(profileJson.r2Demo.writeMemoryFloorMb, 700);
  assert.equal(profileJson.r2Demo.screenshotMemoryFloorMb, 900);
  assert.equal(profileJson.r2Demo.recommendedWarmedHeadroomMiB, 1000);
  assert.equal(profileJson.r2Demo.recommendedPreStartHeadroomMiB, 2700);

  for (const id of ["standard", "low-memory"]) {
    const expectedShape = MEMORY_PROFILES[id];
    assert.deepEqual(profileJson.r2Demo.memoryProfiles[id], {
      id: expectedShape.id,
      cliName: expectedShape.cliName,
      lifecycleMemoryFloorMiB: expectedShape.lifecycleMemoryFloorMiB,
      writeMemoryFloorMiB: expectedShape.writeMemoryFloorMiB,
      screenshotMemoryFloorMiB: expectedShape.screenshotMemoryFloorMiB,
      recommendedWarmedHeadroomMiB: expectedShape.recommendedWarmedHeadroomMiB,
      recommendedPreStartHeadroomMiB: expectedShape.recommendedPreStartHeadroomMiB
    });
  }

  const tsSource = fs.readFileSync(
    path.join(REPO_ROOT, "apps", "web", "lib", "fabric", "memory-profile.ts"),
    "utf8"
  );
  assert.match(tsSource, /writeMemoryFloorMiB:\s*700/);
  assert.match(tsSource, /writeMemoryFloorMiB:\s*600/);
  assert.match(tsSource, /FABRIC_MEMORY_PROFILE/);

  const psR2 = fs.readFileSync(path.join(REPO_ROOT, "scripts", "r2-demo.ps1"), "utf8");
  assert.match(psR2, /\[ValidateSet\('Standard',\s*'LowMemory'\)\]/);
  assert.match(psR2, /MemoryProfileSync/);
  assert.match(psR2, /BusinessWriteFloorMiB/);

  const psPreflight = fs.readFileSync(
    path.join(REPO_ROOT, "scripts", "dev-lite-preflight.ps1"),
    "utf8"
  );
  assert.match(psPreflight, /\[ValidateSet\('Standard',\s*'LowMemory'\)\]/);
  assert.match(psPreflight, /Memory profile/);
});

test("dev-lite-preflight and r2-demo reject invalid -MemoryProfile values at CLI binding", () => {
  for (const script of ["scripts/dev-lite-preflight.ps1", "scripts/r2-demo.ps1"]) {
    assert.throws(() => {
      execFileSync(
        "powershell.exe",
        [
          "-NoProfile",
          "-ExecutionPolicy",
          "Bypass",
          "-File",
          path.join(REPO_ROOT, script),
          ...(script.includes("r2-demo") ? ["Status"] : ["-R2Demo"]),
          "-MemoryProfile",
          "500"
        ],
        { encoding: "utf8", stdio: "pipe" }
      );
    });
  }
});
