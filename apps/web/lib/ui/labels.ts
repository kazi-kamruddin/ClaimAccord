const ORGANIZATION_LABELS: Record<string, string> = {
  InsurerMSP: "Block-Insure",
  HospitalMSP: "Hospital Network",
  BankMSP: "Partner Bank",
  AuditorMSP: "Audit Panel",
  OracleMSP: "Verification Network",
};

export function organizationLabel(msp: string): string {
  return ORGANIZATION_LABELS[msp] ?? msp;
}

export function formatModelLabel(version: string): string {
  switch (version) {
    case "fabric-xgb-synthetic-v1": return "Diagnostic Risk Model v1";
    case "fabric-xgb-synthetic-e3": return "Diagnostic Risk Model E3";
    case "fabric-ebm-synthetic-e4": return "Diagnostic Risk Model E4";
    default: return version;
  }
}

export function bankDisplayName(
  bankId: string,
  banks?: ReadonlyArray<{ id: string; name?: string | null }>,
): string {
  const matched = banks?.find((item) => item.id === bankId)?.name?.trim();
  if (matched) return matched;
  if (bankId === "bank-demo") return "Bangladesh Commercial Bank";
  return bankId;
}

export function formatEnumLabel(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return "";
  const spaced = trimmed
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
  return spaced ? `${spaced[0].toUpperCase()}${spaced.slice(1)}` : "";
}

const dhakaFormatter = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Dhaka",
  dateStyle: "medium",
  timeStyle: "short",
});

export function formatDateTimeDhaka(iso?: string | null, fallback = "—"): string {
  if (!iso || !iso.trim()) return fallback;
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return fallback;
  return `${dhakaFormatter.format(parsed)} BST`;
}

export function formatActorLabel(subject: string): string {
  const trimmed = subject.trim();
  if (!trimmed) return trimmed;
  const auditorMatch = /^auditor[-_]?(\d+)$/i.exec(trimmed);
  if (auditorMatch) return `Auditor ${auditorMatch[1]}`;
  const oracleMatch = /^oracle[-_]?(\d+)$/i.exec(trimmed);
  if (oracleMatch) return `Oracle Node ${oracleMatch[1]}`;
  return trimmed;
}
