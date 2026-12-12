import { resolveMemoryProfileFromEnv } from "../../lib/memory-profile.mjs";
import { STAFF_ACCOUNTS } from "../lib/config.mjs";
import { pause } from "../lib/pacing.mjs";
import { parseLiveE4Output } from "../lib/terminal.mjs";
import { resolveScenarioFixture } from "../lib/fixtures.mjs";
import { navigateWorkspaceSection, signInStaffUI } from "../lib/ui-actions.mjs";

export const id = "seg01-health";
export const title = "Segment 1 — Network Health, History Top-Up & Live E4 Readiness";
export const priority = "Essential";

export function assertStatusMatchesMemoryProfile(status, expectedProfile = resolveMemoryProfileFromEnv()) {
  if (status.status !== "HEALTHY") {
    throw new Error(`Expected r2-demo Status HEALTHY before starting, got ${status.status}.${status.logPath ? ` Inspect ${status.logPath}` : ""}`);
  }
  if (status.memoryProfile !== expectedProfile.id || status.businessWriteFloorMb !== expectedProfile.writeMemoryFloorMiB) {
    throw new Error(
      `Memory profile mismatch between walkthrough (${expectedProfile.id}, ${expectedProfile.writeMemoryFloorMiB} MiB) and running R2 services (${status.memoryProfile}, ${status.businessWriteFloorMb} MiB). Restart r2-demo with -MemoryProfile ${expectedProfile.cliName}.`,
    );
  }
  if (status.memoryProfileSync && status.memoryProfileSync.startsWith("MISMATCH")) {
    throw new Error(`R2 service memory-profile drift detected: ${status.memoryProfileSync}.`);
  }
  if (!status.businessMemoryReady) {
    throw new Error(`Available RAM (${status.availableMemoryMb} MiB) is below ${expectedProfile.id} write floor (${status.businessWriteFloorMb} MiB).`);
  }
}

export async function run(ctx) {
  const { terminal, checkpoint, browser, evidence, speed, plan, signal, memoryProfile = resolveMemoryProfileFromEnv() } = ctx;

  terminal.banner("SEGMENT 1: Network Health, Daily Top-Up & Live E4 Readiness");

  const status = await terminal.checkR2Status("seg01-start");
  assertStatusMatchesMemoryProfile(status, memoryProfile);
  if (status.workers.length < 3) {
    throw new Error(`Expected 3 active Oracle workers, found: ${status.workers.join(", ")}`);
  }

  await terminal.runCommand(
    "node",
    ["benchmarks/ml-v2/demo-history/import.mjs", "--top-up", "--memory-profile", memoryProfile.id],
    {
      label: `Daily Hospital 2 history top-up (${memoryProfile.id})`,
      logName: "history-top-up",
    },
  );

  const e4Res = await terminal.runCommand(
    "node",
    ["data/dev-lite/hands-on-readiness/check-live-e4.mjs", plan.serviceDate],
    {
      label: "Live Fabric History E4 Pre-Check",
      logName: "check-live-e4",
    },
  );
  const parsedE4 = parseLiveE4Output(e4Res.stdout);
  if (parsedE4.s1Go === null || parsedE4.s5Go === null) throw new Error("Cannot parse E4 readiness. Check the projection log.");
  if (plan.profile === "presentation") {
    for (const key of ["S1", "S5"]) resolveScenarioFixture(plan, key, parsedE4);
    for (const prefix of ["S2_", "S8_"]) {
      const row = parsedE4.rows.find(r => r.id.startsWith(prefix));
      if (!row || row.ood || row.round1 !== "REQUEST_EVIDENCE") throw new Error(prefix + "payment window unavailable. Stopped before presentation enrollment.");
    }
  }
  checkpoint.mutate((s) => {
    s.liveE4Report = {
      checkedAt: new Date().toISOString(),
      serviceDate: plan.serviceDate,
      ...parsedE4,
    };
  });
  await pause(speed, "afterTerminalCommandMs", signal);

  const insurerPage = await browser.getRolePage("insurer", {
    expectedWorkspace: "insurer",
    expectedIdentity: STAFF_ACCOUNTS.insurer.displayName,
    authenticateFn: (p) => signInStaffUI(p, "insurer", speed, signal),
  });
  await navigateWorkspaceSection(insurerPage, "insurer", "verification");
  const refreshBtn = insurerPage.getByRole("button", { name: "Refresh status", exact: true });
  await refreshBtn.click();
  await insurerPage.getByText(/Verification quorum/i).waitFor({ state: "visible", timeout: 30_000 });
  await pause(speed, "afterOracleDecisionMs", signal);
  await evidence.captureScreenshot(insurerPage, id, "verification-3of3-healthy");

  return {
    summary: `HEALTHY (RAM ${status.availableMemoryMb} MiB, profile=${memoryProfile.id}:${memoryProfile.writeMemoryFloorMiB}MiB, workers=${status.workers.length}, S1_GO=${parsedE4.s1Go}, S5_GO=${parsedE4.s5Go})`,
  };
}
