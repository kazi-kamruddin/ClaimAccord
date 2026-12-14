import "server-only";
import { randomUUID } from "node:crypto";

import { ledger } from "@/lib/fabric/ledger";
import { findDemoAccount } from "@/lib/auth/accounts";
import type { Session } from "@/lib/auth/session-token";
import { assessClaimFraud } from "@/lib/fraud/assess-claim";
import type { WorkflowCommand } from "./commands";
import { currentAttestedMedicalSnapshot, refreshHospitalRegistrySnapshot } from "@/lib/oracle/hospital-registry";
import { medicalDevLiteChannel } from "@/lib/fabric/medical-channel";
import { buildEvidenceMerkleTree } from "@/lib/evidence/merkle";
import { medicalSourcePublisherEnabled, publishMedicalClaimSources } from "@/lib/oracle/publish-medical-sources";
import { publishPatientPayment } from "@/lib/oracle/publish-patient-payment";
import evaluator from "@/lib/oracle/evaluator.json";

export async function executeWorkflowCommand(command: WorkflowCommand, session: Session) {
  switch (command.operation) {
    case "saveMedicalEpisode": {
      const { operation, ...facts } = command;
      void operation;
      return ledger.saveMedicalEpisode(facts, findDemoAccount(session.accountId)?.fabricUserName);
    }
    case "configureMedicalRules":
      return ledger.configureMedicalRules(command);
    case "acquireMedicalPolicy":
      return ledger.acquireMedicalPolicy(command);
    case "verifyMedicalAssociation":
      return ledger.verifyMedicalAssociation(command);
    case "registerMedicalOracleBenchmark":
      return ledger.registerMedicalOracleBenchmark(command);
    case "prepareMedicalClaim":
      return ledger.prepareMedicalClaim(command);
    case "submitMedicalClaim":
      return ledger.submitMedicalClaim(command);
    case "acceptMedicalCorrection":
      return ledger.acceptMedicalCorrection(command);
    case "recordHospitalModelFacts":
      return ledger.recordHospitalModelFacts(command, findDemoAccount(session.accountId)?.fabricUserName);
    case "createPartnerAgreement":
      return ledger.createPartnerAgreement(command);
    case "setPartnerAgreementStatus":
      return ledger.setPartnerAgreementStatus(command.id, command.status);
    case "createPolicyPackage":
      return ledger.createPolicyPackage(command);
    case "configurePolicyPackagePartners":
      return ledger.configurePolicyPackagePartners(command.id, command.hospitalIdsJson, command.bankIdsJson);
    case "publishPolicyPackage":
      return ledger.publishPolicyPackage(command.id);
    case "retirePolicyPackage":
      return ledger.retirePolicyPackage(command.id);
    case "createBenefitPlan":
      return ledger.createBenefitPlan(command);
    case "publishBenefitPlan":
      return ledger.publishBenefitPlan(command.id);
    case "retireBenefitPlan":
      return ledger.retireBenefitPlan(command.id);
    case "issuePolicy":
      return ledger.issuePolicy(command);
    case "acquirePolicy":
      return ledger.acquirePolicy(command);
    case "advancePolicyLifecycle":
      return ledger.advancePolicyLifecycle(command.id, command.asOfDate);
    case "reinstatePolicy":
      return ledger.reinstatePolicy(command.id, command.reasonHash);
    case "cancelPolicy":
      return ledger.cancelPolicy(command.id, command.reasonHash, "policyholder");
    case "cancelPolicyAsInsurer":
      return ledger.cancelPolicy(command.id, command.reasonHash, "insurerAdmin");
    case "renewPolicy":
      return ledger.renewPolicy(command.newId, command.existingId, command.newEndDate);
    case "openBankAccount":
      return ledger.openBankAccount(command);
    case "adjustBankAccountBalance":
      return ledger.adjustBankAccountBalance(command);
    case "requestBankAccountLink":
      return ledger.requestBankAccountLink(command);
    case "reviewBankAccountLink":
      if (command.outcome === "APPROVE" && (!command.accountReferenceId || !command.accountTokenHash)) throw new Error("Approval needs a new account ID and the Bank-vault token.");
      if (command.outcome === "REJECT" && command.accountReferenceId) throw new Error("A rejected link cannot name an account.");
      return ledger.reviewBankAccountLink(command);
    case "cancelBankAccountLink":
      return ledger.cancelBankAccountLink(command.id);
    case "schedulePremiumCollections":
      return ledger.schedulePremiumCollections(command.asOfDate);
    case "retryPremiumCollection":
      return ledger.retryPremiumCollection(command.collectionId);
    case "requestBankMandate":
      return ledger.requestBankMandate(command);
    case "reviewBankMandate":
      return ledger.reviewBankMandate(command.id, command.outcome, command.decisionHash);
    case "cancelBankMandate":
      return ledger.cancelBankMandate(command.id);
    case "expireBankMandate":
      return ledger.expireBankMandate(command.id, command.asOfDate);
    case "recordPremiumAdjustment":
      return ledger.recordPremiumAdjustment(command);
    case "queuePremiumCollection":
      return ledger.queuePremiumCollection(command.id, command.mandateId, command.dueDate);
    case "processPremiumCollection":
      return ledger.processPremiumCollection(command);
    case "setBeneficiaries":
      return ledger.setBeneficiaries(command.policyId, command.allocationsJson);
    case "submitBenefitRequest":
      return ledger.submitBenefitRequest(command);
    case "decideBenefitRequest":
      return ledger.decideBenefitRequest(command.id, command.outcome, command.decisionHash);
    case "markBenefitPaymentReady":
      return ledger.markBenefitPaymentReady(command.id, command.fundingReferenceHash);
    case "confirmBenefitPayment":
      return ledger.confirmBenefitPayment(command.id, command.bankReferenceHash);
    case "createHospitalInvoice": {
      const invoice = await ledger.createHospitalInvoice(command, findDemoAccount(session.accountId)?.fabricUserName);
      const oracleRegistry = command.status === "FINALIZED" ? await refreshHospitalRegistrySnapshot() : null;
      return { invoice, oracleRegistry };
    }
    case "updateHospitalInvoice": {
      const invoice = await ledger.updateHospitalInvoice(command, findDemoAccount(session.accountId)?.fabricUserName);
      const oracleRegistry = await refreshHospitalRegistrySnapshot();
      return { invoice, oracleRegistry };
    }
    case "submitClaim":
      return ledger.submitClaim(command);
    case "crossCheckClaimInvoice":
      return ledger.crossCheckClaimInvoice(command.claimId, command.verificationId);
    case "issueInvoicePrivacyCredential":
      return ledger.issueInvoicePrivacyCredential(command, findDemoAccount(session.accountId)?.fabricUserName);
    case "issuePolicyPrivacyCredential":
      return ledger.issuePolicyPrivacyCredential(command);
    case "revokeInvoicePrivacyCredential":
      return ledger.revokeInvoicePrivacyCredential(command.id, findDemoAccount(session.accountId)?.fabricUserName);
    case "revokePolicyPrivacyCredential":
      return ledger.revokePolicyPrivacyCredential(command.id);
    case "registerClaimPrivacyPresentation":
      return ledger.registerClaimPrivacyPresentation(command);
    case "publishEvidenceMerkleBatch": {
      const parsed = JSON.parse(command.evidenceIdsJson) as unknown;
      if (!Array.isArray(parsed) || parsed.length === 0 || parsed.some((value) => typeof value !== "string")) {
        throw new Error("Evidence IDs must be a non-empty JSON string array");
      }
      const tree = buildEvidenceMerkleTree(await Promise.all(parsed.map((id) => ledger.readEvidenceReference(id))));
      return ledger.publishEvidenceMerkleBatch(command.id, JSON.stringify(tree.evidenceIds), tree.rootHash);
    }
    case "openClaimReview":
      return ledger.openClaimReview(command);
    case "publishOracleRegistrySnapshot":
      return ledger.publishOracleRegistrySnapshot(command);
    case "startClaimProcessing": {
      const claim = await ledger.readClaim(command.claimId);
      if (claim.episodeId && process.env.FABRIC_XGBOOST_ENABLED !== "true") throw new Error("The isolated medical channel requires the frozen Fabric evaluator");
      if (claim.status === "ORACLE_PENDING" && claim.currentOracleRequestId) return ledger.readOracleRequest(claim.currentOracleRequestId);
      if (!["SUBMITTED", "APPEAL_SUBMITTED", "HOSPITAL_VERIFIED"].includes(claim.status)) throw new Error("This claim is not awaiting processing.");
      if (claim.episodeId && await ledger.supportsMedicalOracleV2()) {
        if (medicalSourcePublisherEnabled()) {
          const protocol = await ledger.medicalOracleProtocol();
          const pins = await publishMedicalClaimSources(claim.id, claim.version, protocol.policyVersion === "verify-before-pay-v3");
          return ledger.requestPublishedMedicalOracleVerification(`oracle-${randomUUID()}`, claim.id, claim.version, pins);
        }
        return ledger.requestOracleVerificationV2(`oracle-${randomUUID()}`, claim.id);
      }
      const snapshot = process.env.FABRIC_CHANNEL_NAME === medicalDevLiteChannel
        ? await currentAttestedMedicalSnapshot(claim.hospitalId, claim.hospitalInvoiceId ?? "")
        : await refreshHospitalRegistrySnapshot();
      if (!snapshot) throw new Error("No Hospital invoice records are available.");
      return ledger.requestOracleVerification({
        requestId: `oracle-${randomUUID()}`, claimId: claim.id, snapshotId: snapshot.snapshotId,
        modelVersion: process.env.FABRIC_XGBOOST_ENABLED === "true" ? evaluator.evaluatorVersion : "model-v1",
        modelHash: process.env.FABRIC_XGBOOST_ENABLED === "true" ? evaluator.evaluatorHash : "c".repeat(64),
        assignedOracleIdsJson: '["oracle1","oracle2","oracle3"]', requiredConfirmations: 2,
        commitDeadline: new Date(Date.now() + 60_000).toISOString(),
        revealDeadline: new Date(Date.now() + 180_000).toISOString(),
      });
    }
    case "requestOracleVerification": {
      const claim = await ledger.readClaim(command.claimId);
      if (claim.episodeId && await ledger.supportsMedicalOracleV2()) {
        if (medicalSourcePublisherEnabled()) {
          if (claim.status === "ORACLE_PENDING" && claim.currentOracleRequestId) return ledger.readOracleRequest(claim.currentOracleRequestId);
          const protocol = await ledger.medicalOracleProtocol();
          const pins = await publishMedicalClaimSources(claim.id, claim.version, protocol.policyVersion === "verify-before-pay-v3");
          return ledger.requestPublishedMedicalOracleVerification(command.requestId, claim.id, claim.version, pins);
        }
        return ledger.requestOracleVerificationV2(command.requestId, claim.id);
      }
      const snapshot = process.env.FABRIC_CHANNEL_NAME === medicalDevLiteChannel
        ? await currentAttestedMedicalSnapshot(claim.hospitalId, claim.hospitalInvoiceId ?? "")
        : claim.hospitalInvoiceId ? await refreshHospitalRegistrySnapshot() : null;
      return ledger.requestOracleVerification({ ...command, snapshotId: snapshot?.snapshotId ?? command.snapshotId });
    }
    case "finalizeOracleTimeout":
      return ledger.finalizeOracleTimeout(command.requestId);
    case "routeOracleFailureToReview":
      return ledger.routeOracleFailureToReview(command);
    case "submitClaimAppeal":
      return ledger.submitClaimAppeal(command);
    case "grantEvidenceAccess":
      return ledger.grantEvidenceAccess(command);
    case "revokeEvidenceAccess":
      return ledger.revokeEvidenceAccess(command.grantId);
    case "finalizeExpiredReview":
      return ledger.finalizeExpiredReview(command.reviewId);
    case "assessClaimFraud": {
      const assessment = await assessClaimFraud(command.claimId);
      return ledger.recordFraudAssessment({ id: command.assessmentId, claimId: command.claimId, ...assessment });
    }
    case "recordAuditorDecision":
      return ledger.recordAuditorDecision(command, findDemoAccount(session.accountId)?.fabricUserName);
    case "authorizeSettlement":
      return ledger.authorizeSettlement(command.settlementId, command.claimId, command.sourceAccountId, command.destinationAccountId);
    case "confirmPatientPayment":
      return publishPatientPayment(session, command.claimId, command.claimVersion);
    case "confirmSettlement":
      return ledger.confirmSettlement(command.settlementId, command.transferId, command.bankReferenceHash);
  }
}
