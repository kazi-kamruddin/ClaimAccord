export type LedgerTimestamp = string;

export type PartnerAgreement = {
  assetType: "partnerAgreement";
  schemaVersion: number;
  id: string;
  partnerType: "HOSPITAL" | "BANK";
  partnerId: string;
  name: string;
  location: string;
  tier: string;
  accessScope: string;
  effectiveDate: string;
  expiryDate: string;
  status: "ACTIVE" | "SUSPENDED" | "ENDED";
  createdAt: LedgerTimestamp;
  updatedAt: LedgerTimestamp;
};

export type HospitalInvoice = {
  privacyCredentialId?: string;
  assetType: "hospitalInvoice";
  schemaVersion: number;
  id: string;
  hospitalId: string;
  patientReferenceHash: string;
  invoiceReferenceHash: string;
  treatmentHash: string;
  amountMinor: number;
  admissionDate: string;
  dischargeDate: string;
  status: "DRAFT" | "FINALIZED" | "VOID";
  createdAt: LedgerTimestamp;
  updatedAt: LedgerTimestamp;
};

export type HospitalModelFacts = {
  invoiceId: string; treatmentType: string; diagnosisCode: string; invoiceDate: string;
  expectedMinMinor: number; expectedMaxMinor: number; licenseStatus: "ACTIVE" | "SUSPENDED" | "BLACKLISTED";
};

export type PolicyPackage = {
  medicalRulesVersion?: number;
  assetType: "policyPackage";
  schemaVersion: number;
  id: string;
  version: number;
  name: string;
  description: string;
  premiumMinor: number;
  coverageLimitMinor: number;
  termsHash: string;
  hospitalIds?: string[];
  bankIds?: string[];
  status: "DRAFT" | "PUBLISHED" | "RETIRED";
  createdAt: LedgerTimestamp;
  updatedAt: LedgerTimestamp;
};

export type Policy = {
  medicalRulesVersion?: number;
  assetType: "policy";
  schemaVersion: number;
  id: string;
  packageId: string;
  packageVersion: number;
  policyholderId: string;
  startDate: string;
  endDate: string;
  premiumMinor: number;
  coverageLimitMinor: number;
  termsHash: string;
  hospitalIds?: string[];
  bankIds?: string[];
  status: "PENDING_PAYMENT" | "ACTIVE" | "GRACE" | "LAPSED" | "CANCELLED" | "EXPIRED";
  premiumIntervalDays?: number;
  gracePeriodDays?: number;
  paidThroughDate?: string;
  nextPremiumDueDate?: string;
  coverStartDate?: string;
  reinstatedDate?: string;
  cancelledDate?: string;
  renewedFromPolicyId?: string;
  cancellationReasonHash?: string;
  benefitPlanId?: string;
  benefitPlanVersion?: number;
  deathBenefitMinor?: number;
  surrenderBenefitMinor?: number;
  maturityBenefitMinor?: number;
  benefitRulesHash?: string;
  createdAt: LedgerTimestamp;
  updatedAt: LedgerTimestamp;
};

export type BankAccountReference = {
  assetType: "bankAccountReference";
  schemaVersion: number;
  id: string;
  bankId: string;
  ownerId: string;
  accountType: "CUSTOMER" | "INSURER";
  accountLabel: string;
  maskedAccount: string;
  accountTokenHash: string;
  currency: "BDT";
  balanceMinor: number;
  status: "VERIFIED" | "DISABLED";
  createdAt: LedgerTimestamp;
  updatedAt: LedgerTimestamp;
};

export type BankTransfer = {
  assetType: "bankTransfer";
  schemaVersion: number;
  id: string;
  bankId: string;
  sourceAccountId: string;
  destinationAccountId: string;
  policyId: string;
  mandateId: string;
  collectionId: string;
  paymentId: string;
  settlementId: string;
  amountMinor: number;
  currency: "BDT";
  method: "OTP" | "EFT" | "CLAIM_PAYOUT" | "REVERSAL" | "ADJUSTMENT_CREDIT" | "ADJUSTMENT_DEBIT";
  status: "SETTLED" | "BOUNCED";
  failureCode: string;
  externalReferenceHash: string;
  authorizationHash: string;
  createdAt: LedgerTimestamp;
};

export type BankAccountLinkRequest = {
  assetType: "bankAccountLink";
  schemaVersion: number;
  id: string;
  bankId: string;
  ownerId: string;
  accountLabel: string;
  maskedAccount: string;
  status: "PENDING" | "LINKED" | "REJECTED" | "CANCELLED";
  accountReferenceId: string;
  decisionHash: string;
  createdAt: LedgerTimestamp;
  updatedAt: LedgerTimestamp;
};

export type BankMandate = {
  assetType: "bankMandate";
  schemaVersion: number;
  id: string;
  policyId: string;
  accountReferenceId: string;
  ownerId: string;
  amountMinor: number;
  intervalDays: number;
  nextDebitDate: string;
  expiryDate: string;
  status: "PENDING" | "ACTIVE" | "REJECTED" | "CANCELLED" | "EXPIRED";
  decisionHash: string;
  createdAt: LedgerTimestamp;
  updatedAt: LedgerTimestamp;
};

export type PremiumPayment = {
  assetType: "premiumPayment";
  schemaVersion: number;
  id: string;
  policyId: string;
  mandateId: string;
  transferId: string;
  sourceAccountId: string;
  destinationAccountId: string;
  periodStartDate: string;
  periodEndDate: string;
  amountMinor: number;
  externalReferenceHash: string;
  method: "OTP" | "EFT";
  recordedAt: LedgerTimestamp;
};

export type PremiumAdjustment = {
  assetType: "premiumAdjustment";
  schemaVersion: number;
  id: string;
  paymentId: string;
  policyId: string;
  transferId: string;
  amountMinor: number;
  externalReferenceHash: string;
  reasonHash: string;
  type: "REVERSAL";
  recordedAt: LedgerTimestamp;
};

export type PremiumCollection = {
  assetType: "premiumCollection";
  schemaVersion: number;
  id: string;
  policyId: string;
  mandateId: string;
  dueDate: string;
  amountMinor: number;
  status: "DUE" | "RETRY" | "COMPLETED" | "FAILED" | "BOUNCED" | "SUPERSEDED";
  paymentId: string;
  transferId: string;
  failureHash: string;
  failureCode: string;
  attemptCount: number;
  createdAt: LedgerTimestamp;
  updatedAt: LedgerTimestamp;
};

export type BeneficiaryAllocation = { beneficiaryId: string; shareBps: number };

export type BenefitPlan = {
  assetType: "benefitPlan";
  schemaVersion: number;
  id: string;
  packageId: string;
  version: number;
  deathBenefitMinor: number;
  surrenderBenefitMinor: number;
  maturityBenefitMinor: number;
  rulesHash: string;
  status: "DRAFT" | "PUBLISHED" | "RETIRED";
  createdAt: LedgerTimestamp;
  updatedAt: LedgerTimestamp;
};

export type BeneficiaryDesignation = {
  assetType: "beneficiaryDesignation";
  schemaVersion: number;
  policyId: string;
  ownerId: string;
  revision: number;
  allocations: BeneficiaryAllocation[];
  updatedAt: LedgerTimestamp;
};

export type BenefitRequest = {
  assetType: "benefitRequest";
  schemaVersion: number;
  id: string;
  policyId: string;
  requesterId: string;
  benefitType: "DEATH" | "SURRENDER" | "MATURITY";
  benefitPlanId: string;
  benefitPlanVersion: number;
  benefitRulesHash: string;
  eventDate: string;
  amountMinor: number;
  evidenceHash: string;
  decisionHash: string;
  fundingReferenceHash: string;
  bankReferenceHash: string;
  status: "SUBMITTED" | "REJECTED" | "FUNDING_REQUIRED" | "PAYMENT_READY" | "PAID";
  allocations: BeneficiaryAllocation[];
  createdAt: LedgerTimestamp;
  updatedAt: LedgerTimestamp;
};

export type Liability = {
  assetType: "liability";
  schemaVersion: number;
  id: string;
  sourceType: "CLAIM" | "BENEFIT";
  sourceId: string;
  policyId: string;
  amountMinor: number;
  status: "FUNDING_REQUIRED" | "PAYMENT_READY" | "PAID";
  fundingReferenceHash: string;
  bankReferenceHash: string;
  createdAt: LedgerTimestamp;
  updatedAt: LedgerTimestamp;
};

export type ClaimStatus =
  | "SUBMITTED"
  | "HOSPITAL_VERIFIED"
  | "ORACLE_PENDING"
  | "ORACLE_FAILED"
  | "MEDICAL_REVIEW_REQUIRED"
  | "MEDICAL_REVIEW_PREPARING"
  | "MEDICAL_AUDIT_PENDING"
  | "NO_PAYABLE_AMOUNT"
  | "UNDER_REVIEW"
  | "APPEAL_SUBMITTED"
  | "APPROVED"
  | "REJECTED"
  | "SETTLEMENT_AUTHORIZED"
  | "SETTLED";

export type Claim = {
  medicalDuplicateReason?: "CROSS_HOSPITAL_OVERLAP";
  medicalDuplicateExplanationHash?: string;
  medicalRetirementHash?: string;
  medicalDuplicateReview?: boolean;
  medicalEvidenceRequired?: boolean;
  medicalRevisionKind?: "CORRECTION" | "APPEAL" | "CLARIFICATION" | "";
  medicalSettlementId?: string;
  medicalEscalatedAt?: string;
  medicalReservationReleasedAt?: string;
  medicalClarificationId?: string;
  medicalRecoveryUsed?: boolean;
  medicalSupplementHash?: string;
  episodeId?: string;
  episodeRevision?: number;
  medicalAssociationVersion?: number;
  assetType: "claim";
  schemaVersion: number;
  id: string;
  policyId: string;
  claimantId: string;
  hospitalId: string;
  hospitalInvoiceId?: string;
  amountMinor: number;
  incidentDate: string;
  descriptionHash: string;
  evidenceIds: string[];
  hospitalVerificationId: string;
  auditorDecisionId: string;
  currentReviewId: string;
  currentAppealId: string;
  currentOracleRequestId: string;
  privacyPresentationId?: string;
  oracleOutcome: string;
  oracleResultHash: string;
  version: number;
  reviewRound: number;
  appealCount: number;
  status: ClaimStatus;
  createdAt: LedgerTimestamp;
  updatedAt: LedgerTimestamp;
};

export type PrivacyCredential = {
  assetType: "privacyCredential";
  schemaVersion: number;
  id: string;
  credentialType: "HOSPITAL_INVOICE" | "INSURANCE_POLICY";
  sourceId: string;
  subjectHash: string;
  issuerMsp: "HospitalMSP" | "InsurerMSP";
  issuerIdentity: string;
  credentialVersion: number;
  rootHash: string;
  fieldCount: number;
  hashAlgorithm: "SHA-256";
  leafEncoding: "block-insure-credential-leaf-v1";
  status: "ACTIVE" | "REVOKED";
  issuedAt: LedgerTimestamp;
  expiresAt: LedgerTimestamp;
  revokedAt: LedgerTimestamp;
};

export type SelectiveDisclosurePresentation = {
  assetType: "selectiveDisclosurePresentation";
  schemaVersion: number;
  id: string;
  protocolVersion: "block-insure-selective-disclosure-v1";
  claimId: string;
  claimVersion: number;
  invoiceCredentialId: string;
  policyCredentialId: string;
  invoiceRootHash: string;
  policyRootHash: string;
  challengeHash: string;
  presentationHash: string;
  disclosedFields: string[];
  status: "VERIFIED";
  registeredBy: string;
  createdAt: LedgerTimestamp;
  expiresAt: LedgerTimestamp;
};

export type OracleRegistrySnapshot = {
  hospitalId?: string;
  status?: "PROPOSED" | "ACTIVE";
  attestedAt?: string;
  assetType: "oracleRegistrySnapshot";
  schemaVersion: number;
  id: string;
  version: number;
  rootHash: string;
  rulesVersion: string;
  rulesHash: string;
  recordCount: number;
  publishedBy: string;
  createdAt: LedgerTimestamp;
};

export type MedicalTimingProfile = "REAL" | "DEMO";

export type OracleRequest = {
  predicateVersion?: 1;
  evidenceDeadline?: LedgerTimestamp;
  timingProfile?: MedicalTimingProfile;
  patientTokenKeyVersion?: number;
  protocolVersion?: "v2";
  manifest?: { schema: string; requestedAt: string; pins: Array<{ issuerId: string; keyVersion: number; feedVersion: number; root: string; effectiveAt: string; anchoredAt: string }> };
  manifestHash?: string;
  rosterVersion?: string;
  policyVersion?: string;
  factVectorHash?: string;
  factVectorJSON?: string;
  decision?: "AUTO_APPROVE" | "PANEL_REVIEW" | "INTEGRITY_FAIL" | "REQUEST_EVIDENCE";
  assetType: "oracleRequest";
  schemaVersion: number;
  id: string;
  claimId: string;
  claimVersion: number;
  hospitalVerificationId: string;
  appealId: string;
  appealCommitmentHash: string;
  privacyPresentationId?: string;
  privacyPresentationHash?: string;
  privacyProtocolVersion?: string;
  queryHash: string;
  registrySnapshotId: string;
  registryVersion: number;
  registryRootHash: string;
  rulesVersion: string;
  rulesHash: string;
  modelVersion: string;
  modelHash: string;
  assignedOracleIds: string[];
  requiredConfirmations: number;
  expectedResponses: number;
  commitmentCount: number;
  revealCount: number;
  status: "PENDING" | "WAITING_PAYMENT" | "CONSENSUS" | "FAILED";
  verifiedResult: boolean;
  resultHash: string;
  finalizationCode: "" | "EXACT_CONSENSUS" | "NEGATIVE_RESULT" | "CONFLICT" | "TIMEOUT" | "ESCALATED_TIMEOUT" | "MODEL_HELD" | "V3_PREDICATE_MISMATCH";
  commitDeadline: LedgerTimestamp;
  revealDeadline: LedgerTimestamp;
  requestedAt: LedgerTimestamp;
  finalizedAt: LedgerTimestamp;
};

export type OracleCommitment = {
  assetType: "oracleCommitment";
  schemaVersion: number;
  id: string;
  requestId: string;
  claimId: string;
  claimVersion: number;
  oracleId: string;
  oracleIdentity: string;
  commitmentHash: string;
  createdAt: LedgerTimestamp;
};

export type OracleResult = {
  protocolVersion?: "v2";
  factVectorJSON?: string;
  decision?: OracleRequest["decision"];
  workerDiagnosticsHash?: string;
  assetType: "oracleResult";
  schemaVersion: number;
  id: string;
  requestId: string;
  claimId: string;
  claimVersion: number;
  registryVersion: number;
  modelVersion: string;
  oracleId: string;
  oracleIdentity: string;
  verified: boolean;
  verificationCode: string;
  recordHash: string;
  privacyPresentationId?: string;
  privacyPresentationHash?: string;
  resultHash: string;
  createdAt: LedgerTimestamp;
};

export type OracleRequestHistoryRecord = {
  txId: string;
  timestamp: LedgerTimestamp;
  isDelete: boolean;
  value?: OracleRequest;
};

export type EvidenceAccessRecord = {
  assetType: "evidenceAccess";
  schemaVersion: number;
  id: string;
  evidenceId: string;
  claimId: string;
  grantId: string;
  accessorMsp: string;
  accessorRole: string;
  accessorIdentity: string;
  purpose: "DOWNLOAD" | "VERIFY" | "AUDIT";
  createdAt: LedgerTimestamp;
};

export type EvidenceAccessGrant = {
  medicalReviewId?: string;
  assetType: "evidenceGrant";
  schemaVersion: number;
  id: string;
  evidenceId: string;
  claimId: string;
  ownerId: string;
  granteeMsp: "InsurerMSP" | "HospitalMSP" | "AuditorMSP";
  granteeRole: "insurerAdmin" | "hospitalOfficer" | "auditor";
  granteeSubject: string;
  purpose: "DOWNLOAD" | "VERIFY" | "AUDIT";
  expiresAt: LedgerTimestamp;
  maxAccesses: number;
  accessCount: number;
  status: "ACTIVE" | "REVOKED";
  createdAt: LedgerTimestamp;
  revokedAt: LedgerTimestamp;
};

export type EvidenceReference = {
  assetType: "evidenceReference";
  schemaVersion: number;
  id: string;
  claimId: string;
  claimVersion: number;
  documentType: string;
  contentHash: string;
  storageReferenceHash: string;
  submittedBy: string;
  createdAt: LedgerTimestamp;
};

export type EvidenceMerkleBatch = {
  assetType: "evidenceMerkleBatch";
  schemaVersion: number;
  id: string;
  rootHash: string;
  hashAlgorithm: "SHA-256";
  leafEncoding: "block-insure-evidence-leaf-v1";
  evidenceIds: string[];
  leafCount: number;
  publishedBy: string;
  createdAt: LedgerTimestamp;
};

export type MerkleProofStep = { hash: string; position: "LEFT" | "RIGHT" };

export type EvidenceInclusionVerification = {
  batchId: string;
  evidenceId: string;
  leafHash: string;
  computedRoot: string;
  anchoredRoot: string;
  proofSteps: number;
  included: boolean;
  hashAlgorithm: string;
  leafEncoding: string;
};

export type HospitalVerification = {
  assetType: "hospitalVerification";
  schemaVersion: number;
  id: string;
  claimId: string;
  claimVersion: number;
  appealId: string;
  hospitalIdentity: string;
  outcome: "VERIFIED" | "INVALID" | "SOURCE_BOUND";
  clinicalReferenceHash: string;
  attestationHash: string;
  createdAt: LedgerTimestamp;
};

export type AuditorDecision = {
  ballotVersion?: "panel-vote-v1";
  ballotSalt?: string;
  reasonCode?: string;
  assetType: "auditorDecision";
  schemaVersion: number;
  id: string;
  claimId: string;
  reviewId: string;
  reviewRound: number;
  auditorId: string;
  auditorIdentity: string;
  outcome: "APPROVE" | "REJECT";
  reasonHash: string;
  createdAt: LedgerTimestamp;
};

export type ClaimReview = {
  timingProfile?: MedicalTimingProfile;
  appealEligibleUntil?: LedgerTimestamp;
  ballotVersion?: "panel-vote-v1";
  commitDeadline?: LedgerTimestamp;
  commitmentsCast?: number;
  rosterVersion?: string;
  standbyAuditorIds?: string[];
  acknowledgedAuditorIds?: string[];
  replacements?: Array<{ absentAuditorId: string; newAuditorId: string; replacedAt: LedgerTimestamp }>;
  disclosureIssuedAt?: LedgerTimestamp;
  standbyForReviewId?: string;
  medicalVersion?: number;
  prepareBy?: string;
  assetType: "claimReview";
  schemaVersion: number;
  id: string;
  claimId: string;
  appealId: string;
  round: number;
  kind: "INITIAL" | "APPEAL";
  assignedAuditorIds: string[];
  approvalThreshold: number;
  rejectionThreshold: number;
  approvals: number;
  rejections: number;
  votesCast: number;
  status: "PREPARING" | "OPEN" | "APPROVED" | "REJECTED" | "TIMED_OUT" | "ACCESS_FAILED" | "PROCEDURAL_FAILURE" | "SUPERSEDED";
  deadline: LedgerTimestamp;
  openedAt: LedgerTimestamp;
  closedAt: LedgerTimestamp;
};

export type ClaimAppeal = {
  medicalPriorReviewId?: string;
  disputedDecisionId?: string;
  assetType: "claimAppeal";
  schemaVersion: number;
  id: string;
  claimId: string;
  claimantId: string;
  claimVersion: number;
  round: number;
  commitmentVersion: "block-insure-fabric-appeal-v1";
  commitmentHash: string;
  reasonCategory: "DOCUMENT_ERROR" | "CLINICAL_CORRECTION" | "AMOUNT_CORRECTION" | "OTHER";
  reasonHash: string;
  descriptionHash: string;
  evidenceHash: string;
  originalClaimHash: string;
  proposedHospitalId: string;
  proposedAmountMinor: number;
  proposedIncidentDate: string;
  proposedDescriptionHash: string;
  proposedClinicalReferenceHash: string;
  hospitalVerificationId: string;
  reviewId: string;
  status: "SUBMITTED" | "HOSPITAL_VERIFIED" | "UNDER_REVIEW" | "UPHELD" | "OVERTURNED";
  createdAt: LedgerTimestamp;
  resolvedAt: LedgerTimestamp;
};

export type FraudAssessment = {
  assetType: "fraudAssessment";
  schemaVersion: number;
  id: string;
  claimId: string;
  engineId: string;
  engineVersion: string;
  modelHash: string;
  inputHash: string;
  scoreBps: number;
  riskLevel: "LOW" | "MEDIUM" | "HIGH";
  signals: string[];
  advisory: true;
  recordedBy: string;
  createdAt: LedgerTimestamp;
};

export type Settlement = {
  approvalCertificateHash?: string;
  assetType: "settlement";
  schemaVersion: number;
  id: string;
  claimId: string;
  sourceAccountId: string;
  destinationAccountId: string;
  transferId: string;
  amountMinor: number;
  currency: "BDT";
  status: "AUTHORIZED" | "PAYMENT_FAILED" | "CONFIRMED";
  failureCode: string;
  bankReferenceHash: string;
  authorizedAt: LedgerTimestamp;
  confirmedAt: LedgerTimestamp;
  updatedAt: LedgerTimestamp;
};

export type MedicalApprovalCertificate = {
  timingProfile?: MedicalTimingProfile;
  certificateVersion?: 3;
  reviewTranscriptHash?: string;
  samplingRecordHash?: string;
  decidedAt?: LedgerTimestamp;
  issuedAt?: LedgerTimestamp;
  manifestHash?: string;
  factVectorHash?: string;
  decision?: string;
  policyVersion?: string;
  supersededBy?: string;
  claimId: string;
  claimVersion: number;
  amountMinor: number;
  currency: "BDT";
  path: "ORACLE_AUTO" | "PANEL";
  registrySnapshotId: string;
  modelHash: string;
  hash: string;
  approvedAt: LedgerTimestamp;
};

export type PanelVoteCommitment = {
  reviewId: string;
  round: number;
  claimVersion: number;
  auditorId: string;
  commitment: string;
  committedAt: LedgerTimestamp;
};

export type ClaimHistoryRecord = {
  txId: string;
  timestamp: LedgerTimestamp;
  isDelete: boolean;
  value?: Claim;
};
