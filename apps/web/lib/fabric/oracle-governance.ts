export type GovernanceRole = "insurerAdmin" | "auditor" | "hospitalOfficer";
type Field = {
  name: string;
  label: string;
  type?: "number" | "json" | "select";
  optional?: boolean;
  placeholder?: string;
  options?: ReadonlyArray<{ value: string; label: string }>;
};
type Action = { label: string; roles: GovernanceRole[]; fields: Field[] };
const issuer: Field = { name: "issuerId", label: "Issuer ID", placeholder: "e.g. hospital-his-1" };
const key: Field = { name: "keyVersion", label: "Key version", type: "number", placeholder: "1" };
const roster: Field = { name: "version", label: "Roster version", placeholder: "roster-v1" };
const release: Field = { name: "releaseId", label: "Release ID", placeholder: "release-v1" };
const hash = (label: string, placeholder = "64 hexadecimal characters"): Field => ({ name: "digest", label, placeholder });

export const oracleGovernanceActions = {
  ProposeSourceIssuer: { label: "Propose issuer", roles: ["insurerAdmin"], fields: [
    issuer,
    { name: "kind", label: "Kind", type: "select", options: [
      { value: "HOSPITAL_HIS", label: "Hospital information system" },
      { value: "REGULATOR_TARIFF", label: "Regulator tariff" },
      { value: "REGULATOR_LICENSE", label: "Regulator license" },
    ] },
    { name: "publicKey", label: "Ed25519 public key", placeholder: "Base64 or hex public key" },
    key,
    { name: "validFrom", label: "Valid from (UTC, YYYY-MM-DDTHH:MM:SSZ)", placeholder: "2026-01-01T00:00:00Z" },
    { name: "validUntil", label: "Valid until (UTC, YYYY-MM-DDTHH:MM:SSZ)", placeholder: "2027-01-01T00:00:00Z" },
    { name: "facts", label: "Authorized fact types (JSON)", type: "json", placeholder: '["HOSPITAL_INVOICE","TARIFF_BAND"]' },
    { name: "controlDomain", label: "Control domain", placeholder: "e.g. hospital-billing" },
    { name: "hospitalId", label: "Hospital ID (optional, hospital information system)", optional: true, placeholder: "e.g. hospital-partner-01" },
  ] },
  ApproveSourceIssuer: { label: "Approve issuer key", roles: ["insurerAdmin", "auditor", "hospitalOfficer"], fields: [issuer, key] },
  RevokeSourceIssuer: { label: "Revoke issuer key", roles: ["insurerAdmin", "auditor"], fields: [issuer, key] },
  AnchorSourceFeed: { label: "Anchor a signed feed", roles: ["hospitalOfficer", "insurerAdmin"], fields: [
    issuer, key, { name: "feedVersion", label: "Feed version", type: "number", placeholder: "1" }, hash("Merkle root"),
    { name: "effectiveAt", label: "Effective at (UTC, YYYY-MM-DDTHH:MM:SSZ)", placeholder: "2026-11-21T00:00:00Z" },
    { name: "coverageHash", label: "Coverage hash", placeholder: "64 hexadecimal characters" },
    { name: "signature", label: "Anchor signature", placeholder: "Ed25519 signature" },
  ] },
  ProposeOracleRoster: { label: "Propose three-node roster", roles: ["insurerAdmin"], fields: [
    roster, { name: "subjects", label: "Node subject IDs and key versions (JSON)", type: "json", placeholder: '[{"subjectId":"oracle1","keyVersion":1}]' },
  ] },
  ApproveOracleRoster: { label: "Approve roster", roles: ["insurerAdmin", "auditor"], fields: [roster] },
  ActivateOracleRoster: { label: "Activate roster", roles: ["insurerAdmin"], fields: [roster] },
  RevokeOracleSubject: { label: "Revoke Oracle key", roles: ["insurerAdmin", "auditor"], fields: [
    { name: "subject", label: "Oracle node ID", placeholder: "oracle1" }, key, hash("Revocation reason hash"),
  ] },
  RegisterMedicalModelRelease: { label: "Register model release", roles: ["insurerAdmin"], fields: [
    release,
    { name: "modelVersion", label: "Model version", placeholder: "model-v1" },
    hash("Evaluator artifact hash"),
    { name: "featureSchema", label: "Feature schema", placeholder: "medical-features-v1" },
    { name: "calibrationVersion", label: "Calibration version", placeholder: "cal-v1" },
    { name: "task", label: "Model role", type: "select", options: [
      { value: "routing", label: "Routing" },
      { value: "advisory", label: "Advisory" },
    ] },
  ] },
  ShadowMedicalModelRelease: { label: "Record shadow evidence", roles: ["insurerAdmin"], fields: [release, hash("Shadow evidence hash")] },
  ApproveMedicalModelRelease: { label: "Approve model release", roles: ["insurerAdmin", "auditor"], fields: [release] },
  ActivateMedicalModelRelease: { label: "Activate approved release", roles: ["insurerAdmin"], fields: [release] },
  HoldMedicalModelRelease: { label: "Hold release", roles: ["insurerAdmin", "auditor"], fields: [release, hash("Hold reason hash")] },
  RequestMedicalModelResume: { label: "Request held release resume", roles: ["insurerAdmin"], fields: [release, hash("Resume reason hash")] },
} satisfies Record<string, Action>;

export type GovernanceAction = keyof typeof oracleGovernanceActions;
export type GovernanceRecord = { id?: string; issuerId?: string; kind?: string; keyVersion?: number; feedVersion?: number;
  hospitalId?: string;
  root?: string; version?: string; status?: string; approvedAt?: string; subjects?: Array<{ subjectId: string; keyVersion: number }>;
  approvedMsps?: string[]; modelVersion?: string; activationEligibleAt?: string };
export type GovernanceView = { supported: boolean; issuers: GovernanceRecord[]; feeds: GovernanceRecord[];
  rosters: GovernanceRecord[]; releases: GovernanceRecord[] };
