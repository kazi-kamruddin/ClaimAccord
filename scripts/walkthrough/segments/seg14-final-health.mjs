import { BASE_URL, STAFF_ACCOUNTS } from "../lib/config.mjs";
import { presentFrameResult } from "../lib/choreography.mjs";
import { pause } from "../lib/pacing.mjs";
import { signInStaffUI } from "../lib/ui-actions.mjs";

export const id = "seg14-final-health";
export const title = "Segment 14 — Final Five-Peer Consistency, Showcase & Report Index";
export const priority = "Essential";

export async function run(ctx) {
  const { browser, evidence, terminal, speed, signal, choreography } = ctx;
  await terminal.banner(
    "SEGMENT 14: Final Ledger Health & Recording Evidence Bundle",
    "Comparing all 5 Fabric peer heights & block hashes",
    { showTerminal: true },
  );

  const finalStatus = await terminal.checkR2Status("seg14-final");
  if (finalStatus.status !== "HEALTHY") {
    throw new Error(`Final health check reported ${finalStatus.status}. Inspect ${finalStatus.logPath}`);
  }
  await terminal.runCommand("node", ["scripts/walkthrough/peer-heads.mjs"], {
    label: "Compare all five peer heights and block hashes",
    logName: "final-peer-heads",
  });
  await pause(speed, "afterProofMs", signal);

  // Visit Insurer overview & /showcase cleanly for thesis figures
  const iPage = await browser.getRolePage("insurer", {
    expectedWorkspace: "insurer",
    expectedIdentity: STAFF_ACCOUNTS.insurer.displayName,
    authenticateFn: (p) => signInStaffUI(p, "insurer", speed, signal),
  });
  await choreography?.setStage(iPage, {
    scenario: "Segment 14 · Architecture Showcase",
    role: "Insurer Administrator",
    action: "Reviewing final insurer ledger overview",
    progress: "Finale · Overview",
  });
  await iPage.goto(`${BASE_URL}/workspace/insurer`);
  await presentFrameResult(iPage, iPage.locator("main"), {
    speedKey: speed,
    pauseKind: "afterActionMs",
    signal,
    choreography,
  }).catch(() => undefined);
  await evidence.captureScreenshot(iPage, id, "final-insurer-overview");

  await choreography?.setStage(iPage, {
    scenario: "Segment 14 · Architecture Showcase",
    role: "Architecture Showcase",
    action: "Presenting the five institutional trust boundaries",
    progress: "Finale · Showcase",
  });
  await iPage.goto(`${BASE_URL}/showcase`);
  const showcaseH1 = iPage.getByRole("heading", { name: "One insurance journey. Five institutional boundaries." });
  await presentFrameResult(iPage, showcaseH1, {
    speedKey: speed,
    pauseKind: "afterOracleDecisionMs",
    signal,
    choreography,
    timeout: 25_000,
  });
  await evidence.captureScreenshot(iPage, id, "final-showcase");

  const { indexPath } = evidence.writeReports();
  return {
    summary: `Final status=${finalStatus.status} (RAM=${finalStatus.availableMemoryMb} MB), index=${indexPath}`,
  };
}
