import { resolveMemoryProfileFromEnv } from "../../lib/memory-profile.mjs";
import { STAFF_ACCOUNTS } from "../lib/config.mjs";
import { presentClick, presentFrameResult } from "../lib/choreography.mjs";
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

export function verifyPresentationRoutes(plan, report) {
  if (plan.defence) {
    const row = report.rows.find(r => r.id === "S1_clean_auto_payout");
    if (!row || !["PANEL_REVIEW", "REQUEST_EVIDENCE"].includes(row.round1)) {
      throw new Error("Cannot establish the live S1 route before defence enrollment.");
    }
    return;
  }
  for (const key of ["S1", "S5"]) resolveScenarioFixture(plan, key, report);
  for (const prefix of ["S2_", "S8_"]) {
    const row = report.rows.find(r => r.id.startsWith(prefix));
    if (row?.ood === false && row.round1 === "REQUEST_EVIDENCE") continue;
    if (plan.allowHistorical && row?.ood === true && row.round1 === "PANEL_REVIEW") continue;
    throw new Error(prefix + "payment window unavailable. Stopped before presentation enrollment.");
  }
}

export async function verifyRetainedExamples(defence = false) {
  const { withDevLitePeer } = await import("../../dev-lite-gateway.mjs");
  const { readClaimDossierAnchor } = await import("../../export-dossier-readback.mjs");
  const { HISTORICAL_EXAMPLES, verifyHistoricalReadback } = await import("../lib/historical-showcase.mjs");
  return withDevLitePeer("insurer", async connection => {
    const verified = {};
    for (const [key, spec] of Object.entries(HISTORICAL_EXAMPLES)) {
      if (defence ? ["timeout", "audit"].includes(key) : ["rejection", "panel"].includes(key)) continue;
      const readback = await readClaimDossierAnchor(connection, spec.claimId);
      verifyHistoricalReadback(key, readback);
      verified[key] = { claimId: spec.claimId, blockHeight: readback.blockHeight };
    }
    return verified;
  });
}

export async function run(ctx) {
  const { terminal, checkpoint, browser, evidence, speed, plan, signal, choreography, memoryProfile = resolveMemoryProfileFromEnv() } = ctx;

  await terminal.banner("SEGMENT 1: Network Health, Daily Top-Up & Live E4 Readiness", "", { showTerminal: true });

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
  if (parsedE4.s1Go === null || (!plan.defence && parsedE4.s5Go === null)) throw new Error("Cannot parse E4 readiness. Check the projection log.");
  if (plan.profile === "presentation") {
    verifyPresentationRoutes(plan, parsedE4);
    if (plan.allowHistorical) {
      await terminal.banner("Live claims and verified historical examples", "Checking retained evidence before enrollment", { showTerminal: true });
      const proofs = await verifyRetainedExamples(plan.defence);
      checkpoint.mutate(s => { s.historicalPreflight = proofs; });
      await terminal.writePresenterOutput?.("Verified historical examples (read-only)", JSON.stringify(proofs, null, 2));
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
  await choreography?.setStage(insurerPage, {
    scenario: "Segment 1 · System & Oracle Readiness",
    role: "Insurer Administrator",
    action: "Verifying 3-of-3 Oracle worker quorum on verification console",
    progress: "Readiness Check",
  });
  await navigateWorkspaceSection(insurerPage, "insurer", "verification", speed, signal);
  const refreshBtn = insurerPage.getByRole("button", { name: "Refresh status", exact: true });
  await presentClick(insurerPage, refreshBtn, { speedKey: speed, signal, choreography });
  const quorumEl = insurerPage.getByText(/Verification quorum/i);
  await presentFrameResult(insurerPage, quorumEl, {
    speedKey: speed,
    pauseKind: "afterOracleDecisionMs",
    signal,
    choreography,
  });
  await evidence.captureScreenshot(insurerPage, id, "verification-3of3-healthy");

  return {
    summary: `HEALTHY (RAM ${status.availableMemoryMb} MiB, profile=${memoryProfile.id}:${memoryProfile.writeMemoryFloorMiB}MiB, workers=${status.workers.length}, S1_GO=${parsedE4.s1Go}, S5_GO=${parsedE4.s5Go})`,
  };
}
