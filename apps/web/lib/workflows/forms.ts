import type { FabricRole } from "@/lib/fabric/config";
import { normalizeMemberReference } from "@/lib/customers/member-reference";
import {
  workflowCommandSchema,
  type WorkflowCommand,
  type WorkflowOperation,
} from "./commands";

export type WorkflowFormField = {
  name: string;
  label: string;
  kind?: "text" | "date" | "money" | "textarea" | "select";
  placeholder?: string;
  help?: string;
  options?: readonly string[];
};

export type WorkflowFormDefinition = {
  label: string;
  description: string;
  fields: readonly WorkflowFormField[];
};

export type WorkflowFormValues = Record<string, string>;
export type HashText = (value: string) => Promise<string>;

export const operationsByRole = {
  insurerAdmin: ["startClaimProcessing", "createPartnerAgreement", "setPartnerAgreementStatus", "createPolicyPackage", "configurePolicyPackagePartners", "publishPolicyPackage", "retirePolicyPackage", "createBenefitPlan", "publishBenefitPlan", "retireBenefitPlan", "issuePolicy", "issuePolicyPrivacyCredential", "revokePolicyPrivacyCredential", "advancePolicyLifecycle", "reinstatePolicy", "cancelPolicyAsInsurer", "queuePremiumCollection", "schedulePremiumCollections", "retryPremiumCollection", "decideBenefitRequest", "markBenefitPaymentReady", "publishEvidenceMerkleBatch", "assessClaimFraud", "publishOracleRegistrySnapshot", "requestOracleVerification", "finalizeOracleTimeout", "routeOracleFailureToReview", "openClaimReview", "finalizeExpiredReview", "authorizeSettlement"],
  policyholder: ["acquirePolicy", "requestBankAccountLink", "cancelBankAccountLink", "requestBankMandate", "cancelBankMandate", "setBeneficiaries", "submitBenefitRequest", "renewPolicy", "cancelPolicy", "submitClaim", "registerClaimPrivacyPresentation", "submitClaimAppeal", "grantEvidenceAccess", "revokeEvidenceAccess"],
  hospitalOfficer: ["createHospitalInvoice", "updateHospitalInvoice", "recordHospitalModelFacts"],
  auditor: ["recordAuditorDecision"],
  bankOfficer: ["openBankAccount", "reviewBankAccountLink", "adjustBankAccountBalance", "reviewBankMandate", "recordPremiumAdjustment", "processPremiumCollection", "expireBankMandate", "confirmBenefitPayment", "confirmSettlement", "confirmPatientPayment"],
} as const satisfies Record<FabricRole, readonly WorkflowOperation[]>;

export const workflowFormDefinitions: Record<WorkflowOperation, WorkflowFormDefinition> = {
  saveMedicalEpisode: { label: "Save patient intake", description: "Use the hospital's episode reference and the member ID from the patient's insurance card. For a correction, enter the revision shown after the previous save.", fields: [
    { name: "episodeReference", label: "Hospital episode reference", help: "For diagnostic Oracle processing, enter the invoice number shown on the receipt." }, { name: "expectedRevision", label: "Current revision (0 for a new episode)" },
    { name: "patientReference", label: "Insurance member ID (from the patient's card)", help: "The member ID is hashed in this browser before submission." },
    { name: "service", label: "Service performed", kind: "select", options: ["SURGERY", "CONSULTATION", "DIAGNOSTIC", "INPATIENT", "OTHER"] },
    { name: "admissionDate", label: "Admission date", kind: "date" }, { name: "dischargeDate", label: "Discharge date", kind: "date" },
    { name: "serviceDate", label: "Documented service date", kind: "date", help: "Claims are filed against this date. Leave it empty only if it is genuinely unknown." }, { name: "billBdt", label: "Billed BDT", kind: "money" },
    { name: "invoiceDate", label: "Billing date", kind: "date", help: "Oracle verification requires the billing date. Without it the hospital history is incomplete and automatic verification is declined." }, { name: "diagnosisCode", label: "Diagnosis code (if recorded)" },
  ] },
  configureMedicalRules: { label: "Configure reimbursement terms", description: "Set coverage rules for a draft package before publishing. Calendar days follow Bangladesh Standard Time; calculations round down to whole poisha.", fields: [
    { name: "packageId", label: "Draft package ID" },
    { name: "service", label: "Covered service", kind: "select", options: ["SURGERY", "CONSULTATION", "DIAGNOSTIC", "INPATIENT", "OTHER"] },
    { name: "sublimit", label: "Service sublimit (BDT)", kind: "money" }, { name: "deductibleBps", label: "Deductible (basis points)", placeholder: "1000", help: "10000 = 100% (for example, 1000 = 10%)." },
    { name: "deductibleCap", label: "Deductible cap (BDT)", kind: "money" }, { name: "shareBps", label: "Insurer share (basis points)", placeholder: "8000", help: "10000 = 100% (for example, 8000 = 80%)." },
    { name: "waitingDays", label: "Waiting days" }, { name: "filingDays", label: "Filing days after service" },
    { name: "evidenceRequired", label: "Always require uploaded evidence", kind: "select", options: ["No", "Yes"] },
  ] },
  acquireMedicalPolicy: { label: "Accept terms and acquire medical policy", description: "Review the published terms before accepting them. Coverage activates upon first premium payment.", fields: [
    { name: "id", label: "Policy ID" }, { name: "packageId", label: "Published package ID" },
    { name: "startDate", label: "Coverage start", kind: "date" }, { name: "endDate", label: "Coverage end", kind: "date" },
    { name: "acceptedTermsHash", label: "Accepted terms digest" },
  ] },
  verifyMedicalAssociation: { label: "Verify patient association", description: "Confirm or revoke the patient identity match for this episode revision.", fields: [
    { name: "episodeId", label: "Episode ID" }, { name: "revision", label: "Episode revision" }, { name: "beneficiaryId", label: "Covered patient ID" },
    { name: "decisionBasis", label: "Decision basis reference" }, { name: "associationDecision", label: "Association", kind: "select", options: ["VERIFY", "REVOKE"] },
  ] },
  registerMedicalOracleBenchmark: { label: "Register Oracle benchmark facts", description: "Record insurer benchmark tariffs and verified license standing for a contracted hospital.", fields: [
    { name: "hospitalId", label: "Hospital ID" }, { name: "service", label: "Service", kind: "select", options: ["SURGERY", "CONSULTATION", "DIAGNOSTIC", "INPATIENT", "OTHER"] },
    { name: "minimum", label: "Expected minimum BDT", kind: "money" }, { name: "maximum", label: "Expected maximum BDT", kind: "money" },
    { name: "licenseStatus", label: "Recorded license status", kind: "select", options: ["ACTIVE", "SUSPENDED", "BLACKLISTED"] },
    { name: "sourceReference", label: "Benchmark source reference" },
  ] },
  prepareMedicalClaim: { label: "Prepare medical claim", description: "Save a receipt for the selected episode version.", fields: [] },
  submitMedicalClaim: { label: "Submit medical claim", description: "Accept the current reimbursement statement.", fields: [] },
  acceptMedicalCorrection: { label: "Accept medical correction", description: "Review the corrected statement.", fields: [] },
  recordHospitalModelFacts: { label: "Record clinical source facts", description: "Record verified billing categories and charge bounds for automated claim risk assessment.", fields: [
    { name: "invoiceId", label: "Finalized invoice ID" }, { name: "treatmentType", label: "Treatment category" },
    { name: "diagnosisCode", label: "Diagnosis code (empty if unknown)" }, { name: "invoiceDate", label: "Invoice date", kind: "date" },
    { name: "expectedMinBdt", label: "Expected minimum BDT", kind: "money" }, { name: "expectedMaxBdt", label: "Expected maximum BDT", kind: "money" },
    { name: "licenseStatus", label: "Recorded provider license status", kind: "select", options: ["ACTIVE", "SUSPENDED", "BLACKLISTED"] },
  ] },
  startClaimProcessing: { label: "Start claim processing", description: "Dispatch this claim to verification nodes to match its hospital invoice. Two matching outcomes determine consensus.", fields: [{ name: "claimId", label: "Claim ID" }] },
  createPartnerAgreement: {
    label: "Register partner agreement",
    description: "Record an active insurer agreement with a partner hospital or bank.",
    fields: [
      { name: "id", label: "Agreement ID", placeholder: "e.g. agreement-hospital-1" },
      { name: "partnerType", label: "Partner type", kind: "select", options: ["HOSPITAL", "BANK"] },
      { name: "partnerId", label: "Partner identifier", placeholder: "e.g. hospital-partner-01" },
      { name: "name", label: "Organization name", placeholder: "Dhaka Central Medical Hospital" },
      { name: "location", label: "Location", placeholder: "Dhaka" },
      { name: "tier", label: "Network tier", placeholder: "Preferred" },
      { name: "accessScope", label: "Permitted access scope", kind: "textarea", placeholder: "Read-only invoice verification fields" },
      { name: "effectiveDate", label: "Effective date", kind: "date" },
      { name: "expiryDate", label: "Expiry date", kind: "date" },
    ],
  },
  setPartnerAgreementStatus: {
    label: "Change partner agreement status",
    description: "Activate, suspend, or end an insurer relationship without rewriting its history.",
    fields: [{ name: "id", label: "Agreement ID" }, { name: "status", label: "Status", kind: "select", options: ["ACTIVE", "SUSPENDED", "ENDED"] }],
  },
  createPolicyPackage: {
    label: "Create policy package",
    description: "Define a draft insurance product. Enter financial values in BDT (up to two decimal places).",
    fields: [
      { name: "id", label: "Package ID", placeholder: "package-essential" },
      { name: "name", label: "Package name", placeholder: "Essential Health" },
      { name: "description", label: "Public description", kind: "textarea", placeholder: "Coverage summary visible to policyholders and network partners" },
      { name: "premiumBdt", label: "Premium (BDT)", kind: "money", placeholder: "1250.00", help: "Charged for each 30-day installment." },
      { name: "coverageLimitBdt", label: "Coverage limit (BDT)", kind: "money", placeholder: "300000.00" },
      { name: "termsText", label: "Terms reference", kind: "textarea", placeholder: "Document identifier, version, or terms summary", help: "Hashed in this browser; only the SHA-256 digest is sent." },
    ],
  },
  configurePolicyPackagePartners: {
    label: "Configure policy partner network",
    description: "Attach active contracted hospitals and banks to the policy package terms.",
    fields: [
      { name: "id", label: "Package ID" },
      { name: "hospitalIdsJson", label: "Hospital IDs", kind: "textarea", placeholder: '["hospital-partner-01","hospital-2"]' },
      { name: "bankIdsJson", label: "Bank IDs", kind: "textarea", placeholder: '["partner-bank-01"]' },
    ],
  },
  publishPolicyPackage: {
    label: "Publish policy package",
    description: "Make an existing draft package available for policy issuance.",
    fields: [{ name: "id", label: "Package ID", placeholder: "package-essential" }],
  },
  retirePolicyPackage: {
    label: "Retire policy package",
    description: "Stop future issuance from a published package without altering policies already issued from it.",
    fields: [{ name: "id", label: "Package ID", placeholder: "package-essential" }],
  },
  createBenefitPlan: {
    label: "Create benefit plan",
    description: "Attach versioned death, surrender, and maturity amounts to a policy package.",
    fields: [
      { name: "id", label: "Benefit plan ID", placeholder: "benefit-plan-essential" },
      { name: "packageId", label: "Package ID", placeholder: "package-essential" },
      { name: "deathBenefitBdt", label: "Death benefit (BDT)", kind: "money" },
      { name: "surrenderBenefitBdt", label: "Surrender benefit (BDT)", kind: "money" },
      { name: "maturityBenefitBdt", label: "Maturity benefit (BDT)", kind: "money" },
      { name: "rulesText", label: "Benefit rules reference", kind: "textarea", help: "Hashed locally; only a verification digest is recorded on the ledger." },
    ],
  },
  publishBenefitPlan: {
    label: "Publish benefit plan",
    description: "Freeze a draft benefit configuration for new requests.",
    fields: [{ name: "id", label: "Benefit plan ID", placeholder: "benefit-plan-essential" }],
  },
  retireBenefitPlan: {
    label: "Retire benefit plan",
    description: "Retire the current package rules before publishing a new version; existing policies keep their snapshot.",
    fields: [{ name: "id", label: "Benefit plan ID", placeholder: "benefit-plan-essential" }],
  },
  issuePolicy: {
    label: "Issue policy",
    description: "Issue a published package to a known policyholder identity.",
    fields: [
      { name: "id", label: "Policy ID", placeholder: "policy-1001" },
      { name: "packageId", label: "Package ID", placeholder: "package-essential" },
      { name: "policyholderId", label: "Policyholder member ID", placeholder: "policyholder1" },
      { name: "startDate", label: "Coverage starts", kind: "date" },
      { name: "endDate", label: "Coverage ends", kind: "date" },
    ],
  },
  acquirePolicy: {
    label: "Acquire policy",
    description: "Accept the published package snapshot and create coverage pending its first premium.",
    fields: [
      { name: "id", label: "Policy ID", placeholder: "policy-1001" },
      { name: "packageId", label: "Published package ID", placeholder: "package-essential" },
      { name: "startDate", label: "Coverage starts", kind: "date" },
      { name: "endDate", label: "Coverage ends", kind: "date" },
    ],
  },
  advancePolicyLifecycle: {
    label: "Advance policy lifecycle",
    description: "Apply a due-date transition to grace, lapse, or expiry using an explicit business date.",
    fields: [{ name: "id", label: "Policy ID" }, { name: "asOfDate", label: "Business date", kind: "date" }],
  },
  reinstatePolicy: {
    label: "Reinstate a lapsed medical policy",
    description: "Offer reinstatement from today. The customer pays a new installment starting today; the lapse gap is never covered and waiting periods restart.",
    fields: [{ name: "id", label: "Policy ID" }, { name: "reasonText", label: "Reinstatement decision reference", kind: "textarea" }],
  },
  cancelPolicy: {
    label: "Cancel my policy",
    description: "Cancel owned coverage and retain only a hash of the private reason.",
    fields: [{ name: "id", label: "Policy ID" }, { name: "reasonText", label: "Cancellation reason reference", kind: "textarea" }],
  },
  cancelPolicyAsInsurer: {
    label: "Cancel policy as insurer",
    description: "Apply a governed insurer cancellation and hash the supporting reason.",
    fields: [{ name: "id", label: "Policy ID" }, { name: "reasonText", label: "Cancellation reason reference", kind: "textarea" }],
  },
  renewPolicy: {
    label: "Renew policy",
    description: "Create a renewal from the latest published package terms; payment is still required.",
    fields: [{ name: "newId", label: "New policy ID" }, { name: "existingId", label: "Existing policy ID" }, { name: "newEndDate", label: "New coverage end", kind: "date" }],
  },
  openBankAccount: {
    label: "Open partner bank account",
    description: "Create a balance-bearing customer or insurer account at an actively contracted partner bank.",
    fields: [{ name: "id", label: "Account reference ID" }, { name: "bankId", label: "Contracted bank ID" }, { name: "ownerId", label: "Account owner ID" }, { name: "accountType", label: "Account type", kind: "select", options: ["CUSTOMER", "INSURER"] }, { name: "accountLabel", label: "Account label", placeholder: "Primary savings" }, { name: "maskedAccount", label: "Masked account number", placeholder: "**** **** 4821", help: "Show only the last four digits; hide the rest with *." }, { name: "openingBalanceBdt", label: "Opening balance (BDT)", kind: "money" }, { name: "accountTokenText", label: "Bank-vault token", help: "Hashed locally before submission." }],
  },
  adjustBankAccountBalance: {
    label: "Adjust account balance",
    description: "Record an audited credit or debit adjustment on a partner bank account.",
    fields: [{ name: "transferId", label: "Transfer ID" }, { name: "accountId", label: "Account reference ID" }, { name: "direction", label: "Direction", kind: "select", options: ["CREDIT", "DEBIT"] }, { name: "amountBdt", label: "Amount (BDT)", kind: "money" }, { name: "externalReferenceText", label: "External adjustment reference" }],
  },
  requestBankAccountLink: {
    label: "Request a bank account link",
    description: "Ask a contracted bank to link one of your accounts. Enter only the masked number; the bank verifies the account and supplies its private details.",
    fields: [{ name: "id", label: "Link request ID" }, { name: "bankId", label: "Contracted bank ID" }, { name: "accountLabel", label: "Account nickname" }, { name: "maskedAccount", label: "Masked account number", placeholder: "**** 1234" }],
  },
  reviewBankAccountLink: {
    label: "Review a bank account link",
    description: "Approve after verifying the customer's account in the bank's records, or reject. Approval opens the verified account with a private token and balance.",
    fields: [{ name: "id", label: "Link request ID" }, { name: "outcome", label: "Outcome", kind: "select", options: ["APPROVE", "REJECT"] }, { name: "accountReferenceId", label: "New account reference ID (approval only)" }, { name: "accountTokenText", label: "Bank-vault token (approval only)" }, { name: "openingBalanceBdt", label: "Verified balance (BDT, approval only)", kind: "money" }, { name: "decisionText", label: "Decision reference" }],
  },
  cancelBankAccountLink: {
    label: "Cancel a bank account link request",
    description: "Withdraw a link request the bank has not reviewed yet.",
    fields: [{ name: "id", label: "Link request ID" }],
  },
  schedulePremiumCollections: {
    label: "Schedule due EFT collections",
    description: "Create a collection for every active mandate due on or before today's ledger date. Running it again creates nothing new.",
    fields: [{ name: "asOfDate", label: "Business date (today or earlier)", kind: "date" }],
  },
  retryPremiumCollection: {
    label: "Retry a returned EFT collection",
    description: "Present a returned installment to the bank again after the customer funds the account (maximum three attempts).",
    fields: [{ name: "collectionId", label: "Collection ID" }],
  },
  requestBankMandate: {
    label: "Request debit mandate",
    description: "Request partner bank approval for recurring EFT premium collection from a verified account.",
    fields: [{ name: "id", label: "Mandate ID" }, { name: "policyId", label: "Policy ID" }, { name: "accountReferenceId", label: "Account reference ID" }, { name: "expiryDate", label: "Mandate expiry", kind: "date" }],
  },
  reviewBankMandate: {
    label: "Review debit mandate",
    description: "Approve or reject a pending mandate using a hashed bank decision reference.",
    fields: [{ name: "id", label: "Mandate ID" }, { name: "outcome", label: "Outcome", kind: "select", options: ["APPROVE", "REJECT"] }, { name: "decisionText", label: "Decision reference" }],
  },
  cancelBankMandate: {
    label: "Cancel debit mandate",
    description: "Stop future collections from an owned pending or active mandate.",
    fields: [{ name: "id", label: "Mandate ID" }],
  },
  expireBankMandate: {
    label: "Expire debit mandate",
    description: "Close an active mandate after its recorded expiry date.",
    fields: [{ name: "id", label: "Mandate ID" }, { name: "asOfDate", label: "Business date", kind: "date" }],
  },
  recordPremiumAdjustment: {
    label: "Record premium reversal",
    description: "Append a compensating external reversal without deleting or rewriting the original receipt.",
    fields: [{ name: "id", label: "Adjustment ID" }, { name: "paymentId", label: "Original payment ID" }, { name: "amountBdt", label: "Reversed amount (BDT)", kind: "money" }, { name: "externalReferenceText", label: "External reversal reference" }, { name: "reasonText", label: "Reversal reason reference" }],
  },
  queuePremiumCollection: {
    label: "Queue scheduled collection",
    description: "Schedule a premium collection for an active debit mandate.",
    fields: [{ name: "id", label: "Collection ID" }, { name: "mandateId", label: "Mandate ID" }, { name: "dueDate", label: "Due date", kind: "date" }],
  },
  processPremiumCollection: {
    label: "Process scheduled EFT",
    description: "Attempt the due debit. Processes settlement or records a return for insufficient funds based on the live balance.",
    fields: [{ name: "collectionId", label: "Collection ID" }, { name: "paymentId", label: "Payment ID" }, { name: "transferId", label: "Transfer ID" }, { name: "destinationAccountId", label: "Insurer destination account" }, { name: "periodEndDate", label: "Period ends", kind: "date" }, { name: "externalReferenceText", label: "Bank processing reference" }],
  },
  setBeneficiaries: {
    label: "Set beneficiaries",
    description: "Replace the owned policy's designation. Shares are basis points and must total 10000 (10000 = 100%, for example 5000 = 50%).",
    fields: [{ name: "policyId", label: "Policy ID" }, { name: "allocationsJson", label: "Allocations JSON", kind: "textarea", placeholder: '[{"beneficiaryId":"person-1","shareBps":10000}]' }],
  },
  submitBenefitRequest: {
    label: "Request policy benefit",
    description: "Request a configured death, surrender, or maturity benefit and snapshot beneficiary allocations.",
    fields: [{ name: "id", label: "Benefit request ID" }, { name: "policyId", label: "Policy ID" }, { name: "benefitType", label: "Benefit", kind: "select", options: ["DEATH", "SURRENDER", "MATURITY"] }, { name: "eventDate", label: "Covered event date", kind: "date" }, { name: "evidenceText", label: "Evidence reference", kind: "textarea" }],
  },
  decideBenefitRequest: {
    label: "Decide benefit request",
    description: "Approve into funding-required state or reject with a hashed decision reference.",
    fields: [{ name: "id", label: "Benefit request ID" }, { name: "outcome", label: "Outcome", kind: "select", options: ["APPROVE", "REJECT"] }, { name: "decisionText", label: "Decision reference" }],
  },
  markBenefitPaymentReady: {
    label: "Mark benefit funded",
    description: "Record the external funding authorization that makes an approved benefit payable.",
    fields: [{ name: "id", label: "Benefit request ID" }, { name: "fundingReferenceText", label: "Funding reference" }],
  },
  confirmBenefitPayment: {
    label: "Confirm benefit payout",
    description: "Record partner bank payment confirmation to debit the insurer settlement account and settle the benefit obligation.",
    fields: [{ name: "id", label: "Benefit request ID" }, { name: "bankReferenceText", label: "Bank transfer reference" }],
  },
  createHospitalInvoice: {
    label: "Create patient invoice",
    description: "Add an invoice to this Hospital's independent billing register. Sensitive references are hashed in the browser.",
    fields: [
      { name: "id", label: "Invoice ID", placeholder: "invoice-1001" },
      { name: "patientReferenceText", label: "Insurance member ID (from the patient's card)", help: "The member ID is hashed in this browser before submission." },
      { name: "invoiceReferenceText", label: "Invoice reference", help: "Give this reference to the patient for a future claim." },
      { name: "treatmentText", label: "Treatment reference", kind: "textarea", help: "Hashed locally." },
      { name: "amountBdt", label: "Invoice total (BDT)", kind: "money" },
      { name: "admissionDate", label: "Admission date", kind: "date" },
      { name: "dischargeDate", label: "Discharge date", kind: "date" },
      { name: "status", label: "Invoice status", kind: "select", options: ["DRAFT", "FINALIZED"] },
    ],
  },
  updateHospitalInvoice: {
    label: "Update patient invoice",
    description: "Update a draft, finalize it, or void an immutable finalized invoice.",
    fields: [
      { name: "id", label: "Invoice ID" },
      { name: "patientReferenceText", label: "Insurance member ID (from the patient's card)", help: "The member ID is hashed in this browser before submission." },
      { name: "invoiceReferenceText", label: "Invoice reference" },
      { name: "treatmentText", label: "Treatment reference", kind: "textarea" },
      { name: "amountBdt", label: "Invoice total (BDT)", kind: "money" },
      { name: "admissionDate", label: "Admission date", kind: "date" },
      { name: "dischargeDate", label: "Discharge date", kind: "date" },
      { name: "status", label: "Invoice status", kind: "select", options: ["DRAFT", "FINALIZED", "VOID"] },
    ],
  },
  submitClaim: {
    label: "Submit claim",
    description: "Open a claim against one of your active policies.",
    fields: [
      { name: "id", label: "Claim ID", placeholder: "claim-1001" },
      { name: "policyId", label: "Policy ID", placeholder: "policy-1001" },
      { name: "hospitalId", label: "Contracted hospital", kind: "select", options: ["hospital-demo", "hospital-2", "hospital-3", "hospital-4", "hospital-5"], help: "The Hospital must be included in the purchased policy's provider network." },
      { name: "hospitalInvoiceId", label: "Hospital invoice ID", placeholder: "invoice-1001", help: "Use the invoice supplied by your contracted Hospital. Its patient reference must match your account." },
      { name: "amountBdt", label: "Claim amount (BDT)", kind: "money", placeholder: "85000.00" },
      { name: "incidentDate", label: "Incident date", kind: "date" },
      { name: "descriptionText", label: "Claim description", kind: "textarea", placeholder: "Describe why you are claiming", help: "Write in your own words. You do not need to repeat the Hospital’s treatment wording. Hashed in this browser." },
    ],
  },
  crossCheckClaimInvoice: {
    label: "Cross-check Hospital invoice",
    description: "Compare a submitted claim with the immutable invoice maintained by its contracted Hospital. The insurer cannot edit the source record.",
    fields: [{ name: "claimId", label: "Claim ID" }, { name: "verificationId", label: "Verification ID", placeholder: "invoice-check-1001" }],
  },
  issueInvoicePrivacyCredential: {
    label: "Issue private invoice credential",
    description: "Anchor a salted Merkle root for a finalized invoice and retain the credential fields in the authorized private collection.",
    fields: [{ name: "id", label: "Credential ID" }, { name: "invoiceId", label: "Finalized invoice ID" }, { name: "expiresAt", label: "Credential expiry (UTC, YYYY-MM-DDTHH:MM:SSZ)" }],
  },
  issuePolicyPrivacyCredential: {
    label: "Issue private policy credential",
    description: "Anchor a salted Merkle root for an active policy without publishing the complete credential.",
    fields: [{ name: "id", label: "Credential ID" }, { name: "policyId", label: "Active policy ID" }, { name: "expiresAt", label: "Credential expiry (UTC, YYYY-MM-DDTHH:MM:SSZ)" }],
  },
  revokeInvoicePrivacyCredential: {
    label: "Revoke invoice credential",
    description: "The issuing Hospital disables this credential for future Oracle decisions, including existing presentations.",
    fields: [{ name: "id", label: "Invoice credential ID" }],
  },
  revokePolicyPrivacyCredential: {
    label: "Revoke policy credential",
    description: "The issuing insurer disables this credential for future Oracle decisions, including existing presentations.",
    fields: [{ name: "id", label: "Policy credential ID" }],
  },
  registerClaimPrivacyPresentation: {
    label: "Create selective claim presentation",
    description: "Disclose only the invoice and policy facts required by the Oracles, with claim-bound Merkle proofs and an anti-replay challenge.",
    fields: [
      { name: "id", label: "Presentation ID" }, { name: "claimId", label: "Hospital-verified claim ID" },
      { name: "invoiceCredentialId", label: "Invoice credential ID" }, { name: "policyCredentialId", label: "Policy credential ID" },
      { name: "challenge", label: "Unique challenge" }, { name: "expiresAt", label: "Presentation expiry (UTC, YYYY-MM-DDTHH:MM:SSZ)" },
    ],
  },
  publishEvidenceMerkleBatch: {
    label: "Anchor evidence Merkle batch",
    description: "Canonicalize selected encrypted-evidence references, verify the computed SHA-256 root on the ledger, and publish one immutable batch commitment.",
    fields: [
      { name: "id", label: "Merkle batch ID", placeholder: "evidence-batch-1001" },
      { name: "evidenceIdsJson", label: "Evidence IDs", kind: "textarea", placeholder: '["evidence-1001","evidence-1002"]', help: "IDs are sorted before hashing; each must already be registered on the ledger." },
    ],
  },
  assessClaimFraud: {
    label: "Generate fraud triage assessment",
    description: "Run the automated risk triage rules and record an advisory score without changing claim status.",
    fields: [{ name: "assessmentId", label: "Assessment ID", placeholder: "fraud-1001" }, { name: "claimId", label: "Claim ID", placeholder: "claim-1001" }],
  },
  openClaimReview: {
    label: "Open distributed review",
    description: "Snapshot assigned auditor IDs and quorum rules for an invoice-cross-checked claim.",
    fields: [
      { name: "claimId", label: "Claim ID", placeholder: "claim-1001" },
      { name: "reviewId", label: "Review ID", placeholder: "review-1001" },
      { name: "assignedAuditorIdsJson", label: "Assigned auditor IDs", kind: "textarea", help: "JSON array of assigned auditor IDs." },
      { name: "approvalThreshold", label: "Approval threshold" },
      { name: "rejectionThreshold", label: "Rejection threshold" },
      { name: "deadline", label: "Review deadline (UTC, YYYY-MM-DDTHH:MM:SSZ)", placeholder: "2026-09-09T12:00:00Z" },
    ],
  },
  publishOracleRegistrySnapshot: {
    label: "Publish Oracle registry snapshot",
    description: "Anchor the versioned registry root independently loaded by the assigned Oracle services.",
    fields: [
      { name: "id", label: "Snapshot ID", placeholder: "e.g. registry-snapshot-v1" },
      { name: "version", label: "Snapshot version", placeholder: "1" },
      { name: "rootHash", label: "Canonical registry root", help: "Must match the verification service's computed snapshot digest." },
      { name: "rulesVersion", label: "Rules version", placeholder: "rules-v1" },
      { name: "rulesHash", label: "Rules commitment" },
      { name: "recordCount", label: "Registry record count", placeholder: "3" },
    ],
  },
  requestOracleVerification: {
    label: "Request threshold Oracle verification",
    description: "Bind the claim, registry, risk model, assigned verification nodes, quorum, and commit/reveal deadlines.",
    fields: [
      { name: "requestId", label: "Oracle request ID", placeholder: "oracle-request-1001" },
      { name: "claimId", label: "Submitted claim ID", placeholder: "claim-1001" },
      { name: "snapshotId", label: "Registry snapshot ID", placeholder: "e.g. registry-snapshot-v1" },
      { name: "modelVersion", label: "Model version", placeholder: "model-v1" },
      { name: "modelHash", label: "Model commitment" },
      { name: "assignedOracleIdsJson", label: "Assigned Oracle nodes", kind: "textarea", placeholder: '["oracle1","oracle2","oracle3"]' },
      { name: "requiredConfirmations", label: "Required matching confirmations", placeholder: "2" },
      { name: "commitDeadline", label: "Commit deadline (UTC, YYYY-MM-DDTHH:MM:SSZ)" },
      { name: "revealDeadline", label: "Reveal deadline (UTC, YYYY-MM-DDTHH:MM:SSZ)" },
    ],
  },
  finalizeOracleTimeout: {
    label: "Finalize Oracle timeout",
    description: "After the reveal deadline, close an incomplete request and make governed auditor fallback available.",
    fields: [{ name: "requestId", label: "Oracle request ID" }],
  },
  routeOracleFailureToReview: {
    label: "Route Oracle failure to auditors",
    description: "Assign the claim to the four-auditor review panel after an unresolved or declined automated verification.",
    fields: [
      { name: "requestId", label: "Failed Oracle request ID" },
      { name: "reviewId", label: "Review ID" },
      { name: "assignedAuditorIdsJson", label: "Assigned auditor IDs", kind: "textarea" },
      { name: "approvalThreshold", label: "Approval threshold" },
      { name: "rejectionThreshold", label: "Rejection threshold" },
      { name: "deadline", label: "Review deadline (UTC, YYYY-MM-DDTHH:MM:SSZ)" },
    ],
  },
  submitClaimAppeal: {
    label: "Appeal rejected claim",
    description: "Commit corrected facts for the single appeal. The insurer starts a fresh Oracle cycle against the corrected Hospital invoice.",
    fields: [
      { name: "appealId", label: "Appeal ID", placeholder: "appeal-1001" },
      { name: "claimId", label: "Claim ID", placeholder: "claim-1001" },
      { name: "reasonCategory", label: "Appeal category", kind: "select", options: ["DOCUMENT_ERROR", "CLINICAL_CORRECTION", "AMOUNT_CORRECTION", "OTHER"] },
      { name: "reasonText", label: "Appeal reason", kind: "textarea", help: "Hashed locally before submission." },
      { name: "descriptionText", label: "Appeal description", kind: "textarea", help: "A separate hash binds the complete explanation." },
      { name: "evidenceText", label: "Optional appeal evidence reference", kind: "textarea", help: "If supplied, only its hash is committed." },
      { name: "proposedHospitalId", label: "Corrected hospital (blank keeps current)", kind: "select", options: ["", "hospital-demo", "hospital-2", "hospital-3", "hospital-4", "hospital-5"], help: "Changing this requires a finalized invoice from that contracted hospital." },
      { name: "proposedAmountMinor", label: "Corrected amount in BDT (0 keeps current)", kind: "money", placeholder: "0" },
      { name: "proposedIncidentDate", label: "Corrected incident date (blank keeps current)", kind: "date" },
      { name: "proposedDescriptionText", label: "Corrected treatment description (blank keeps current)", kind: "textarea" },
      { name: "proposedClinicalReferenceHash", label: "Correct registry lookup hash", placeholder: "64 hexadecimal characters", help: "A finalized hospital invoice must use this exact registry reference." },
    ],
  },
  grantEvidenceAccess: {
    label: "Share encrypted evidence",
    description: "Create a revocable, expiring, use-limited grant scoped to one partner organization, role, identity, and purpose.",
    fields: [
      { name: "id", label: "Grant ID", placeholder: "grant-1001" },
      { name: "evidenceId", label: "Evidence ID", placeholder: "evidence-1001" },
      { name: "granteeMsp", label: "Grantee organization", kind: "select", options: ["HospitalMSP", "AuditorMSP", "InsurerMSP"] },
      { name: "granteeRole", label: "Grantee role", kind: "select", options: ["hospitalOfficer", "auditor", "insurerAdmin"] },
      { name: "granteeSubject", label: "Recipient staff ID", placeholder: "auditor1", help: "Use * only when every identity in the selected organization role should qualify." },
      { name: "purpose", label: "Permitted purpose", kind: "select", options: ["VERIFY", "AUDIT", "DOWNLOAD"] },
      { name: "expiresAt", label: "Expiry (UTC, YYYY-MM-DDTHH:MM:SSZ)", placeholder: "2026-09-09T12:00:00Z" },
      { name: "maxAccesses", label: "Maximum retrievals", placeholder: "3" },
    ],
  },
  revokeEvidenceAccess: {
    label: "Revoke evidence grant",
    description: "Immediately prevent any unused access allowed by an owned grant while preserving its ledger history.",
    fields: [{ name: "grantId", label: "Grant ID", placeholder: "grant-1001" }],
  },
  finalizeExpiredReview: {
    label: "Finalize expired review",
    description: "Close an open review after its deadline; timeout rejects the claim and upholds an appeal.",
    fields: [{ name: "reviewId", label: "Review ID" }],
  },
  recordAuditorDecision: {
    label: "Record auditor decision",
    description: "Commit one independent approve or reject decision for a claim under review.",
    fields: [
      { name: "reviewId", label: "Review ID", placeholder: "review-1001" },
      { name: "decisionId", label: "Decision ID", placeholder: "decision-1001" },
      { name: "outcome", label: "Audit outcome", kind: "select", options: ["APPROVE", "REJECT"] },
      { name: "reasonText", label: "Decision reason reference", kind: "textarea", placeholder: "Audit file identifier or concise rationale", help: "Hashed locally before submission." },
    ],
  },
  authorizeSettlement: {
    label: "Authorize settlement",
    description: "Create the settlement instruction for an approved claim.",
    fields: [
      { name: "settlementId", label: "Settlement ID", placeholder: "settlement-1001" },
      { name: "claimId", label: "Claim ID", placeholder: "claim-1001" },
      { name: "sourceAccountId", label: "Insurer source account", placeholder: "bank-insurer-premium" },
      { name: "destinationAccountId", label: "Claimant destination account", placeholder: "e.g. cust-acct-001" },
    ],
  },
  confirmPatientPayment: {
    label: "Confirm patient payment",
    description: "Confirm a bank-verified payment for a claim awaiting independent payment proof.",
    fields: [{ name: "claimId", label: "Claim ID" }, { name: "claimVersion", label: "Claim version" }],
  },
  confirmSettlement: {
    label: "Confirm settlement",
    description: "Execute the authorized BDT payout between the insurer and beneficiary bank accounts.",
    fields: [
      { name: "settlementId", label: "Settlement ID", placeholder: "settlement-1001" },
      { name: "transferId", label: "Transfer ID", placeholder: "payout-transfer-1001" },
      { name: "bankReferenceText", label: "Bank transfer reference", placeholder: "EFT or transaction reference", help: "Hashed locally; the external bank reference is kept confidential." },
    ],
  },
};

// Calendar dates follow Asia/Dhaka (UTC+06:00), the ledger's business day.
function dateOffset(years: number, days = 0) {
  const value = new Date(Date.now() + 6 * 3_600_000);
  value.setUTCFullYear(value.getUTCFullYear() + years);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

function generatedId(prefix: string, idFactory: () => string) {
  return `${prefix}-${idFactory().replaceAll("-", "").slice(0, 12)}`;
}

function deadlineOffset(days: number) {
  return new Date(Date.now() + days * 86_400_000).toISOString();
}

export function createWorkflowFormValues(
  operation: WorkflowOperation,
  idFactory: () => string = () => globalThis.crypto.randomUUID(),
): WorkflowFormValues {
  const today = dateOffset(0);
  const defaults: Record<WorkflowOperation, WorkflowFormValues> = {
    saveMedicalEpisode: { episodeReference: "", expectedRevision: "0", patientReference: "", service: "SURGERY", admissionDate: today, dischargeDate: today, serviceDate: today, invoiceDate: today, diagnosisCode: "", billBdt: "" },
    configureMedicalRules: { packageId: "", service: "SURGERY", sublimit: "", deductibleBps: "1000", deductibleCap: "", shareBps: "8000", waitingDays: "30", filingDays: "30", evidenceRequired: "No" },
    // A one-year medical term ends the day before the anniversary (Asia/Dhaka).
    acquireMedicalPolicy: { id: generatedId("policy", idFactory), packageId: "", startDate: today, endDate: dateOffset(1, -1), acceptedTermsHash: "" },
    verifyMedicalAssociation: { episodeId: "", revision: "", beneficiaryId: "", decisionBasis: "", associationDecision: "VERIFY" },
    registerMedicalOracleBenchmark: { hospitalId: "", service: "SURGERY", minimum: "", maximum: "", licenseStatus: "ACTIVE", sourceReference: "" },
    prepareMedicalClaim: {},
    submitMedicalClaim: {},
    acceptMedicalCorrection: {},
    recordHospitalModelFacts: { invoiceId: "", treatmentType: "", diagnosisCode: "", invoiceDate: today, expectedMinBdt: "", expectedMaxBdt: "", licenseStatus: "ACTIVE" },
    createPartnerAgreement: { id: generatedId("agreement", idFactory), partnerType: "HOSPITAL", partnerId: "", name: "", location: "", tier: "Preferred", accessScope: "Read-only invoice verification fields", effectiveDate: today, expiryDate: dateOffset(3) },
    setPartnerAgreementStatus: { id: "", status: "ACTIVE" },
    createPolicyPackage: { id: generatedId("package", idFactory), name: "", description: "", premiumBdt: "", coverageLimitBdt: "", termsText: "" },
    configurePolicyPackagePartners: { id: "", hospitalIdsJson: '["hospital-demo","hospital-2","hospital-3","hospital-4","hospital-5"]', bankIdsJson: '["bank-demo"]' },
    publishPolicyPackage: { id: "" },
    retirePolicyPackage: { id: "" },
    createBenefitPlan: { id: generatedId("benefit-plan", idFactory), packageId: "", deathBenefitBdt: "", surrenderBenefitBdt: "", maturityBenefitBdt: "", rulesText: "" },
    publishBenefitPlan: { id: "" },
    retireBenefitPlan: { id: "" },
    issuePolicy: { id: generatedId("policy", idFactory), packageId: "", policyholderId: "policyholder1", startDate: today, endDate: dateOffset(1) },
    acquirePolicy: { id: generatedId("policy", idFactory), packageId: "", startDate: today, endDate: dateOffset(1) },
    advancePolicyLifecycle: { id: "", asOfDate: today },
    reinstatePolicy: { id: "", reasonText: "" },
    cancelPolicy: { id: "", reasonText: "" },
    cancelPolicyAsInsurer: { id: "", reasonText: "" },
    renewPolicy: { newId: generatedId("policy-renewal", idFactory), existingId: "", newEndDate: dateOffset(2) },
    openBankAccount: { id: generatedId("account-ref", idFactory), bankId: "bank-demo", ownerId: "policyholder1", accountType: "CUSTOMER", accountLabel: "Primary savings", maskedAccount: "**** **** 4821", openingBalanceBdt: "", accountTokenText: "" },
    adjustBankAccountBalance: { transferId: generatedId("bank-adjustment", idFactory), accountId: "", direction: "CREDIT", amountBdt: "", externalReferenceText: "" },
    requestBankAccountLink: { id: generatedId("bank-link", idFactory), bankId: "bank-demo", accountLabel: "", maskedAccount: "" },
    reviewBankAccountLink: { id: "", outcome: "APPROVE", accountReferenceId: generatedId("account", idFactory), accountTokenText: "", openingBalanceBdt: "0", decisionText: "" },
    cancelBankAccountLink: { id: "" },
    schedulePremiumCollections: { asOfDate: today },
    retryPremiumCollection: { collectionId: "" },
    requestBankMandate: { id: generatedId("mandate", idFactory), policyId: "", accountReferenceId: "", expiryDate: dateOffset(1) },
    reviewBankMandate: { id: "", outcome: "APPROVE", decisionText: "" },
    cancelBankMandate: { id: "" },
    expireBankMandate: { id: "", asOfDate: today },
    recordPremiumAdjustment: { id: generatedId("adjustment", idFactory), paymentId: "", amountBdt: "", externalReferenceText: "", reasonText: "" },
    queuePremiumCollection: { id: generatedId("collection", idFactory), mandateId: "", dueDate: today },
    processPremiumCollection: { collectionId: "", paymentId: generatedId("payment", idFactory), transferId: generatedId("bank-transfer", idFactory), destinationAccountId: "bank-insurer-premium", periodEndDate: today, externalReferenceText: "" },
    setBeneficiaries: { policyId: "", allocationsJson: '[{"beneficiaryId":"beneficiary-1","shareBps":10000}]' },
    submitBenefitRequest: { id: generatedId("benefit-request", idFactory), policyId: "", benefitType: "DEATH", eventDate: today, evidenceText: "" },
    decideBenefitRequest: { id: "", outcome: "APPROVE", decisionText: "" },
    markBenefitPaymentReady: { id: "", fundingReferenceText: "" },
    confirmBenefitPayment: { id: "", bankReferenceText: "" },
    createHospitalInvoice: { id: generatedId("invoice", idFactory), patientReferenceText: "", invoiceReferenceText: "", treatmentText: "", amountBdt: "", admissionDate: today, dischargeDate: today, status: "FINALIZED" },
    updateHospitalInvoice: { id: "", patientReferenceText: "", invoiceReferenceText: "", treatmentText: "", amountBdt: "", admissionDate: today, dischargeDate: today, status: "DRAFT" },
    submitClaim: { id: generatedId("claim", idFactory), policyId: "", hospitalId: "hospital-demo", hospitalInvoiceId: "", amountBdt: "", incidentDate: today, descriptionText: "" },
    crossCheckClaimInvoice: { claimId: "", verificationId: generatedId("invoice-check", idFactory) },
    issueInvoicePrivacyCredential: { id: generatedId("invoice-credential", idFactory), invoiceId: "", expiresAt: deadlineOffset(365) },
    issuePolicyPrivacyCredential: { id: generatedId("policy-credential", idFactory), policyId: "", expiresAt: deadlineOffset(365) },
    revokeInvoicePrivacyCredential: { id: "" },
    revokePolicyPrivacyCredential: { id: "" },
    registerClaimPrivacyPresentation: { id: generatedId("privacy-presentation", idFactory), claimId: "", invoiceCredentialId: "", policyCredentialId: "", challenge: generatedId("challenge", idFactory), expiresAt: deadlineOffset(1) },
    publishEvidenceMerkleBatch: { id: generatedId("evidence-batch", idFactory), evidenceIdsJson: "[]" },
    assessClaimFraud: { assessmentId: generatedId("fraud", idFactory), claimId: "" },
    openClaimReview: { claimId: "", reviewId: generatedId("review", idFactory), assignedAuditorIdsJson: '["auditor1","auditor2","auditor3","auditor4"]', approvalThreshold: "3", rejectionThreshold: "2", deadline: deadlineOffset(3) },
    publishOracleRegistrySnapshot: { id: "registry-demo-v1", version: "1", rootHash: "c6da6361115c611b091faa9f35836f9f5c8ee0fdbefb6bc0d8cc6fdde571ebcd", rulesVersion: "rules-v1", rulesHash: "a".repeat(64), recordCount: "3" },
    startClaimProcessing: { claimId: "" },
    requestOracleVerification: { requestId: generatedId("oracle-request", idFactory), claimId: "", snapshotId: "registry-demo-v1", modelVersion: "model-v1", modelHash: "c".repeat(64), assignedOracleIdsJson: '["oracle1","oracle2","oracle3"]', requiredConfirmations: "2", commitDeadline: new Date(Date.now() + 10 * 60_000).toISOString(), revealDeadline: new Date(Date.now() + 20 * 60_000).toISOString() },
    finalizeOracleTimeout: { requestId: "" },
    routeOracleFailureToReview: { requestId: "", reviewId: generatedId("review-oracle", idFactory), assignedAuditorIdsJson: '["auditor1","auditor2","auditor3","auditor4"]', approvalThreshold: "3", rejectionThreshold: "2", deadline: deadlineOffset(3) },
    submitClaimAppeal: { appealId: generatedId("appeal", idFactory), claimId: "", reasonCategory: "DOCUMENT_ERROR", reasonText: "", descriptionText: "", evidenceText: "", proposedHospitalId: "", proposedAmountMinor: "0", proposedIncidentDate: "", proposedDescriptionText: "", proposedClinicalReferenceHash: "" },
    grantEvidenceAccess: { id: generatedId("grant", idFactory), evidenceId: "", granteeMsp: "AuditorMSP", granteeRole: "auditor", granteeSubject: "auditor1", purpose: "AUDIT", expiresAt: deadlineOffset(7), maxAccesses: "3" },
    revokeEvidenceAccess: { grantId: "" },
    finalizeExpiredReview: { reviewId: "" },
    recordAuditorDecision: { reviewId: "", decisionId: generatedId("decision", idFactory), outcome: "APPROVE", reasonText: "" },
    authorizeSettlement: { settlementId: generatedId("settlement", idFactory), claimId: "", sourceAccountId: "bank-insurer-premium", destinationAccountId: "" },
    confirmPatientPayment: { claimId: "", claimVersion: "" },
    confirmSettlement: { settlementId: "", transferId: generatedId("payout-transfer", idFactory), bankReferenceText: "" },
  };
  return defaults[operation];
}

// Accepts plain digits or correctly grouped amounts in either the
// international (150,000.00) or the South Asian lakh (1,50,000.00) style.
export function bdtToMinor(value: string) {
  let normalized = value.trim();
  const [whole = ""] = normalized.split(".");
  if (whole.includes(",")) {
    if (!/^\d{1,3}(,\d{3})+$/.test(whole) && !/^\d{1,2}(,\d{2})*,\d{3}$/.test(whole)) {
      throw new Error("Group thousands as 150,000.00 or 1,50,000.00.");
    }
    normalized = normalized.replaceAll(",", "");
  }
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(normalized);
  if (!match) throw new Error("Enter a positive BDT amount with at most two decimal places.");
  const minor = BigInt(match[1]) * 100n + BigInt((match[2] ?? "").padEnd(2, "0"));
  if (minor <= 0n || minor > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new Error("The BDT amount must be positive and within the supported range.");
  }
  return Number(minor);
}

export function nonNegativeBdtToMinor(value: string) {
  if (/^0+(\.0{1,2})?$/.test(value.trim())) return 0;
  return bdtToMinor(value);
}

export function applyCommandPreset(
  operation: WorkflowOperation,
  current: WorkflowFormValues,
  command: Record<string, unknown>,
) {
  const next = { ...current };
  for (const field of workflowFormDefinitions[operation].fields) {
    const value = command[field.name];
    if (typeof value === "string" || typeof value === "number") next[field.name] = String(value);
  }
  if (operation === "submitClaim" && command.amountMinor !== undefined) {
    next.amountBdt = (Number(command.amountMinor) / 100).toFixed(2);
  }
  if (operation === "createPolicyPackage") {
    if (command.premiumMinor !== undefined) next.premiumBdt = (Number(command.premiumMinor) / 100).toFixed(2);
    if (command.coverageLimitMinor !== undefined) next.coverageLimitBdt = (Number(command.coverageLimitMinor) / 100).toFixed(2);
  }
  return next;
}

function required(values: WorkflowFormValues, name: string, label: string) {
  const value = values[name]?.trim();
  if (!value) throw new Error(`${label} is required.`);
  return value;
}

function positiveInteger(values: WorkflowFormValues, name: string, label: string) {
  const value = Number(required(values, name, label));
  if (!Number.isSafeInteger(value) || value < 1) throw new Error(`${label} must be a positive integer.`);
  return value;
}

function nonNegativeInteger(values: WorkflowFormValues, name: string, label: string) {
  const value = Number(required(values, name, label));
  if (!Number.isSafeInteger(value) || value < 0) throw new Error(`${label} must be a non-negative integer.`);
  return value;
}

export async function buildWorkflowCommand(
  operation: WorkflowOperation,
  values: WorkflowFormValues,
  hashText: HashText,
): Promise<WorkflowCommand> {
  const digest = async (name: string, label: string) => hashText(required(values, name, label));
  // A typed member ID must reduce to the exact issued ID, or the Insurer's
  // customer match silently fails. Other (legacy) references pass unchanged.
  const memberDigest = async (name: string, label: string) => hashText(normalizeMemberReference(required(values, name, label)));
  let command: unknown;

  switch (operation) {
    case "saveMedicalEpisode": {
      const reference = required(values, "episodeReference", "Hospital episode reference");
      const invoiceNumber = values.service === "DIAGNOSTIC" && /^[A-Za-z0-9][A-Za-z0-9./_-]{0,63}$/.test(reference) ? reference : undefined;
      command = { operation, episodeReferenceHash: await hashText(reference), ...(invoiceNumber && { invoiceNumber }),
        expectedRevision: nonNegativeInteger(values, "expectedRevision", "Revision"), patientReferenceHash: await memberDigest("patientReference", "Insurance member ID"),
        service: values.service, admissionDate: values.admissionDate, dischargeDate: values.dischargeDate, serviceDate: values.serviceDate ?? "",
        billMinor: bdtToMinor(required(values, "billBdt", "Bill")), invoiceDate: values.invoiceDate ?? "", diagnosisCode: values.diagnosisCode ?? "" };
      break;
    }
    case "configureMedicalRules":
      command = { operation, packageId: values.packageId, service: values.service, sublimit: bdtToMinor(required(values, "sublimit", "Sublimit")),
        deductibleBps: nonNegativeInteger(values, "deductibleBps", "Deductible"), deductibleCap: nonNegativeBdtToMinor(required(values, "deductibleCap", "Deductible cap")),
        shareBps: nonNegativeInteger(values, "shareBps", "Insurer share"), waitingDays: nonNegativeInteger(values, "waitingDays", "Waiting days"),
        filingDays: positiveInteger(values, "filingDays", "Filing days"), evidenceRequired: values.evidenceRequired === "Yes" };
      break;
    case "acquireMedicalPolicy":
      if (!values.packageId?.trim()) throw new Error("Choose a medical package first.");
      if (!values.acceptedTermsHash?.trim()) throw new Error("Read the terms and check \"I accept these published terms\" before buying.");
      command = { operation, id: values.id, packageId: values.packageId, startDate: values.startDate, endDate: values.endDate, acceptedTermsHash: values.acceptedTermsHash };
      break;
    case "verifyMedicalAssociation":
      command = { operation, episodeId: values.episodeId, revision: positiveInteger(values, "revision", "Episode revision"), beneficiaryId: values.beneficiaryId,
        decisionBasisHash: await digest("decisionBasis", "Decision basis reference"), verified: values.associationDecision === "VERIFY" };
      break;
    case "registerMedicalOracleBenchmark":
      command = { operation, hospitalId: values.hospitalId, service: values.service, minimum: nonNegativeBdtToMinor(required(values, "minimum", "Expected minimum")),
        maximum: bdtToMinor(required(values, "maximum", "Expected maximum")), licenseStatus: values.licenseStatus,
        sourceHash: await digest("sourceReference", "Benchmark source reference") };
      break;
    case "createPartnerAgreement":
      command = {
        operation, id: required(values, "id", "Agreement ID"), partnerType: required(values, "partnerType", "Partner type"),
        partnerId: required(values, "partnerId", "Partner ID"), name: required(values, "name", "Organization name"),
        location: values.location?.trim() ?? "", tier: values.tier?.trim() ?? "",
        accessScope: required(values, "accessScope", "Access scope"), effectiveDate: required(values, "effectiveDate", "Effective date"),
        expiryDate: required(values, "expiryDate", "Expiry date"),
      };
      break;
    case "setPartnerAgreementStatus":
      command = { operation, id: required(values, "id", "Agreement ID"), status: required(values, "status", "Status") };
      break;
    case "createPolicyPackage":
      command = {
        operation,
        id: required(values, "id", "Package ID"),
        name: required(values, "name", "Package name"),
        description: values.description?.trim() ?? "",
        premiumMinor: bdtToMinor(required(values, "premiumBdt", "Premium")),
        coverageLimitMinor: bdtToMinor(required(values, "coverageLimitBdt", "Coverage limit")),
        termsHash: await digest("termsText", "Terms reference"),
      };
      break;
    case "configurePolicyPackagePartners":
      command = { operation, id: required(values, "id", "Package ID"), hospitalIdsJson: required(values, "hospitalIdsJson", "Hospital IDs"), bankIdsJson: required(values, "bankIdsJson", "Bank IDs") };
      break;
    case "publishPolicyPackage":
      command = { operation, id: required(values, "id", "Package ID") };
      break;
    case "retirePolicyPackage":
      command = { operation, id: required(values, "id", "Package ID") };
      break;
    case "createBenefitPlan":
      command = {
        operation,
        id: required(values, "id", "Benefit plan ID"),
        packageId: required(values, "packageId", "Package ID"),
        deathBenefitMinor: bdtToMinor(required(values, "deathBenefitBdt", "Death benefit")),
        surrenderBenefitMinor: bdtToMinor(required(values, "surrenderBenefitBdt", "Surrender benefit")),
        maturityBenefitMinor: bdtToMinor(required(values, "maturityBenefitBdt", "Maturity benefit")),
        rulesHash: await digest("rulesText", "Benefit rules reference"),
      };
      break;
    case "publishBenefitPlan":
      command = { operation, id: required(values, "id", "Benefit plan ID") };
      break;
    case "retireBenefitPlan":
      command = { operation, id: required(values, "id", "Benefit plan ID") };
      break;
    case "issuePolicy":
      command = {
        operation,
        id: required(values, "id", "Policy ID"),
        packageId: required(values, "packageId", "Package ID"),
        policyholderId: required(values, "policyholderId", "Policyholder member ID"),
        startDate: required(values, "startDate", "Coverage start date"),
        endDate: required(values, "endDate", "Coverage end date"),
      };
      break;
    case "acquirePolicy":
      command = { operation, id: required(values, "id", "Policy ID"), packageId: required(values, "packageId", "Package ID"), startDate: required(values, "startDate", "Coverage start date"), endDate: required(values, "endDate", "Coverage end date") };
      break;
    case "advancePolicyLifecycle":
      command = { operation, id: required(values, "id", "Policy ID"), asOfDate: required(values, "asOfDate", "Business date") };
      break;
    case "reinstatePolicy":
      command = { operation, id: required(values, "id", "Policy ID"), reasonHash: await digest("reasonText", "Reinstatement decision reference") };
      break;
    case "cancelPolicy":
    case "cancelPolicyAsInsurer":
      command = { operation, id: required(values, "id", "Policy ID"), reasonHash: await digest("reasonText", "Cancellation reason") };
      break;
    case "renewPolicy":
      command = { operation, newId: required(values, "newId", "New policy ID"), existingId: required(values, "existingId", "Existing policy ID"), newEndDate: required(values, "newEndDate", "New coverage end") };
      break;
    case "openBankAccount":
      command = { operation, id: required(values, "id", "Account reference ID"), bankId: required(values, "bankId", "Contracted Bank ID"), ownerId: required(values, "ownerId", "Account owner ID"), accountType: required(values, "accountType", "Account type"), accountLabel: required(values, "accountLabel", "Account label"), maskedAccount: required(values, "maskedAccount", "Masked account number"), accountTokenHash: await digest("accountTokenText", "Bank-vault token"), openingBalanceMinor: nonNegativeBdtToMinor(values.openingBalanceBdt || "0") };
      break;
    case "adjustBankAccountBalance":
      command = { operation, transferId: required(values, "transferId", "Transfer ID"), accountId: required(values, "accountId", "Account reference ID"), direction: required(values, "direction", "Direction"), amountMinor: bdtToMinor(required(values, "amountBdt", "Amount")), externalReferenceHash: await digest("externalReferenceText", "External adjustment reference") };
      break;
    case "requestBankAccountLink":
      command = { operation, id: required(values, "id", "Link request ID"), bankId: required(values, "bankId", "Contracted Bank ID"), accountLabel: required(values, "accountLabel", "Account nickname"), maskedAccount: required(values, "maskedAccount", "Masked account number") };
      break;
    case "reviewBankAccountLink": {
      const approve = values.outcome === "APPROVE";
      command = { operation, id: required(values, "id", "Link request ID"), outcome: required(values, "outcome", "Outcome"),
        accountReferenceId: approve ? required(values, "accountReferenceId", "New account reference ID") : "",
        accountTokenHash: approve ? await digest("accountTokenText", "Bank-vault token") : "",
        openingBalanceMinor: approve ? nonNegativeBdtToMinor(values.openingBalanceBdt || "0") : 0,
        decisionHash: await digest("decisionText", "Decision reference") };
      break;
    }
    case "cancelBankAccountLink":
      command = { operation, id: required(values, "id", "Link request ID") };
      break;
    case "schedulePremiumCollections":
      command = { operation, asOfDate: required(values, "asOfDate", "Business date") };
      break;
    case "retryPremiumCollection":
      command = { operation, collectionId: required(values, "collectionId", "Collection ID") };
      break;
    case "requestBankMandate":
      command = { operation, id: required(values, "id", "Mandate ID"), policyId: required(values, "policyId", "Policy ID"), accountReferenceId: required(values, "accountReferenceId", "Account reference ID"), expiryDate: required(values, "expiryDate", "Mandate expiry") };
      break;
    case "reviewBankMandate":
      command = { operation, id: required(values, "id", "Mandate ID"), outcome: required(values, "outcome", "Outcome"), decisionHash: await digest("decisionText", "Decision reference") };
      break;
    case "cancelBankMandate":
      command = { operation, id: required(values, "id", "Mandate ID") };
      break;
    case "expireBankMandate":
      command = { operation, id: required(values, "id", "Mandate ID"), asOfDate: required(values, "asOfDate", "Business date") };
      break;
    case "recordPremiumAdjustment":
      command = { operation, id: required(values, "id", "Adjustment ID"), paymentId: required(values, "paymentId", "Original payment ID"), amountMinor: bdtToMinor(required(values, "amountBdt", "Reversed amount")), externalReferenceHash: await digest("externalReferenceText", "External reversal reference"), reasonHash: await digest("reasonText", "Reversal reason reference") };
      break;
    case "queuePremiumCollection":
      command = { operation, id: required(values, "id", "Collection ID"), mandateId: required(values, "mandateId", "Mandate ID"), dueDate: required(values, "dueDate", "Due date") };
      break;
    case "processPremiumCollection":
      command = { operation, collectionId: required(values, "collectionId", "Collection ID"), paymentId: required(values, "paymentId", "Payment ID"), transferId: required(values, "transferId", "Transfer ID"), destinationAccountId: required(values, "destinationAccountId", "Insurer destination account"), periodEndDate: required(values, "periodEndDate", "Period end"), externalReferenceHash: await digest("externalReferenceText", "Bank processing reference") };
      break;
    case "setBeneficiaries":
      command = { operation, policyId: required(values, "policyId", "Policy ID"), allocationsJson: required(values, "allocationsJson", "Allocations JSON") };
      break;
    case "submitBenefitRequest":
      command = { operation, id: required(values, "id", "Benefit request ID"), policyId: required(values, "policyId", "Policy ID"), benefitType: required(values, "benefitType", "Benefit type"), eventDate: required(values, "eventDate", "Event date"), evidenceHash: await digest("evidenceText", "Evidence reference") };
      break;
    case "decideBenefitRequest":
      command = { operation, id: required(values, "id", "Benefit request ID"), outcome: required(values, "outcome", "Outcome"), decisionHash: await digest("decisionText", "Decision reference") };
      break;
    case "markBenefitPaymentReady":
      command = { operation, id: required(values, "id", "Benefit request ID"), fundingReferenceHash: await digest("fundingReferenceText", "Funding reference") };
      break;
    case "confirmBenefitPayment":
      command = { operation, id: required(values, "id", "Benefit request ID"), bankReferenceHash: await digest("bankReferenceText", "Bank transfer reference") };
      break;
    case "recordHospitalModelFacts":
      command = { operation, invoiceId: required(values, "invoiceId", "Invoice ID"), treatmentType: required(values, "treatmentType", "Treatment category"),
        diagnosisCode: values.diagnosisCode ?? "", invoiceDate: required(values, "invoiceDate", "Invoice date"),
        expectedMinMinor: nonNegativeBdtToMinor(required(values, "expectedMinBdt", "Expected minimum")),
        expectedMaxMinor: bdtToMinor(required(values, "expectedMaxBdt", "Expected maximum")), licenseStatus: required(values, "licenseStatus", "License status") };
      break;
    case "createHospitalInvoice":
    case "updateHospitalInvoice":
      command = {
        operation, id: required(values, "id", "Invoice ID"),
        patientReferenceHash: await memberDigest("patientReferenceText", "Patient reference"),
        invoiceReferenceHash: await digest("invoiceReferenceText", "Invoice reference"),
        treatmentHash: await digest("treatmentText", "Treatment reference"),
        amountMinor: bdtToMinor(required(values, "amountBdt", "Invoice total")),
        admissionDate: required(values, "admissionDate", "Admission date"),
        dischargeDate: required(values, "dischargeDate", "Discharge date"),
        status: required(values, "status", "Invoice status"),
      };
      break;
    case "submitClaim":
      command = {
        operation,
        id: required(values, "id", "Claim ID"),
        policyId: required(values, "policyId", "Policy ID"),
        hospitalId: required(values, "hospitalId", "Assigned hospital"),
        hospitalInvoiceId: required(values, "hospitalInvoiceId", "Hospital invoice ID"),
        amountMinor: bdtToMinor(required(values, "amountBdt", "Claim amount")),
        incidentDate: required(values, "incidentDate", "Incident date"),
        descriptionHash: await digest("descriptionText", "Claim description reference"),
      };
      break;
    case "crossCheckClaimInvoice":
      command = { operation, claimId: required(values, "claimId", "Claim ID"), verificationId: required(values, "verificationId", "Verification ID") };
      break;
    case "issueInvoicePrivacyCredential":
      command = { operation, id: required(values, "id", "Credential ID"), invoiceId: required(values, "invoiceId", "Invoice ID"), expiresAt: required(values, "expiresAt", "Credential expiry") };
      break;
    case "issuePolicyPrivacyCredential":
      command = { operation, id: required(values, "id", "Credential ID"), policyId: required(values, "policyId", "Policy ID"), expiresAt: required(values, "expiresAt", "Credential expiry") };
      break;
    case "revokeInvoicePrivacyCredential":
    case "revokePolicyPrivacyCredential":
      command = { operation, id: required(values, "id", "Credential ID") };
      break;
    case "registerClaimPrivacyPresentation":
      command = { operation, id: required(values, "id", "Presentation ID"), claimId: required(values, "claimId", "Claim ID"), invoiceCredentialId: required(values, "invoiceCredentialId", "Invoice credential ID"), policyCredentialId: required(values, "policyCredentialId", "Policy credential ID"), challenge: required(values, "challenge", "Challenge"), expiresAt: required(values, "expiresAt", "Presentation expiry") };
      break;
    case "publishEvidenceMerkleBatch":
      command = { operation, id: required(values, "id", "Merkle batch ID"), evidenceIdsJson: required(values, "evidenceIdsJson", "Evidence IDs") };
      break;
    case "assessClaimFraud":
      command = { operation, assessmentId: required(values, "assessmentId", "Assessment ID"), claimId: required(values, "claimId", "Claim ID") };
      break;
    case "openClaimReview":
      command = { operation, claimId: required(values, "claimId", "Claim ID"), reviewId: required(values, "reviewId", "Review ID"), assignedAuditorIdsJson: required(values, "assignedAuditorIdsJson", "Assigned auditor IDs"), approvalThreshold: positiveInteger(values, "approvalThreshold", "Approval threshold"), rejectionThreshold: positiveInteger(values, "rejectionThreshold", "Rejection threshold"), deadline: required(values, "deadline", "Review deadline") };
      break;
    case "publishOracleRegistrySnapshot":
      command = { operation, id: required(values, "id", "Snapshot ID"), version: positiveInteger(values, "version", "Snapshot version"), rootHash: required(values, "rootHash", "Canonical registry root"), rulesVersion: required(values, "rulesVersion", "Rules version"), rulesHash: required(values, "rulesHash", "Rules commitment"), recordCount: positiveInteger(values, "recordCount", "Registry record count") };
      break;
    case "startClaimProcessing":
      command = { operation, claimId: required(values, "claimId", "Claim ID") };
      break;
    case "requestOracleVerification":
      command = { operation, requestId: required(values, "requestId", "Oracle request ID"), claimId: required(values, "claimId", "Claim ID"), snapshotId: required(values, "snapshotId", "Snapshot ID"), modelVersion: required(values, "modelVersion", "Model version"), modelHash: required(values, "modelHash", "Model commitment"), assignedOracleIdsJson: required(values, "assignedOracleIdsJson", "Assigned Oracle IDs"), requiredConfirmations: positiveInteger(values, "requiredConfirmations", "Required confirmations"), commitDeadline: required(values, "commitDeadline", "Commit deadline"), revealDeadline: required(values, "revealDeadline", "Reveal deadline") };
      break;
    case "finalizeOracleTimeout":
      command = { operation, requestId: required(values, "requestId", "Oracle request ID") };
      break;
    case "routeOracleFailureToReview":
      command = { operation, requestId: required(values, "requestId", "Oracle request ID"), reviewId: required(values, "reviewId", "Review ID"), assignedAuditorIdsJson: required(values, "assignedAuditorIdsJson", "Assigned auditor IDs"), approvalThreshold: positiveInteger(values, "approvalThreshold", "Approval threshold"), rejectionThreshold: positiveInteger(values, "rejectionThreshold", "Rejection threshold"), deadline: required(values, "deadline", "Review deadline") };
      break;
    case "submitClaimAppeal":
      command = {
        operation,
        appealId: required(values, "appealId", "Appeal ID"),
        claimId: required(values, "claimId", "Claim ID"),
        reasonCategory: required(values, "reasonCategory", "Appeal category"),
        reasonHash: await digest("reasonText", "Appeal reason"),
        descriptionHash: await digest("descriptionText", "Appeal description"),
        evidenceHash: values.evidenceText?.trim() ? await hashText(values.evidenceText.trim()) : "",
        proposedHospitalId: values.proposedHospitalId?.trim() ?? "",
        proposedAmountMinor: nonNegativeBdtToMinor(values.proposedAmountMinor?.trim() || "0"),
        proposedIncidentDate: values.proposedIncidentDate?.trim() ?? "",
        proposedDescriptionHash: values.proposedDescriptionText?.trim() ? await hashText(values.proposedDescriptionText.trim()) : "",
        proposedClinicalReferenceHash: required(values, "proposedClinicalReferenceHash", "Correct registry lookup hash"),
      };
      break;
    case "grantEvidenceAccess":
      command = {
        operation,
        id: required(values, "id", "Grant ID"),
        evidenceId: required(values, "evidenceId", "Evidence ID"),
        granteeMsp: required(values, "granteeMsp", "Grantee organization"),
        granteeRole: required(values, "granteeRole", "Grantee role"),
        granteeSubject: required(values, "granteeSubject", "Recipient staff ID"),
        purpose: required(values, "purpose", "Permitted purpose"),
        expiresAt: required(values, "expiresAt", "Expiry"),
        maxAccesses: positiveInteger(values, "maxAccesses", "Maximum retrievals"),
      };
      break;
    case "revokeEvidenceAccess":
      command = { operation, grantId: required(values, "grantId", "Grant ID") };
      break;
    case "finalizeExpiredReview":
      command = { operation, reviewId: required(values, "reviewId", "Review ID") };
      break;
    case "recordAuditorDecision":
      command = {
        operation,
        reviewId: required(values, "reviewId", "Review ID"),
        decisionId: required(values, "decisionId", "Decision ID"),
        outcome: required(values, "outcome", "Audit outcome"),
        reasonHash: await digest("reasonText", "Decision reason reference"),
      };
      break;
    case "authorizeSettlement":
      command = {
        operation,
        settlementId: required(values, "settlementId", "Settlement ID"),
        claimId: required(values, "claimId", "Claim ID"),
        sourceAccountId: required(values, "sourceAccountId", "Insurer source account"),
        destinationAccountId: required(values, "destinationAccountId", "Claimant destination account"),
      };
      break;
    case "confirmPatientPayment":
      command = {
        operation,
        claimId: required(values, "claimId", "Claim ID"),
        claimVersion: positiveInteger(values, "claimVersion", "Claim version"),
      };
      break;
    case "confirmSettlement":
      command = {
        operation,
        settlementId: required(values, "settlementId", "Settlement ID"),
        transferId: required(values, "transferId", "Transfer ID"),
        bankReferenceHash: await digest("bankReferenceText", "Bank transfer reference"),
      };
      break;
  }

  return workflowCommandSchema.parse(command);
}
