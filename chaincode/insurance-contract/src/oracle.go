package insurance

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"strconv"
	"strings"
	"time"

	"github.com/hyperledger/fabric-contract-api-go/v2/contractapi"
)

const (
	oracleProtocolVersion  = "block-insure-oracle-v1"
	oracleMinimumAssignees = 1
	oracleMaximumAssignees = 9
)

var oracleVerificationCodes = map[string]bool{
	"VERIFIED":                     true,
	"SNAPSHOT_VERSION_MISMATCH":    true,
	"REGISTRY_ROOT_MISMATCH":       true,
	"RULES_VERSION_MISMATCH":       true,
	"MODEL_VERSION_MISMATCH":       true,
	"APPEAL_COMMITMENT_MISMATCH":   true,
	"RECORD_NOT_FOUND":             true,
	"RECORD_INVALID":               true,
	"AMOUNT_OUT_OF_RANGE":          true,
	"INCIDENT_DATE_MISMATCH":       true,
	"DESCRIPTION_MISMATCH":         true,
	"HOSPITAL_MISMATCH":            true,
	"PATIENT_MISMATCH":             true,
	"PRIVACY_PRESENTATION_MISSING": true,
	"PRIVACY_PROOF_INVALID":        true,
	"PRIVACY_PRESENTATION_EXPIRED": true,
	"PRIVACY_CREDENTIAL_INACTIVE":  true,
}

// Historical requests retain their fixed-code validator. The Fabric evaluator
// binds the full inference/context digest to the existing exact-result quorum.
func validateOracleRoutingCode(modelVersion, code string, verified bool) error {
	if code == "XGB_EVALUATOR_UNAVAILABLE" && !verified {
		return nil
	}
	if modelVersion == "fabric-xgb-synthetic-v1" {
		for _, prefix := range []string{"XGB_AUTO:", "XGB_REVIEW:"} {
			if strings.HasPrefix(code, prefix) {
				if err := validateHash("inference result digest", strings.TrimPrefix(code, prefix)); err != nil {
					return err
				}
				if verified != (prefix == "XGB_AUTO:") {
					return fmt.Errorf("verified disagrees with XGBoost routing code")
				}
				return nil
			}
		}
		if !verified && (code == "XGB_CONTEXT_OR_INFERENCE_UNAVAILABLE" || code == "XGB_EVALUATOR_UNAVAILABLE" || (oracleVerificationCodes[code] && code != "VERIFIED")) {
			return nil
		}
		return fmt.Errorf("unsupported XGBoost routing result")
	}
	if !oracleVerificationCodes[code] {
		return fmt.Errorf("verificationCode %s is not supported", code)
	}
	if verified != (code == "VERIFIED") {
		return fmt.Errorf("verified must be true exactly when verificationCode is VERIFIED")
	}
	return nil
}

func canonicalProtocolHash(domain string, values ...string) string {
	var canonical strings.Builder
	canonical.WriteString(domain)
	for _, value := range values {
		canonical.WriteByte('|')
		canonical.WriteString(strconv.Itoa(len(value)))
		canonical.WriteByte(':')
		canonical.WriteString(value)
	}
	digest := sha256.Sum256([]byte(canonical.String()))
	return hex.EncodeToString(digest[:])
}

func oracleQueryHash(claim *Claim, verification *HospitalVerification) string {
	return canonicalProtocolHash(
		oracleProtocolVersion+":query",
		claim.ID,
		strconv.Itoa(claim.Version),
		claim.PolicyID,
		claim.ClaimantID,
		claim.HospitalID,
		strconv.FormatInt(claim.AmountMinor, 10),
		claim.IncidentDate,
		strings.ToLower(claim.DescriptionHash),
		verification.ID,
		strconv.Itoa(verification.ClaimVersion),
		verification.AppealID,
		verification.HospitalIdentity,
		verification.Outcome,
		strings.ToLower(verification.ClinicalReferenceHash),
		strings.ToLower(verification.AttestationHash),
	)
}

func oracleResultDigest(request *OracleRequest, verified bool, verificationCode, recordHash string) string {
	values := []string{
		request.ID,
		request.ClaimID,
		request.QueryHash,
		strconv.Itoa(request.ClaimVersion),
		request.HospitalVerificationID,
		request.AppealID,
		strings.ToLower(request.AppealCommitmentHash),
		request.RegistrySnapshotID,
		strconv.Itoa(request.RegistryVersion),
		request.RegistryRootHash,
		request.RulesVersion,
		request.RulesHash,
		request.ModelVersion,
		request.ModelHash,
		request.PrivacyPresentationID,
		request.PrivacyPresentationHash,
		request.PrivacyProtocolVersion,
		strconv.FormatBool(verified),
		verificationCode,
		strings.ToLower(recordHash),
	}
	if request.ModelReleaseID != "" {
		values = append(values, request.ModelReleaseID)
	}
	return canonicalProtocolHash(oracleProtocolVersion+":result", values...)
}

func oracleCommitmentDigest(request *OracleRequest, verified bool, resultHash, salt string) string {
	return canonicalProtocolHash(
		oracleProtocolVersion+":commitment",
		request.ID,
		strconv.Itoa(request.ClaimVersion),
		strconv.Itoa(request.RegistryVersion),
		strconv.FormatBool(verified),
		strings.ToLower(resultHash),
		request.ModelVersion,
		request.ModelHash,
		strings.ToLower(salt),
	)
}

func requireOracleIdentity(ctx contractapi.TransactionContextInterface) (string, string, error) {
	identity, err := requireIdentity(ctx, "OracleMSP", "oracle")
	if err != nil {
		return "", "", err
	}
	subject, found, err := ctx.GetClientIdentity().GetAttributeValue("subjectId")
	if err != nil {
		return "", "", fmt.Errorf("read Oracle subjectId: %w", err)
	}
	subject = strings.TrimSpace(subject)
	if !found || !idPattern.MatchString(subject) {
		return "", "", fmt.Errorf("access denied: Oracle certificate requires a valid subjectId")
	}
	return identity, subject, nil
}

func parseOracleAssignments(raw string, requiredConfirmations int) ([]string, error) {
	var assignments []string
	if err := json.Unmarshal([]byte(raw), &assignments); err != nil {
		return nil, fmt.Errorf("assignedOracleIds must be a JSON string array")
	}
	if len(assignments) < oracleMinimumAssignees || len(assignments) > oracleMaximumAssignees {
		return nil, fmt.Errorf("assigned Oracle count must be between %d and %d", oracleMinimumAssignees, oracleMaximumAssignees)
	}
	if requiredConfirmations < 1 || requiredConfirmations > len(assignments) {
		return nil, fmt.Errorf("requiredConfirmations must be between 1 and the assigned Oracle count")
	}
	if requiredConfirmations <= len(assignments)/2 {
		return nil, fmt.Errorf("requiredConfirmations must be a strict majority of assigned Oracles")
	}
	seen := make(map[string]bool, len(assignments))
	for index, value := range assignments {
		value = strings.TrimSpace(value)
		if !idPattern.MatchString(value) {
			return nil, fmt.Errorf("assigned Oracle id %q is invalid", value)
		}
		if seen[value] {
			return nil, fmt.Errorf("assigned Oracle id %s is duplicated", value)
		}
		seen[value] = true
		assignments[index] = value
	}
	return assignments, nil
}

func parseOracleDeadlines(ctx contractapi.TransactionContextInterface, commitDeadline, revealDeadline string) (string, string, error) {
	commit, err := time.Parse(time.RFC3339, commitDeadline)
	if err != nil {
		return "", "", fmt.Errorf("commitDeadline must use RFC3339")
	}
	reveal, err := time.Parse(time.RFC3339, revealDeadline)
	if err != nil {
		return "", "", fmt.Errorf("revealDeadline must use RFC3339")
	}
	tx, err := ledgerNow(ctx)
	if err != nil {
		return "", "", fmt.Errorf("read transaction timestamp: %w", err)
	}
	if !commit.After(tx) {
		return "", "", fmt.Errorf("commitDeadline must be after the transaction time")
	}
	if !reveal.After(commit) {
		return "", "", fmt.Errorf("revealDeadline must be after commitDeadline")
	}
	return commit.UTC().Format(time.RFC3339), reveal.UTC().Format(time.RFC3339), nil
}

func containsOracleAssignment(assignments []string, subject string) bool {
	for _, assigned := range assignments {
		if assigned == subject {
			return true
		}
	}
	return false
}

// EvaluateOracleThreshold is a read-only, deterministic protocol primitive
// used by tests and Caliper to compare consensus configurations without
// creating ledger assets.
func (c *Contract) EvaluateOracleThreshold(ctx contractapi.TransactionContextInterface, responsesJSON string, requiredConfirmations int) (*OracleThresholdEvaluation, error) {
	var responses []*string
	if err := json.Unmarshal([]byte(responsesJSON), &responses); err != nil {
		return nil, fmt.Errorf("responses must be a JSON array of SHA-256 hashes or null")
	}
	if len(responses) < oracleMinimumAssignees || len(responses) > oracleMaximumAssignees {
		return nil, fmt.Errorf("response slots must be between %d and %d", oracleMinimumAssignees, oracleMaximumAssignees)
	}
	if requiredConfirmations < 1 || requiredConfirmations > len(responses) || requiredConfirmations <= len(responses)/2 {
		return nil, fmt.Errorf("requiredConfirmations must be a strict majority of response slots")
	}
	counts := make(map[string]int)
	responseCount := 0
	winner := ""
	matching := 0
	for _, response := range responses {
		if response == nil {
			continue
		}
		hash := strings.ToLower(strings.TrimSpace(*response))
		if err := validateHash("response hash", hash); err != nil {
			return nil, err
		}
		responseCount++
		counts[hash]++
		if counts[hash] > matching || (counts[hash] == matching && (winner == "" || hash < winner)) {
			winner = hash
			matching = counts[hash]
		}
	}
	status := "PENDING"
	if matching >= requiredConfirmations {
		status = "CONSENSUS"
	} else if responseCount == len(responses) {
		status = "CONFLICT"
	}
	return &OracleThresholdEvaluation{
		AssignedOracleCount: len(responses), RequiredConfirmations: requiredConfirmations,
		ResponseCount: responseCount, MatchingResponses: matching, WinningResultHash: winner, Status: status,
	}, nil
}

func oracleSubmissionID(requestID, oracleID string) string {
	return requestID + ":" + oracleID
}

func (c *Contract) PublishOracleRegistrySnapshot(
	ctx contractapi.TransactionContextInterface,
	id string,
	version int,
	rootHash, rulesVersion, rulesHash string,
	recordCount int,
) (*OracleRegistrySnapshot, error) {
	if usesMedicalApprovalCertificates(ctx) {
		return nil, fmt.Errorf("medical registry proposal requires a hospital scope")
	}
	return c.publishOracleRegistrySnapshot(ctx, id, "", version, rootHash, rulesVersion, rulesHash, recordCount)
}

func (c *Contract) publishOracleRegistrySnapshot(ctx contractapi.TransactionContextInterface, id, hospitalID string, version int, rootHash, rulesVersion, rulesHash string, recordCount int) (*OracleRegistrySnapshot, error) {
	publishedBy, err := requireIdentity(ctx, "InsurerMSP", "insurerAdmin")
	if err != nil {
		return nil, err
	}
	if version < 1 {
		return nil, fmt.Errorf("registry snapshot version must be positive")
	}
	if err := validateHash("rootHash", rootHash); err != nil {
		return nil, err
	}
	if !idPattern.MatchString(strings.TrimSpace(rulesVersion)) {
		return nil, fmt.Errorf("rulesVersion is invalid")
	}
	if err := validateHash("rulesHash", rulesHash); err != nil {
		return nil, err
	}
	if recordCount < 1 {
		return nil, fmt.Errorf("recordCount must be positive")
	}
	now, err := ledgerTimestamp(ctx)
	if err != nil {
		return nil, err
	}
	snapshot := &OracleRegistrySnapshot{
		AssetType: "oracleRegistrySnapshot", SchemaVersion: SchemaVersion, ID: id,
		Version: version, RootHash: strings.ToLower(rootHash), RulesVersion: strings.TrimSpace(rulesVersion),
		RulesHash: strings.ToLower(rulesHash), RecordCount: recordCount, PublishedBy: publishedBy, CreatedAt: now,
	}
	if hospitalID != "" {
		snapshot.HospitalID, snapshot.Status = hospitalID, "PROPOSED"
	}
	if err := putState(ctx, "oracleRegistrySnapshot", id, snapshot); err != nil {
		return nil, err
	}
	if err := emit(ctx, "OracleRegistrySnapshotPublished", snapshot); err != nil {
		return nil, err
	}
	return snapshot, nil
}

func (c *Contract) RequestOracleVerification(
	ctx contractapi.TransactionContextInterface,
	requestID, claimID, snapshotID, modelVersion, modelHash, assignedOracleIDsJSON string,
	requiredConfirmations int,
	commitDeadline, revealDeadline string,
) (*OracleRequest, error) {
	if _, err := requireIdentity(ctx, "InsurerMSP", "insurerAdmin"); err != nil {
		return nil, err
	}
	claim, err := c.ReadClaim(ctx, claimID)
	if err != nil {
		return nil, err
	}
	if claim.EpisodeID != "" && usesMedicalApprovalCertificates(ctx) {
		return nil, fmt.Errorf("medical claims require RequestOracleVerificationV2")
	}
	return c.requestOracleVerificationV1(ctx, requestID, claimID, snapshotID, modelVersion, modelHash, assignedOracleIDsJSON, requiredConfirmations, commitDeadline, revealDeadline)
}

func (c *Contract) requestOracleVerificationV1(
	ctx contractapi.TransactionContextInterface,
	requestID, claimID, snapshotID, modelVersion, modelHash, assignedOracleIDsJSON string,
	requiredConfirmations int,
	commitDeadline, revealDeadline string,
) (*OracleRequest, error) {
	if _, err := requireIdentity(ctx, "InsurerMSP", "insurerAdmin"); err != nil {
		return nil, err
	}
	claim, err := c.ReadClaim(ctx, claimID)
	if err != nil {
		return nil, err
	}
	invoiceFlow := claim.HospitalInvoiceID != ""
	if !invoiceFlow && claim.Status != "HOSPITAL_VERIFIED" && claim.Status != "APPEAL_SUBMITTED" {
		return nil, fmt.Errorf("claim %s is not ready for Oracle verification", claimID)
	}
	if !invoiceFlow && claim.HospitalVerificationID == "" {
		return nil, fmt.Errorf("claim %s requires a current verified hospital attestation", claimID)
	}
	var verification *HospitalVerification
	var medicalReleaseID string
	if claim.EpisodeID != "" {
		if usesMedicalApprovalCertificates(ctx) {
			release, err := c.activeMedicalRoutingRelease(ctx)
			if err != nil {
				return nil, err
			}
			if release.Status != "PROMOTED" || release.IntendedTask != "ROUTING" {
				return nil, fmt.Errorf("model release is held; prepare panel review")
			}
			if release.ModelVersion != modelVersion || !strings.EqualFold(release.ArtifactHash, modelHash) {
				return nil, fmt.Errorf("request must use the promoted medical routing release")
			}
			medicalReleaseID = release.ID
		} else if modelVersion != frozenMedicalModelVersion || !strings.EqualFold(modelHash, frozenMedicalModelHash) {
			return nil, fmt.Errorf("medical claims require the pinned frozen Fabric evaluator")
		}
		verification, err = c.bindMedicalOracle(ctx, claim, requestID)
	} else if invoiceFlow {
		verification, err = c.bindOracleInvoice(ctx, claim, requestID)
	} else {
		verification, err = c.ReadHospitalVerification(ctx, claim.HospitalVerificationID)
	}
	if err != nil {
		return nil, err
	}
	if (!invoiceFlow && verification.Outcome != "VERIFIED") || verification.ClaimID != claimID || verification.ClaimVersion != claim.Version {
		return nil, fmt.Errorf("claim %s requires a current verified hospital attestation", claimID)
	}
	appealID := ""
	appealHash := ""
	if claim.Status == "APPEAL_SUBMITTED" {
		if claim.CurrentAppealID == "" || verification.AppealID != claim.CurrentAppealID {
			return nil, fmt.Errorf("claim %s requires a hospital attestation bound to its active appeal", claimID)
		}
		appeal, readErr := c.ReadClaimAppeal(ctx, claim.CurrentAppealID)
		if readErr != nil {
			return nil, readErr
		}
		if (!invoiceFlow && (appeal.Status != "HOSPITAL_VERIFIED" || appeal.HospitalVerificationID != verification.ID)) || appeal.ClaimVersion != claim.Version {
			return nil, fmt.Errorf("appeal %s requires fresh hospital verification", appeal.ID)
		}
		if appeal.CommitmentHash == "" || appeal.CommitmentHash != appealCommitmentHash(appeal) {
			return nil, fmt.Errorf("appeal %s commitment is invalid", appeal.ID)
		}
		appealID = appeal.ID
		appealHash = appeal.CommitmentHash
		if invoiceFlow {
			appeal.HospitalVerificationID = verification.ID
			appeal.Status = "ORACLE_PENDING"
			if err := overwriteAsset(ctx, "claimAppeal", appeal.ID, appeal); err != nil {
				return nil, err
			}
		}
	} else if verification.AppealID != "" {
		return nil, fmt.Errorf("claim %s has an appeal-bound hospital attestation in its initial cycle", claimID)
	}
	snapshot, err := c.ReadOracleRegistrySnapshot(ctx, snapshotID)
	if err != nil {
		return nil, err
	}
	if usesMedicalApprovalCertificates(ctx) {
		if err := requireActiveMedicalSnapshot(ctx, claim, snapshot); err != nil {
			return nil, err
		}
	}
	if invoiceFlow && snapshot.RulesVersion != "hospital-invoice-rules-v2" {
		return nil, fmt.Errorf("invoice claims require a current Hospital registry using hospital-invoice-rules-v2")
	}
	if !idPattern.MatchString(strings.TrimSpace(modelVersion)) {
		return nil, fmt.Errorf("modelVersion is invalid")
	}
	if err := validateHash("modelHash", modelHash); err != nil {
		return nil, err
	}
	assignments, err := parseOracleAssignments(assignedOracleIDsJSON, requiredConfirmations)
	if err != nil {
		return nil, err
	}
	if claim.EpisodeID != "" && (len(assignments) != 3 || requiredConfirmations != 2) {
		return nil, fmt.Errorf("Fabric XGBoost requires exactly three Oracles and two matching results")
	}
	if modelVersion == "fabric-xgb-synthetic-v1" {
		if _, err := c.requireXGBoostEvidence(ctx, claim); err != nil {
			return nil, err
		}
	}
	commitDeadline, revealDeadline, err = parseOracleDeadlines(ctx, commitDeadline, revealDeadline)
	if err != nil {
		return nil, err
	}
	now, err := ledgerTimestamp(ctx)
	if err != nil {
		return nil, err
	}
	privacyPresentationID := ""
	privacyPresentationHash := ""
	privacyProtocol := ""
	if claim.PrivacyPresentationID != "" {
		presentation, presentationErr := c.ReadSelectiveDisclosurePresentation(ctx, claim.PrivacyPresentationID)
		if presentationErr != nil {
			return nil, presentationErr
		}
		expiry, parseErr := time.Parse(time.RFC3339, presentation.ExpiresAt)
		requestTime, requestTimeErr := time.Parse(time.RFC3339Nano, now)
		if parseErr != nil || requestTimeErr != nil || !expiry.After(requestTime) {
			return nil, fmt.Errorf("privacy presentation %s is expired", presentation.ID)
		}
		if presentation.Status != "VERIFIED" || presentation.ClaimID != claim.ID || presentation.ClaimVersion != claim.Version {
			return nil, fmt.Errorf("privacy presentation %s is stale for claim %s", presentation.ID, claim.ID)
		}
		if err := c.validatePresentationCredentials(ctx, presentation, requestTime); err != nil {
			return nil, err
		}
		privacyPresentationID = presentation.ID
		privacyPresentationHash = presentation.PresentationHash
		privacyProtocol = presentation.ProtocolVersion
	}
	request := &OracleRequest{
		AssetType: "oracleRequest", SchemaVersion: SchemaVersion, ID: requestID,
		ClaimID: claimID, ClaimVersion: claim.Version, HospitalVerificationID: verification.ID,
		AppealID: appealID, AppealCommitmentHash: appealHash,
		PrivacyPresentationID: privacyPresentationID, PrivacyPresentationHash: privacyPresentationHash,
		PrivacyProtocolVersion: privacyProtocol,
		QueryHash:              oracleQueryHash(claim, verification), RegistrySnapshotID: snapshot.ID,
		RegistryVersion: snapshot.Version, RegistryRootHash: snapshot.RootHash,
		RulesVersion: snapshot.RulesVersion, RulesHash: snapshot.RulesHash,
		ModelVersion: strings.TrimSpace(modelVersion), ModelHash: strings.ToLower(modelHash), ModelReleaseID: medicalReleaseID,
		AssignedOracleIDs: assignments, RequiredConfirmations: requiredConfirmations,
		ExpectedResponses: len(assignments), Status: "PENDING", CommitDeadline: commitDeadline,
		RevealDeadline: revealDeadline, RequestedAt: now,
	}
	if medicalReleaseID != "" {
		request.AuditPeriodID, err = c.medicalAuditPeriodForRequest(ctx, claim, now)
		if err != nil {
			return nil, err
		}
	}
	if err := putState(ctx, "oracleRequest", requestID, request); err != nil {
		return nil, err
	}
	claim.CurrentOracleRequestID = requestID
	claim.OracleOutcome = "PENDING"
	claim.OracleResultHash = ""
	claim.Status = "ORACLE_PENDING"
	claim.UpdatedAt = now
	if err := overwriteAsset(ctx, "claim", claim.ID, claim); err != nil {
		return nil, err
	}
	if err := emit(ctx, "OracleVerificationRequested", request); err != nil {
		return nil, err
	}
	return request, nil
}

func (c *Contract) SubmitOracleCommitment(ctx contractapi.TransactionContextInterface, requestID, commitmentHash string) (*OracleCommitment, error) {
	oracleIdentity, oracleID, err := requireOracleIdentity(ctx)
	if err != nil {
		return nil, err
	}
	if err := validateHash("commitmentHash", commitmentHash); err != nil {
		return nil, err
	}
	request, err := c.ReadOracleRequest(ctx, requestID)
	if err != nil {
		return nil, err
	}
	if request.ProtocolVersion == "v2" {
		return nil, fmt.Errorf("use the Oracle v2 commitment transaction")
	}
	if err := c.requireUsableMedicalRelease(ctx, request); err != nil {
		return nil, err
	}
	if request.Status != "PENDING" {
		return nil, fmt.Errorf("Oracle request %s is already finalized", requestID)
	}
	if !containsOracleAssignment(request.AssignedOracleIDs, oracleID) {
		return nil, fmt.Errorf("Oracle %s is not assigned to request %s", oracleID, requestID)
	}
	claim, err := c.ReadClaim(ctx, request.ClaimID)
	if err != nil {
		return nil, err
	}
	if claim.Status != "ORACLE_PENDING" || claim.Version != request.ClaimVersion || claim.CurrentOracleRequestID != request.ID {
		return nil, fmt.Errorf("Oracle request %s is stale for claim %s", requestID, claim.ID)
	}
	txTime, err := ledgerNow(ctx)
	if err != nil {
		return nil, fmt.Errorf("read transaction timestamp: %w", err)
	}
	deadline, _ := time.Parse(time.RFC3339, request.CommitDeadline)
	// As in v2, the first reveal ends the commit phase regardless of clock tolerance.
	if txTime.After(deadline) || request.RevealCount > 0 {
		return nil, fmt.Errorf("Oracle request %s commit phase has ended", requestID)
	}
	now, err := ledgerTimestamp(ctx)
	if err != nil {
		return nil, err
	}
	commitment := &OracleCommitment{
		AssetType: "oracleCommitment", SchemaVersion: SchemaVersion, ID: oracleSubmissionID(requestID, oracleID),
		RequestID: requestID, ClaimID: request.ClaimID, ClaimVersion: request.ClaimVersion,
		OracleID: oracleID, OracleIdentity: oracleIdentity, CommitmentHash: strings.ToLower(commitmentHash), CreatedAt: now,
	}
	if err := putState(ctx, "oracleCommitment", commitment.ID, commitment); err != nil {
		return nil, err
	}
	request.CommitmentCount++
	if err := overwriteAsset(ctx, "oracleRequest", request.ID, request); err != nil {
		return nil, err
	}
	if err := emit(ctx, "OracleCommitmentSubmitted", commitment); err != nil {
		return nil, err
	}
	return commitment, nil
}

func (c *Contract) RevealOracleResult(
	ctx contractapi.TransactionContextInterface,
	requestID string,
	verified bool,
	verificationCode, recordHash, resultHash string,
	claimVersion, registryVersion int,
	modelVersion, modelHash, salt string,
) (*OracleResult, error) {
	oracleIdentity, oracleID, err := requireOracleIdentity(ctx)
	if err != nil {
		return nil, err
	}
	request, err := c.ReadOracleRequest(ctx, requestID)
	if err != nil {
		return nil, err
	}
	if request.ProtocolVersion == "v2" {
		return nil, fmt.Errorf("use the Oracle v2 reveal transaction")
	}
	if err := c.requireUsableMedicalRelease(ctx, request); err != nil {
		return nil, err
	}
	if request.Status != "PENDING" {
		return nil, fmt.Errorf("Oracle request %s is already finalized", requestID)
	}
	if !containsOracleAssignment(request.AssignedOracleIDs, oracleID) {
		return nil, fmt.Errorf("Oracle %s is not assigned to request %s", oracleID, requestID)
	}
	claim, err := c.ReadClaim(ctx, request.ClaimID)
	if err != nil {
		return nil, err
	}
	if claim.Status != "ORACLE_PENDING" || claim.Version != request.ClaimVersion || claim.CurrentOracleRequestID != request.ID {
		return nil, fmt.Errorf("Oracle request %s is stale for claim %s", requestID, claim.ID)
	}
	if claimVersion != request.ClaimVersion {
		return nil, fmt.Errorf("claim version mismatch")
	}
	if registryVersion != request.RegistryVersion {
		return nil, fmt.Errorf("registry version mismatch")
	}
	if modelVersion != request.ModelVersion || strings.ToLower(modelHash) != request.ModelHash {
		return nil, fmt.Errorf("model version mismatch")
	}
	verificationCode = strings.ToUpper(strings.TrimSpace(verificationCode))
	if err := validateOracleRoutingCode(request.ModelVersion, verificationCode, verified); err != nil {
		return nil, err
	}
	for _, field := range []struct {
		name  string
		value string
	}{
		{name: "recordHash", value: recordHash},
		{name: "resultHash", value: resultHash},
		{name: "modelHash", value: modelHash},
		{name: "salt", value: salt},
	} {
		if err := validateHash(field.name, field.value); err != nil {
			return nil, err
		}
	}
	txTime, err := ledgerNow(ctx)
	if err != nil {
		return nil, fmt.Errorf("read transaction timestamp: %w", err)
	}
	commitDeadline, _ := time.Parse(time.RFC3339, request.CommitDeadline)
	revealDeadline, _ := time.Parse(time.RFC3339, request.RevealDeadline)
	if request.CommitmentCount < request.ExpectedResponses && !txTime.After(commitDeadline) {
		return nil, fmt.Errorf("Oracle request %s reveal phase has not started", requestID)
	}
	if txTime.After(revealDeadline) {
		return nil, fmt.Errorf("Oracle request %s reveal phase has ended", requestID)
	}
	if verified && request.RulesVersion == "hospital-invoice-rules-v2" {
		if claim.EpisodeID != "" {
			if _, err := currentMedicalHead(ctx, claim); err != nil {
				return nil, err
			}
		} else {
			invoice, err := c.ReadHospitalInvoice(ctx, claim.HospitalInvoiceID)
			if err != nil {
				return nil, err
			}
			if invoice.Status != "FINALIZED" || invoice.PatientReferenceHash != patientSubjectHash(claim.ClaimantID) {
				return nil, fmt.Errorf("hospital invoice %s is no longer valid for a positive Oracle result", invoice.ID)
			}
		}
	}
	if verified && request.PrivacyPresentationID != "" {
		presentation, err := c.ReadSelectiveDisclosurePresentation(ctx, request.PrivacyPresentationID)
		if err != nil {
			return nil, err
		}
		if err := c.validatePresentationCredentials(ctx, presentation, txTime); err != nil {
			return nil, err
		}
	}
	commitment, err := c.ReadOracleCommitment(ctx, oracleSubmissionID(requestID, oracleID))
	if err != nil {
		return nil, fmt.Errorf("Oracle %s must commit before revealing: %w", oracleID, err)
	}
	expectedResultHash := oracleResultDigest(request, verified, verificationCode, recordHash)
	if strings.ToLower(resultHash) != expectedResultHash {
		return nil, fmt.Errorf("resultHash does not match the canonical Oracle result")
	}
	expectedCommitment := oracleCommitmentDigest(request, verified, expectedResultHash, salt)
	if commitment.CommitmentHash != expectedCommitment {
		return nil, fmt.Errorf("Oracle reveal does not match its commitment")
	}
	now, err := ledgerTimestamp(ctx)
	if err != nil {
		return nil, err
	}
	result := &OracleResult{
		AssetType: "oracleResult", SchemaVersion: SchemaVersion, ID: oracleSubmissionID(requestID, oracleID),
		RequestID: requestID, ClaimID: request.ClaimID, ClaimVersion: claimVersion,
		RegistryVersion: registryVersion, ModelVersion: modelVersion, OracleID: oracleID,
		OracleIdentity: oracleIdentity, Verified: verified, VerificationCode: verificationCode,
		RecordHash: strings.ToLower(recordHash), ResultHash: expectedResultHash,
		PrivacyPresentationID: request.PrivacyPresentationID, PrivacyPresentationHash: request.PrivacyPresentationHash,
		CreatedAt: now,
	}
	if err := putState(ctx, "oracleResult", result.ID, result); err != nil {
		return nil, err
	}
	request.RevealCount++
	// Fabric range queries do not guarantee that an asset written earlier in the
	// same simulation is visible. Count this reveal explicitly and read each
	// other assigned Oracle's deterministic result key from world state.
	matching := 1
	for _, assignedOracleID := range request.AssignedOracleIDs {
		if assignedOracleID == oracleID {
			continue
		}
		otherKey, keyErr := stateKey(ctx, "oracleResult", oracleSubmissionID(request.ID, assignedOracleID))
		if keyErr != nil {
			return nil, keyErr
		}
		otherPayload, stateErr := ctx.GetStub().GetState(otherKey)
		if stateErr != nil {
			return nil, fmt.Errorf("read Oracle result %s: %w", assignedOracleID, stateErr)
		}
		if otherPayload == nil {
			continue
		}
		var otherResult OracleResult
		if decodeErr := json.Unmarshal(otherPayload, &otherResult); decodeErr != nil {
			return nil, fmt.Errorf("decode Oracle result %s: %w", assignedOracleID, decodeErr)
		}
		if otherResult.RequestID == request.ID && otherResult.ResultHash == expectedResultHash {
			matching++
		}
	}
	finalized := false
	if matching >= request.RequiredConfirmations {
		finalized = true
		if verified {
			err = c.finalizeOracleRequest(ctx, request, claim, true, expectedResultHash, "EXACT_CONSENSUS", now)
		} else {
			err = c.finalizeOracleRequest(ctx, request, claim, false, expectedResultHash, "NEGATIVE_RESULT", now)
		}
	} else if request.RevealCount >= request.ExpectedResponses {
		finalized = true
		err = c.finalizeOracleRequest(ctx, request, claim, false, "", "CONFLICT", now)
	} else {
		err = overwriteAsset(ctx, "oracleRequest", request.ID, request)
	}
	if err != nil {
		return nil, err
	}
	eventName := "OracleResultRevealed"
	eventPayload := any(result)
	if finalized {
		// Fabric retains one chaincode event per transaction. The final reveal is
		// already persisted as an OracleResult asset, so emit the terminal request
		// event that downstream projections need to observe.
		eventName = "OracleRequestFinalized"
		eventPayload = request
	}
	if err := emit(ctx, eventName, eventPayload); err != nil {
		return nil, err
	}
	return result, nil
}

func (c *Contract) finalizeOracleRequest(ctx contractapi.TransactionContextInterface, request *OracleRequest, claim *Claim, verified bool, resultHash, code, now string) error {
	request.VerifiedResult = verified
	request.ResultHash = resultHash
	request.FinalizationCode = code
	request.FinalizedAt = now
	claim.OracleResultHash = resultHash
	claim.OracleOutcome = code
	claim.UpdatedAt = now
	if verified {
		request.Status = "CONSENSUS"
		claim.Status = "APPROVED"
		if claim.EpisodeID != "" && (claim.CurrentAppealID != "" || claim.MedicalSupplementHash != "" ||
			(usesMedicalApprovalCertificates(ctx) && requiresMedicalPanel(claim))) {
			claim.Status = "MEDICAL_REVIEW_REQUIRED"
		} else if claim.CurrentAppealID != "" {
			appeal, err := c.ReadClaimAppeal(ctx, claim.CurrentAppealID)
			if err != nil {
				return err
			}
			if appeal.Status == "HOSPITAL_VERIFIED" || appeal.Status == "ORACLE_PENDING" {
				appeal.Status = "OVERTURNED"
				appeal.ResolvedAt = now
				if err := overwriteAsset(ctx, "claimAppeal", appeal.ID, appeal); err != nil {
					return err
				}
			}
		}
	} else {
		request.Status = "FAILED"
		claim.Status = "ORACLE_FAILED"
	}
	if request.PolicyVersion == oracleV3Policy && claim.Status != "APPROVED" {
		if err := routeMedicalV3Panel(ctx, claim, now); err != nil {
			return err
		}
	}
	if usesMedicalApprovalCertificates(ctx) && claim.Status == "APPROVED" && request.AuditPeriodID != "" {
		claim.Status = "MEDICAL_AUDIT_PENDING"
	}
	if usesMedicalApprovalCertificates(ctx) && claim.EpisodeID != "" && claim.Status == "APPROVED" {
		if err := c.recordMedicalApproval(ctx, claim, request, nil); err != nil {
			return err
		}
	}
	if err := overwriteAsset(ctx, "oracleRequest", request.ID, request); err != nil {
		return err
	}
	if err := overwriteAsset(ctx, "claim", claim.ID, claim); err != nil {
		return err
	}
	return nil
}

func (c *Contract) FinalizeOracleTimeout(ctx contractapi.TransactionContextInterface, requestID string) (*OracleRequest, error) {
	request, err := c.ReadOracleRequest(ctx, requestID)
	if err != nil {
		return nil, err
	}
	claim, err := c.ReadClaim(ctx, request.ClaimID)
	if err != nil {
		return nil, err
	}
	var assigned []string
	if claim.EpisodeID != "" {
		if claim.CurrentReviewID != "" {
			review, err := c.ReadClaimReview(ctx, claim.CurrentReviewID)
			if err != nil {
				return nil, err
			}
			if review.MedicalVersion == claim.Version {
				assigned = review.AssignedAuditorIDs
			}
		}
		if err := requireEligibleClaimDeadlineActor(ctx, claim, assigned); err != nil {
			return nil, err
		}
	} else if _, err := requireIdentity(ctx, "InsurerMSP", "insurerAdmin"); err != nil {
		return nil, err
	}
	waiting := request.PolicyVersion == oracleV3Policy && request.EvidenceRound == 2 && request.Status == medicalWaitingPayment
	if request.Status != "PENDING" && !waiting {
		return request, nil
	}
	txTime, err := ledgerNow(ctx)
	if err != nil {
		return nil, fmt.Errorf("read transaction timestamp: %w", err)
	}
	revealDeadline, parseErr := time.Parse(time.RFC3339Nano, request.RevealDeadline)
	if request.PolicyVersion == oracleV3Policy && parseErr != nil {
		return nil, fmt.Errorf("invalid Oracle v3 deadline")
	}
	if !txTime.After(revealDeadline) {
		return nil, fmt.Errorf("Oracle request %s has not timed out", requestID)
	}
	expectedStatus := "ORACLE_PENDING"
	if waiting {
		expectedStatus = "REQUEST_EVIDENCE"
	}
	if claim.Status != expectedStatus || claim.Version != request.ClaimVersion || claim.CurrentOracleRequestID != request.ID {
		return nil, fmt.Errorf("Oracle request %s is stale for claim %s", requestID, claim.ID)
	}
	now, err := ledgerTimestamp(ctx)
	if err != nil {
		return nil, err
	}
	if err := c.finalizeOracleRequest(ctx, request, claim, false, "", "TIMEOUT", now); err != nil {
		return nil, err
	}
	if err := emit(ctx, "OracleRequestFinalized", request); err != nil {
		return nil, err
	}
	return request, nil
}

func (c *Contract) RouteOracleFailureToReview(
	ctx contractapi.TransactionContextInterface,
	requestID, reviewID, assignedAuditorIDsJSON string,
	approvalThreshold, rejectionThreshold int,
	deadline string,
) (*ClaimReview, error) {
	if _, err := requireIdentity(ctx, "InsurerMSP", "insurerAdmin"); err != nil {
		return nil, err
	}
	request, err := c.ReadOracleRequest(ctx, requestID)
	if err != nil {
		return nil, err
	}
	if request.Status != "FAILED" || request.FinalizationCode == "" {
		return nil, fmt.Errorf("Oracle request %s is not a finalized failure", requestID)
	}
	claim, err := c.ReadClaim(ctx, request.ClaimID)
	if err != nil {
		return nil, err
	}
	if claim.Status != "ORACLE_FAILED" || claim.Version != request.ClaimVersion || claim.CurrentOracleRequestID != request.ID {
		return nil, fmt.Errorf("Oracle request %s is not the claim's current failed request", requestID)
	}
	if claim.EpisodeID != "" {
		return nil, fmt.Errorf("use the medical preparation and evidence readiness workflow")
	}
	appealID := ""
	kind := "INITIAL"
	if claim.CurrentAppealID != "" {
		appeal, readErr := c.ReadClaimAppeal(ctx, claim.CurrentAppealID)
		if readErr != nil {
			return nil, readErr
		}
		if appeal.Status == "HOSPITAL_VERIFIED" || appeal.Status == "ORACLE_PENDING" {
			appealID = appeal.ID
			kind = "APPEAL"
		}
	}
	review, err := c.openReview(ctx, claim, reviewID, appealID, kind, assignedAuditorIDsJSON, approvalThreshold, rejectionThreshold, deadline)
	if err != nil {
		return nil, err
	}
	if appealID != "" {
		appeal, readErr := c.ReadClaimAppeal(ctx, appealID)
		if readErr != nil {
			return nil, readErr
		}
		appeal.Status = "UNDER_REVIEW"
		appeal.ReviewID = review.ID
		if err := overwriteAsset(ctx, "claimAppeal", appeal.ID, appeal); err != nil {
			return nil, err
		}
	}
	return review, nil
}

func (c *Contract) ReadOracleRegistrySnapshot(ctx contractapi.TransactionContextInterface, id string) (*OracleRegistrySnapshot, error) {
	return getState[OracleRegistrySnapshot](ctx, "oracleRegistrySnapshot", id)
}

func (c *Contract) ReadOracleRequest(ctx contractapi.TransactionContextInterface, id string) (*OracleRequest, error) {
	return getState[OracleRequest](ctx, "oracleRequest", id)
}

func (c *Contract) ReadOracleCommitment(ctx contractapi.TransactionContextInterface, id string) (*OracleCommitment, error) {
	return getState[OracleCommitment](ctx, "oracleCommitment", id)
}

func (c *Contract) ReadOracleResult(ctx contractapi.TransactionContextInterface, id string) (*OracleResult, error) {
	return getState[OracleResult](ctx, "oracleResult", id)
}

func (c *Contract) GetOracleRequestHistory(ctx contractapi.TransactionContextInterface, id string) ([]OracleRequestHistoryRecord, error) {
	key, err := stateKey(ctx, "oracleRequest", id)
	if err != nil {
		return nil, err
	}
	iterator, err := ctx.GetStub().GetHistoryForKey(key)
	if err != nil {
		return nil, fmt.Errorf("read Oracle request history: %w", err)
	}
	defer iterator.Close()
	history := make([]OracleRequestHistoryRecord, 0)
	for iterator.HasNext() {
		entry, err := iterator.Next()
		if err != nil {
			return nil, fmt.Errorf("iterate Oracle request history: %w", err)
		}
		record := OracleRequestHistoryRecord{
			TxID: entry.TxId, Timestamp: entry.Timestamp.AsTime().UTC().Format(time.RFC3339Nano), IsDelete: entry.IsDelete,
		}
		if !entry.IsDelete {
			var value OracleRequest
			if err := json.Unmarshal(entry.Value, &value); err != nil {
				return nil, fmt.Errorf("decode Oracle request history: %w", err)
			}
			record.Value = &value
		}
		history = append(history, record)
	}
	return history, nil
}
