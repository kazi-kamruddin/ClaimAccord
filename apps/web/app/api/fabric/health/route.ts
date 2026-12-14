import { NextResponse } from "next/server";
import { ledger } from "@/lib/fabric/ledger";
import { configuredLedgerProvisioningId } from "@/lib/fabric/ledger-instance";
import { resolveActiveMemoryProfile } from "@/lib/fabric/memory-profile";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  try {
    const schemaVersion = await ledger.schemaVersion();
    const expectedSchemaVersion = Number(process.env.FABRIC_EXPECTED_SCHEMA_VERSION ?? "15");
    if (schemaVersion !== expectedSchemaVersion) {
      return NextResponse.json({
        status: "incompatible",
        channel: process.env.FABRIC_CHANNEL_NAME ?? "insurance-channel",
        chaincode: process.env.FABRIC_CHAINCODE_NAME ?? "insurance-contract",
        schemaVersion,
        expectedSchemaVersion,
      }, { status: 503, headers: { "Cache-Control": "no-store" } });
    }
    const memoryProfile = resolveActiveMemoryProfile();
    return NextResponse.json({
      status: "ok",
      channel: process.env.FABRIC_CHANNEL_NAME ?? "insurance-channel",
      chaincode: process.env.FABRIC_CHAINCODE_NAME ?? "insurance-contract",
      schemaVersion,
      expectedSchemaVersion,
      ledgerProvisioningId: configuredLedgerProvisioningId() ?? null,
      memoryProfile: memoryProfile.id,
      writeMemoryFloorMiB: memoryProfile.writeMemoryFloorMiB,
    }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Fabric health check failed", error);
    return NextResponse.json(
      { status: "unavailable", message: "Fabric Gateway is not reachable" },
      { status: 503 },
    );
  }
}
