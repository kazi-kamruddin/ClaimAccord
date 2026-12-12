import { BASE_URL, STAFF_ACCOUNTS } from "../lib/config.mjs";
import { pause } from "../lib/pacing.mjs";
import { signInStaffUI } from "../lib/ui-actions.mjs";

export const id = "seg14-final-health";
export const title = "Segment 14 — Final Five-Peer Consistency, Showcase & Report Index";
export const priority = "Essential";

export async function run(ctx) {
  const { browser, evidence, terminal, speed, signal } = ctx;
  terminal.banner("SEGMENT 14: Final Ledger Health & Recording Evidence Bundle");

  const finalStatus = await terminal.checkR2Status("seg14-final");
  if (finalStatus.status !== "HEALTHY") {
    throw new Error(`Final health check reported ${finalStatus.status}. Inspect ${finalStatus.logPath}`);
  }
  await terminal.runCommand("node", ["scripts/walkthrough/peer-heads.mjs"], {
    label: "Compare all five peer heights and block hashes",
    logName: "final-peer-heads",
  });
  await pause(speed, "afterTerminalCommandMs", signal);

  // Visit Insurer overview & /showcase cleanly for thesis figures
  const iPage = await browser.getRolePage("insurer", {
    expectedWorkspace: "insurer",
    expectedIdentity: STAFF_ACCOUNTS.insurer.displayName,
    authenticateFn: (p) => signInStaffUI(p, "insurer", speed, signal),
  });
  await iPage.goto(`${BASE_URL}/workspace/insurer`);
  await pause(speed, "afterActionMs", signal);
  await evidence.captureScreenshot(iPage, id, "final-insurer-overview");

  await iPage.goto(`${BASE_URL}/showcase`);
  await iPage.getByRole("heading", { name: "One insurance journey. Five institutional boundaries." }).waitFor({ state: "visible", timeout: 25_000 });
  await pause(speed, "afterOracleDecisionMs", signal);
  await evidence.captureScreenshot(iPage, id, "final-showcase");

  const { indexPath } = evidence.writeReports();
  return {
    summary: `Final status=${finalStatus.status} (RAM=${finalStatus.availableMemoryMb} MB), index=${indexPath}`,
  };
}
