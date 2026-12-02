import { describe, expect, it } from "vitest";
import {
  bankDisplayName,
  formatActorLabel,
  formatDateTimeDhaka,
  formatEnumLabel,
  formatModelLabel,
  organizationLabel,
} from "./labels";

describe("UI display label helpers", () => {
  it("maps internal organization MSPs and bank IDs to customer-facing names", () => {
    expect(organizationLabel("InsurerMSP")).toBe("Block-Insure");
    expect(organizationLabel("HospitalMSP")).toBe("Hospital Network");
    expect(organizationLabel("AuditorMSP")).toBe("Audit Panel");
    expect(bankDisplayName("bank-demo")).toBe("Bangladesh Commercial Bank");
    expect(
      bankDisplayName("bank-2", [{ id: "bank-2", name: "Dhaka Trust Bank" }]),
    ).toBe("Dhaka Trust Bank");
  });

  it("formats enums, actor subjects, and Dhaka timestamps cleanly", () => {
    expect(formatEnumLabel("CLARIFICATION_DOCUMENT")).toBe("Clarification document");
    expect(formatEnumLabel("hospitalOfficer")).toBe("Hospital officer");
    expect(formatActorLabel("auditor3")).toBe("Auditor 3");
    expect(formatActorLabel("oracle2")).toBe("Oracle Node 2");
    expect(formatDateTimeDhaka("2026-11-21T06:30:00Z")).toContain("BST");
    expect(formatDateTimeDhaka(undefined, "Set when opened")).toBe("Set when opened");
  });

  it("labels current and historical diagnostic models without exposing their internal IDs", () => {
    expect(formatModelLabel("fabric-xgb-synthetic-v1")).toBe("Diagnostic Risk Model v1");
    expect(formatModelLabel("fabric-xgb-synthetic-e3")).toBe("Diagnostic Risk Model E3");
    expect(formatModelLabel("fabric-ebm-synthetic-e4")).toBe("Diagnostic Risk Model E4");
    expect(formatModelLabel("other-model-v2")).toBe("other-model-v2");
  });
});
