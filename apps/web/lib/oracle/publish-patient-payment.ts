import "server-only";
import { findDemoAccount } from "@/lib/auth/accounts";
import type { Session } from "@/lib/auth/session-token";
import { medicalDevLiteChannel } from "@/lib/fabric/medical-channel";
import { resolveActiveMemoryProfile } from "@/lib/fabric/memory-profile";

const errors: Record<string, string> = {
  BANK_SCOPE_MISMATCH: "This claim is outside the Bank's payment scope.",
  CLAIM_VERSION_CHANGED: "Refresh and confirm payment for the current claim version.",
  EVIDENCE_ROUND_MISMATCH: "The claim's evidence round has changed.",
};

function formatPaymentMemoryError(result: { availableMiB?: number; requiredMiB?: number; memoryProfile?: string } | null) {
  const active = resolveActiveMemoryProfile();
  const required = result?.requiredMiB ?? active.writeMemoryFloorMiB;
  const profileId = result?.memoryProfile ?? active.id;
  const observed = result?.availableMiB !== undefined ? ` (observed ${result.availableMiB} MiB; profile: ${profileId})` : ` (profile: ${profileId})`;
  return `Payment confirmation needs at least ${required} MiB available on the host${observed}.`;
}

export async function publishPatientPayment(session: Session, claimId: string, claimVersion: number) {
  const account = findDemoAccount(session.accountId);
  if (session.role !== "bankOfficer" || account?.role !== "bankOfficer" || account.organization !== "BankMSP" || !account.subjectId) {
    throw new Error("A Bank officer must confirm the patient's payment.");
  }
  const token = process.env.ORACLE_PAYMENT_PUBLISHER_TOKEN;
  if (process.env.FABRIC_CHANNEL_NAME !== medicalDevLiteChannel || !token) {
    throw new Error("The Bank payment publisher is not configured.");
  }
  let response: Response;
  try {
    response = await fetch("http://127.0.0.1:3414/v3/publish-payment", {
      method: "POST", headers: { authorization: "Bearer " + token, "content-type": "application/json" },
      body: JSON.stringify({ claimId, claimVersion, bankId: account.subjectId }),
      cache: "no-store", redirect: "error", signal: AbortSignal.timeout(180_000),
    });
  } catch {
    throw new Error("The Bank payment publisher was not reachable.");
  }
  const result = await response.json().catch(() => null) as {
    claimVersion?: number;
    requestId?: string;
    code?: string;
    availableMiB?: number;
    requiredMiB?: number;
    memoryProfile?: string;
  } | null;
  if (!response.ok || result?.claimVersion !== claimVersion || !result.requestId) {
    if (result?.code === "PUBLISHER_MEMORY_FLOOR") {
      throw new Error(formatPaymentMemoryError(result));
    }
    throw new Error((result?.code && errors[result.code]) ||
      "Payment can be confirmed only while the current claim awaits independent evidence.");
  }
  return { requestId: result.requestId, claimVersion };
}
