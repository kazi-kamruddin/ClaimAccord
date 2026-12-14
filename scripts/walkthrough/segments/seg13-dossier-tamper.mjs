import { existsSync } from "node:fs";
import path from "node:path";
import { STAFF_ACCOUNTS } from "../lib/config.mjs";
import { pause } from "../lib/pacing.mjs";
import { exportClaimDossierUI, signInStaffUI } from "../lib/ui-actions.mjs";

export const id = "seg13-dossier-tamper";
export const title = "Segment 13 — Peer-Anchored Dossier Verification + 1-Poisha Tamper Rejection Finale";
export const priority = "Essential";

export async function run(ctx) {
  const { checkpoint, browser, evidence, terminal, speed, signal, choreography } = ctx;
  await terminal.banner(
    "SEGMENT 13: Peer-Anchored Dossier Verification + 1-Poisha Tamper Rejection",
    "Independently auditing exported JSON against live Fabric peer readback",
    { showTerminal: true },
  );
  await choreography?.setStage(null, {
    scenario: "Segment 13 · Cryptographic Verification",
    role: "Independent Auditor / Verifier",
    action: "Verifying peer-anchored dossier & 1-poisha tamper rejection in PowerShell",
    progress: "Phase · Dossier Verification",
  });

  const s1ClaimId = checkpoint.state.scenarios.S1?.claimId;
  if (!s1ClaimId) {
    throw new Error("Segment 13 requires settled S1 claimId from seg03-s1-auto-payout.");
  }

  let s1Dossier = checkpoint.state.scenarios.S1?.dossierPath;
  if (!s1Dossier) {
    s1Dossier = evidence.dossierPath("s1-dossier.json");
    const iPage = await browser.getRolePage("insurer", {
      expectedWorkspace: "insurer",
      expectedIdentity: STAFF_ACCOUNTS.insurer.displayName,
      authenticateFn: (p) => signInStaffUI(p, "insurer", speed, signal),
    });
    await exportClaimDossierUI(iPage, s1ClaimId, s1Dossier, speed, signal);
  }

  let s1Readback = evidence.dossierPath("s1-readback.json");
  if (existsSync(s1Readback)) s1Readback = evidence.dossierPath(`s1-readback-${Date.now()}.json`);
  await terminal.exportReadback(s1ClaimId, s1Readback);

  const verifyOk = await terminal.verifyDossier(s1Dossier, s1Readback, {
    requireReadback: true,
    allowFailure: false,
    logName: "s1-verify-anchored",
  });
  if (!verifyOk.stdout.includes("ANCHORED TO SUPPLIED PEER READBACK")) {
    throw new Error(`Expected ANCHORED TO SUPPLIED PEER READBACK in verify_dossier output. Log: ${verifyOk.logPath}`);
  }
  await pause(speed, "afterProofMs", signal);

  // Tamper Rejection Proof: mutate amountMinor by +1 poisha on an offline copy
  const s1Tampered = evidence.dossierPath("s1-tampered-1poisha.json");
  terminal.createTamperedCopy(s1Dossier, s1Tampered);

  const verifyTamper = await terminal.verifyDossier(s1Tampered, s1Readback, {
    requireReadback: true,
    allowFailure: true,
    logName: "s1-verify-tampered",
  });
  if (verifyTamper.code !== 1 || !/Verification failed: Amounts differ across records/i.test(verifyTamper.stderr + verifyTamper.stdout)) {
    throw new Error("Tamper test did not produce the expected amount mismatch. Inspect the verification log.");
  }
  await pause(speed, "afterProofMs", signal);

  // Display full E4 conformal / oodFlag proof for S1 (plus S4/S5 if present)
  await terminal.inspectOracleProof(s1Readback, "s1-settled-readback");
  for (const key of ["S4", "S5"]) {
    const p = checkpoint.state.scenarios[key]?.dossierPath;
    if (p) {
      await terminal.inspectOracleProof(p, `${key.toLowerCase()}-proof`);
    }
  }
  await pause(speed, "afterProofMs", signal);

  checkpoint.mutate((s) => {
    s.artifacts.dossierVerification = {
      claimId: s1ClaimId,
      dossierPath: path.basename(s1Dossier),
      readbackPath: path.basename(s1Readback),
      tamperRejectedExitCode: verifyTamper.code,
    };
  });

  return {
    summary: `S1 ${s1ClaimId} ANCHORED TO SUPPLIED PEER READBACK; 1-poisha tamper rejected (exit ${verifyTamper.code})`,
  };
}
