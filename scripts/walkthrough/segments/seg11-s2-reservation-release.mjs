import { MAX_STANDALONE_WAIT_MS, STAFF_ACCOUNTS } from "../lib/config.mjs";
import { presentClick, presentFrameResult } from "../lib/choreography.mjs";
import { waitUntilDeadline } from "../lib/pacing.mjs";
import { loadMedicalCaseUI, signInStaffUI } from "../lib/ui-actions.mjs";

export const id = "seg11-s2-reservation-release";
export const title = "Segment 11 (S2 Revisit) — Return Reserved Cover After 30-Min Appeal Window";
export const priority = "Supplementary";

export async function run(ctx) {
  const { checkpoint, browser, evidence, terminal, speed, signal, choreography } = ctx;
  const s2State = checkpoint.state.scenarios.S2;
  const claimId = s2State?.claimId;
  if (!claimId) {
    throw new Error("Segment 11 requires S2 claimId from seg04-s2-timeout-reject.");
  }

  await terminal.banner(`SEGMENT 11: Return Reserved Cover on Rejected S2 Claim (${claimId})`);

  const iPage = await browser.getRolePage("insurer", {
    expectedWorkspace: "insurer",
    expectedIdentity: STAFF_ACCOUNTS.insurer.displayName,
    authenticateFn: (p) => signInStaffUI(p, "insurer", speed, signal),
  });
  await choreography?.setStage(iPage, {
    scenario: "S2 Revisit · Reserved Cover Release",
    role: "Insurer Administrator",
    action: "Returning reserved benefit cover after 30-minute appeal window",
    progress: "Phase · Cover Release",
  });
  let view = await loadMedicalCaseUI(iPage, "claims", claimId, speed, signal);

  if (view.claim.medicalReservationReleasedAt) {
    await presentFrameResult(iPage, iPage.locator("#medical-review"), {
      speedKey: speed,
      pauseKind: "afterActionMs",
      signal,
      choreography,
    });
    await evidence.captureScreenshot(iPage, id, "s2-reservation-already-released");
    return { summary: `S2 reservation already released at ${view.claim.medicalReservationReleasedAt}` };
  }

  const closedAt = view.review?.closedAt || s2State.closedAt;
  const eligibleUntil =
    view.review?.appealEligibleUntil ||
    s2State.appealEligibleUntil ||
    (closedAt ? new Date(Date.parse(closedAt) + 30 * 60_000).toISOString() : null);

  if (eligibleUntil) {
    const remainingMs = Date.parse(eligibleUntil) - Date.now();
    if (remainingMs + 2000 > MAX_STANDALONE_WAIT_MS) {
      const mins = Math.ceil(remainingMs / 60_000);
      await evidence.captureScreenshot(iPage, id, "s2-reservation-waiting-cap");
      return {
        status: "deferred_wait_cap",
        summary: `Release deferred with ${mins} min remaining until ${eligibleUntil}. The wait would exceed the 10-minute cap.`,
      };
    }
    if (remainingMs > 0) {
      const relWaitStart = Date.now();
      await waitUntilDeadline(eligibleUntil, {
        label: "S2 30-min appeal expiry before reservation release",
        signal,
        onTick: async (leftMs) => {
          await choreography?.setWait(iPage, {
            title: "Waiting for 30-min appeal expiry",
            detail: "Reserved benefit cover unlocks automatically once appeal deadline passes",
            startedAtMs: relWaitStart,
            remainingMs: leftMs,
          });
        },
      });
      await choreography?.clearWait(iPage);
    }
  }

  view = await loadMedicalCaseUI(iPage, "claims", claimId, speed, signal);
  const relBtn = iPage.locator("#medical-review").getByRole("button", { name: "Return reserved cover to the policy", exact: true });
  if (await relBtn.isVisible().catch(() => false)) {
    const req = iPage.waitForResponse((r) => new URL(r.url()).pathname === "/api/medical/review" && r.request().method() === "POST");
    await presentClick(iPage, relBtn, { speedKey: speed, signal, choreography });
    const resp = await req;
    if (!resp.ok()) throw new Error(`Return reserved cover failed: ${await resp.text()}`);
    view = await loadMedicalCaseUI(iPage, "claims", claimId, speed, signal);
    if (!view.claim.medicalReservationReleasedAt) {
      throw new Error(`Reservation release did not record medicalReservationReleasedAt on ${claimId}.`);
    }
    await presentFrameResult(iPage, iPage.locator("#medical-review"), {
      speedKey: speed,
      pauseKind: "afterCertificateMs",
      signal,
      choreography,
    });
    await evidence.captureScreenshot(iPage, id, "s2-reservation-released");
  } else {
    return {
      status: "deferred_wait_cap",
      summary: `Reservation release button not yet enabled at ledger time (${eligibleUntil ?? "unknown"}).`,
    };
  }

  checkpoint.recordScenario("S2", {
    reservationReleasedAt: view.claim.medicalReservationReleasedAt,
  });
  return { summary: `S2 reservation released (${view.claim.medicalReservationReleasedAt})` };
}
