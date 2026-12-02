import { createHash } from "node:crypto";
import { visibleDecisions } from "@/lib/fabric/vote-visibility";
import type {
  AuditorDecision, BenefitRequest, Claim, ClaimAppeal, ClaimReview,
  EvidenceAccessGrant, EvidenceAccessRecord, EvidenceReference, FraudAssessment,
  Liability, OracleRequest, OracleResult, Policy, PremiumAdjustment, PremiumPayment, Settlement,
  PrivacyCredential, SelectiveDisclosurePresentation,
} from "@/lib/fabric/types";

export type ResearchInput = {
  policies: Policy[];
  claims: Claim[];
  reviews: ClaimReview[];
  decisions: AuditorDecision[];
  appeals: ClaimAppeal[];
  fraudAssessments: FraudAssessment[];
  evidence: EvidenceReference[];
  evidenceGrants: EvidenceAccessGrant[];
  evidenceAccess: EvidenceAccessRecord[];
  settlements: Settlement[];
  premiumPayments: PremiumPayment[];
  premiumAdjustments: PremiumAdjustment[];
  benefitRequests: BenefitRequest[];
  liabilities: Liability[];
  oracleRequests: OracleRequest[];
  oracleResults: OracleResult[];
  privacyCredentials?: PrivacyCredential[];
  privacyPresentations?: SelectiveDisclosurePresentation[];
  oracleFaultTrials?: OracleFaultTrial[];
};

export type OracleFaultTrial = {
  requestId: string; injectedFault: string; expectedOutcome: string; observedOutcome: string; date: string;
};

const countBy = <T>(values: T[], key: (value: T) => string) => values.reduce<Record<string, number>>((counts, value) => {
  const name = key(value) || "UNKNOWN";
  counts[name] = (counts[name] ?? 0) + 1;
  return counts;
}, {});

const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") return `{${Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)).map(([key, child]) => `${JSON.stringify(key)}:${canonical(child)}`).join(",")}}`;
  return JSON.stringify(value);
}

export function buildResearchSnapshot(
  input: ResearchInput,
  provenance: { channel: string; chaincode: string; ledgerSchemaVersion: number; checkpoint: { blockNumber: string; transactionId: string } | null; indexedEvents: number; retainedEvents: number; eventCounts: Record<string, number> },
  generatedAt = new Date().toISOString(),
) {
  const closedReviews = input.reviews.filter((review) => review.closedAt);
  const reviewLatencies = closedReviews.map((review) => Date.parse(review.closedAt) - Date.parse(review.openedAt)).filter((value) => Number.isFinite(value) && value >= 0);
  const finalReviews = closedReviews.filter(review => review.status === "APPROVED" || review.status === "REJECTED");
  const finalizedDecisionByReview = new Map(finalReviews.map((review) => [review.id, review.status === "APPROVED" ? "APPROVE" : "REJECT"]));
  const closedVotes = visibleDecisions(input.decisions, finalReviews, { role: "insurerAdmin" });
  const alignedVotes = closedVotes.filter((decision) => finalizedDecisionByReview.get(decision.reviewId) === decision.outcome).length;
  const now = Date.parse(generatedAt);
  const grantState = (grant: EvidenceAccessGrant) => grant.status === "REVOKED" ? "REVOKED" : Date.parse(grant.expiresAt) <= now ? "EXPIRED" : grant.accessCount >= grant.maxAccesses ? "EXHAUSTED" : "ACTIVE";
  const confirmedSettlements = input.settlements.filter((item) => item.status === "CONFIRMED");
  const paidBenefits = input.benefitRequests.filter((item) => item.status === "PAID");
  const finalizedOracleRequests = input.oracleRequests.filter((item) => item.finalizedAt);
  const oracleLatencies = finalizedOracleRequests.map((item) => Date.parse(item.finalizedAt) - Date.parse(item.requestedAt)).filter((value) => Number.isFinite(value) && value >= 0);
  const oracleResultsByRequest = new Map<string, OracleResult[]>();
  for (const result of input.oracleResults) oracleResultsByRequest.set(result.requestId, [...(oracleResultsByRequest.get(result.requestId) ?? []), result]);
  const requestResultCounts = (request: OracleRequest) => Object.values(countBy(oracleResultsByRequest.get(request.id) ?? [], (item) => item.resultHash));
  const quorumReachedWithTwoReveals = finalizedOracleRequests.filter(request =>
    request.status === "CONSENSUS" && request.revealCount === 2 && request.revealCount < request.expectedResponses).length;
  const competingResultFinalizations = finalizedOracleRequests.filter(request => requestResultCounts(request).length > 1).length;
  const consensusIds = new Set(finalizedOracleRequests.filter(request => request.status === "CONSENSUS").map(request => request.id));
  const faultSurvival = new Set((input.oracleFaultTrials ?? [])
    .filter(trial => trial.injectedFault.trim() && trial.expectedOutcome === "CONSENSUS" &&
      trial.observedOutcome === "CONSENSUS" && consensusIds.has(trial.requestId))
    .map(trial => trial.requestId)).size;
  const oracleSafetyViolations = finalizedOracleRequests.filter((request) => requestResultCounts(request).filter((count) => count >= request.requiredConfirmations).length > 1).length;
  const privacyCredentials = input.privacyCredentials ?? [];
  const privacyPresentations = input.privacyPresentations ?? [];
  const eventCounts = { ...provenance.eventCounts };
  delete eventCounts.AuditorDecisionRecorded;

  const body = {
    schemaVersion: 1,
    generatedAt,
    provenance: { ...provenance, eventCounts },
    portfolio: {
      policies: input.policies.length,
      policyStatus: countBy(input.policies, (item) => item.status),
      claims: input.claims.length,
      claimStatus: countBy(input.claims, (item) => item.status),
      claimAmountMinor: sum(input.claims.map((item) => item.amountMinor)),
    },
    adjudication: {
      reviewRounds: input.reviews.length,
      reviewStatus: countBy(input.reviews, (item) => item.status),
      meanVotesPerClosedReview: closedReviews.length ? sum(closedReviews.map((item) => item.votesCast)) / closedReviews.length : null,
      meanClosureLatencyMs: reviewLatencies.length ? sum(reviewLatencies) / reviewLatencies.length : null,
      voteAlignmentBps: closedVotes.length ? Math.round(alignedVotes * 10_000 / closedVotes.length) : null,
      appeals: input.appeals.length,
      appealStatus: countBy(input.appeals, (item) => item.status),
    },
    oracleConsensus: {
      requests: input.oracleRequests.length,
      status: countBy(input.oracleRequests, (item) => item.status),
      outcomes: countBy(finalizedOracleRequests, (item) => item.finalizationCode),
      commitmentsExpected: sum(input.oracleRequests.map((item) => item.expectedResponses)),
      revealedResults: input.oracleResults.length,
      agreementBps: finalizedOracleRequests.length ? Math.round(finalizedOracleRequests.filter((item) => ["EXACT_CONSENSUS", "NEGATIVE_RESULT"].includes(item.finalizationCode)).length * 10_000 / finalizedOracleRequests.length) : null,
      meanFinalizationLatencyMs: oracleLatencies.length ? sum(oracleLatencies) / oracleLatencies.length : null,
      meanRevealParticipationBps: finalizedOracleRequests.length ? Math.round(sum(finalizedOracleRequests.map((item) => item.revealCount * 10_000 / item.expectedResponses)) / finalizedOracleRequests.length) : null,
      quorumReachedWithTwoReveals,
      competingResultFinalizations,
      faultSurvival,
      safetyViolations: oracleSafetyViolations,
    },
    privacyPreservingVerification: {
      credentials: privacyCredentials.length,
      credentialTypes: countBy(privacyCredentials, (item) => item.credentialType),
      revokedCredentials: privacyCredentials.filter((item) => item.status === "REVOKED").length,
      presentations: privacyPresentations.length,
      privacyBoundOracleRequests: input.oracleRequests.filter((item) => Boolean(item.privacyPresentationId)).length,
      meanDisclosedFields: privacyPresentations.length ? sum(privacyPresentations.map((item) => item.disclosedFields.length)) / privacyPresentations.length : null,
      invalidProofResults: input.oracleResults.filter((item) => item.verificationCode.startsWith("PRIVACY_") && item.verificationCode !== "PRIVACY_PROOF_VERIFIED").length,
    },
    fraudDecisionSupport: {
      assessments: input.fraudAssessments.length,
      riskLevels: countBy(input.fraudAssessments, (item) => item.riskLevel),
      meanScoreBps: input.fraudAssessments.length ? sum(input.fraudAssessments.map((item) => item.scoreBps)) / input.fraudAssessments.length : null,
      engineVersions: countBy(input.fraudAssessments, (item) => `${item.engineId}@${item.engineVersion}`),
      advisoryOnly: input.fraudAssessments.every((item) => item.advisory === true),
    },
    evidenceGovernance: {
      references: input.evidence.length,
      grants: input.evidenceGrants.length,
      grantState: countBy(input.evidenceGrants, grantState),
      accesses: input.evidenceAccess.length,
      grantBackedAccesses: input.evidenceAccess.filter((item) => Boolean(item.grantId)).length,
      accessPurpose: countBy(input.evidenceAccess, (item) => item.purpose),
    },
    financialOperations: {
      premiumReceipts: input.premiumPayments.length,
      premiumCollectedMinor: sum(input.premiumPayments.map((item) => item.amountMinor)),
      premiumReversedMinor: sum(input.premiumAdjustments.map((item) => item.amountMinor)),
      confirmedSettlements: confirmedSettlements.length,
      confirmedSettlementMinor: sum(confirmedSettlements.map((item) => item.amountMinor)),
      paidBenefits: paidBenefits.length,
      paidBenefitMinor: sum(paidBenefits.map((item) => item.amountMinor)),
      openLiabilityMinor: sum(input.liabilities.filter((item) => item.status !== "PAID").map((item) => item.amountMinor)),
    },
    interpretationBoundaries: [
      "Metrics reflect verified transaction records on the active consortium ledger and do not substitute for clinical adjudication.",
      "Automated risk scores serve strictly as triage prioritization aids; claim outcomes are finalized only by governed review transactions.",
      "Oracle consensus measures exact canonical verification agreement; unresolved or conflicting checks route automatically to panel review.",
      "Selective disclosure isolates undisclosed credential fields from shared ledger state while restricting claim payloads to authorized private collections.",
      "Latency figures reflect ledger commit timestamps observed under current network conditions.",
      "Aggregate totals reflect all active and historical claim records currently recorded on the ledger.",
    ],
  };
  const reproducibleBody = Object.fromEntries(Object.entries(body).filter(([key]) => key !== "generatedAt"));
  return { ...body, reproducibilityHash: createHash("sha256").update(canonical(reproducibleBody)).digest("hex") };
}
