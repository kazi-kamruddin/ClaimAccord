import { resolveMemoryProfileFromEnv } from "../../lib/memory-profile.mjs";
import { STAFF_ACCOUNTS } from "../lib/config.mjs";
import { pause, sleepAbortable } from "../lib/pacing.mjs";
import { onboardSingleCustomerUI, signInCustomerUI, signInStaffUI } from "../lib/ui-actions.mjs";

export const id = "seg02-onboarding";
export const title = "Segment 2 — Stage 0 Customer Onboarding, Banking & Post-Onboarding Restart";
export const priority = "Essential";

export async function waitForPostStage0Healthy(
  terminal,
  signal,
  { maxAttempts = 24, pollIntervalMs = 2500, expectedMemoryProfile } = {},
) {
  let postStatus = await terminal.checkR2Status("post-stage0-restart", { quietTerminal: true });
  for (
    let i = 0;
    i < maxAttempts &&
    (postStatus.status !== "HEALTHY" || !postStatus.businessMemoryReady || (postStatus.workers?.length ?? 0) < 3);
    i++
  ) {
    await sleepAbortable(pollIntervalMs, signal);
    postStatus = await terminal.checkR2Status(`post-stage0-ready-${i}`, { quietTerminal: true });
  }
  if (postStatus.status !== "HEALTHY" || !postStatus.businessMemoryReady || (postStatus.workers?.length ?? 0) < 3) {
    throw new Error(
      `Post-Stage-0 restart failed health/memory check: status=${postStatus.status}, workers=${(postStatus.workers ?? []).join(",")}, RAM=${postStatus.availableMemoryMb} MiB`,
    );
  }
  if (
    expectedMemoryProfile &&
    ((postStatus.memoryProfile && postStatus.memoryProfile !== expectedMemoryProfile.id) ||
      (postStatus.businessWriteFloorMb && postStatus.businessWriteFloorMb !== expectedMemoryProfile.writeMemoryFloorMiB) ||
      (postStatus.memoryProfileSync && postStatus.memoryProfileSync.startsWith("MISMATCH")))
  ) {
    throw new Error(
      `Post-Stage-0 restart memory profile mismatch: expected ${expectedMemoryProfile.id} (${expectedMemoryProfile.writeMemoryFloorMiB} MiB), observed ${postStatus.memoryProfile} (${postStatus.businessWriteFloorMb} MiB, sync=${postStatus.memoryProfileSync}).`,
    );
  }
  return postStatus;
}

export function isValidationOnboarding(opts, checkpoint) {
  return Boolean(
    opts?.mode === "validation" ||
      checkpoint?.state?.executionScope === "validation" ||
      checkpoint?.state?.mode === "validation",
  );
}

export async function run(ctx) {
  const { plan, checkpoint, browser, terminal, evidence, speed, opts, signal, choreography, memoryProfile = resolveMemoryProfileFromEnv() } = ctx;
  const singleCustomer = plan.defence || isValidationOnboarding(opts, checkpoint);
  await terminal.banner("SEGMENT 2 (STAGE 0): Customer Onboarding, KYC, Bank Link & OTP Premium");
  await choreography?.setStage(null, {
    scenario: "Stage 0 · Customer Onboarding",
    role: "Walkthrough Coordinator",
    action: singleCustomer ? "Onboarding customer (KYC, Bank link, OTP)" : "Onboarding demonstration customers, bank links & policies",
    progress: singleCustomer ? "Onboarding · Customer 1 of 1" : "Stage 0 · Setup",
  });

  const primaryOrder = singleCustomer ? ["kazi"] : ["kazi", "sumit", "abdullah", "sadik", "rakibul"];
  for (let i = 0; i < primaryOrder.length; i++) {
    const key = primaryOrder[i];
    const customer = plan.customers[key];
    const showDetailed = i === 0 && speed === "presentation";
    await choreography?.setStage(null, {
      scenario: "Stage 0 · Customer Onboarding",
      role: "New Customer / Insurer / Bank",
      action: `Onboarding ${customer.fullName} (KYC, Bank Link & Policy OTP)`,
      progress: `Customer ${i + 1} of ${primaryOrder.length}`,
    });
    await onboardSingleCustomerUI(ctx, customer, { presentationPacing: showDetailed });
    if (i === 0) {
      const custPage = await browser.getRolePage(`customer_${key}`, {
        expectedWorkspace: "policyholder",
        authenticateFn: (p) =>
          signInCustomerUI(p, customer.email, customer.fullName, speed, {
            expectedMemberId: checkpoint.state.customers[key]?.memberId,
            signal,
          }),
      });
      await evidence.captureScreenshot(custPage, id, "primary-customer-active-policy");
    }
    await browser.closeContext(`customer_${key}`);
  }

  // Handle S8 & S9 accounts depending on profile & mode
  if (!singleCustomer && plan.profile === "rehearsal") {
    for (const sup of [plan.supplementary.s8AuditSampling, plan.supplementary.s9ApprovalRetire]) {
      await onboardSingleCustomerUI(ctx, sup, { presentationPacing: false });
      await browser.closeContext(`customer_${sup.key}`);
    }
  } else if (!singleCustomer) {
    // Presentation uses pre-seeded unused accounts BI-9B73X78Y & BI-WE2S5EDY (never modified/re-onboarded)
    checkpoint.recordCustomer("s8Audit", {
      ...plan.supplementary.s8AuditSampling,
      status: "PRE_SEEDED_ACTIVE",
    });
    checkpoint.recordCustomer("s9Retire", {
      ...plan.supplementary.s9ApprovalRetire,
      status: "PRE_SEEDED_ACTIVE",
    });
  }

  // Controlled post-Stage-0 restart without -Onboarding to reclaim ca-insurer RAM
  if (opts.restartAfterOnboarding && !checkpoint.state.restartedWithoutOnboarding) {
    await terminal.banner("POST-STAGE-0 RAM RELIEF: Restarting r2-demo Without -Onboarding", "", { showTerminal: true });
    await browser.close();
    await terminal.runPowerShell(["-File", ".\\scripts\\r2-demo.ps1", "Stop"], {
      label: "r2-demo Stop (reclaim ca-insurer RAM)",
      logName: "post-stage0-stop",
    });
    await terminal.runPowerShell(
      ["-File", ".\\scripts\\r2-demo.ps1", "Start", "-MemoryProfile", memoryProfile.cliName],
      {
        label: `r2-demo Start (without -Onboarding, memory=${memoryProfile.cliName})`,
        logName: "post-stage0-start",
      },
    );
    await waitForPostStage0Healthy(terminal, signal, { expectedMemoryProfile: memoryProfile });
    await terminal.checkR2Status("post-stage0-verified");
    await pause(speed, "afterTerminalCommandMs", signal);

    // Re-authenticate Insurer immediately to confirm auth cookie renewal
    const iPage = await browser.getRolePage("insurer", {
      expectedWorkspace: "insurer",
      expectedIdentity: STAFF_ACCOUNTS.insurer.displayName,
      authenticateFn: (p) => signInStaffUI(p, "insurer", "fast", signal),
    });
    await choreography?.setStage(iPage, {
      scenario: "Stage 0 · Post-Onboarding Restart",
      role: "Insurer Administrator",
      action: "Confirmed CA stopped & 5-peer R2 stack healthy",
      progress: "RAM Relief Complete",
    });
    await browser.saveStorage("insurer");
    await evidence.captureScreenshot(iPage, id, "post-stage0-restart-healthy");
    await pause(speed, "afterActionMs", signal);

    checkpoint.mutate((s) => {
      s.restartedWithoutOnboarding = true;
    });
  }

  return {
    summary: `Onboarded ${primaryOrder.length} core customer(s)${singleCustomer ? "" : plan.profile === "rehearsal" ? " and 2 synthetic extras" : " and reused 2 existing accounts"}. Automatic restart: ${checkpoint.state.restartedWithoutOnboarding}`,
  };
}
