package insurance

import (
	"encoding/json"
	"fmt"
	"slices"
	"strings"
	"time"

	"github.com/hyperledger/fabric-contract-api-go/v2/contractapi"
)

const oracleV3Policy = "verify-before-pay-v3"
const medicalSequenceFiveScratchChannel = "insurance-scratch-seq5"
const medicalModelE4 = "fabric-ebm-synthetic-e4"
const medicalE4Identity = "51695fae7d7f026a3c096f35217c1037a041d368b126fd8181b060bc13f68e83"
const medicalE4Threshold = 170731707
const medicalWaitingPayment = "WAITING_PAYMENT"

type oracleV3Vector struct {
	Schema         string                  `json:"schema"`
	ClaimID        string                  `json:"claimId"`
	ClaimVersion   int                     `json:"claimVersion"`
	ManifestHash   string                  `json:"manifestHash"`
	PolicyVersion  string                  `json:"policyVersion"`
	Facts          map[string]OracleV2Fact `json:"facts"`
	TariffBand     string                  `json:"tariffBand"`
	ReceiptCheck   string                  `json:"receiptCheck"`
	EvidenceRound  int                     `json:"evidenceRound"`
	RiskScoreUnits int64                   `json:"riskScoreUnits"`
	ThresholdUnits int64                   `json:"thresholdUnits"`
	ConformalSet   int                     `json:"conformalSet"`
	OODFlag        int                     `json:"oodFlag"`
	Bundles        []oracleV3Proof         `json:"bundles"`
}

func parseOracleV3Canonical(encoded string, destination any) error {
	if len(encoded) > 64*1024 {
		return fmt.Errorf("Oracle v3 evidence exceeds its byte limit")
	}
	if _, err := oracleV2ParseJSON([]byte(encoded)); err != nil {
		return err
	}
	decoder := json.NewDecoder(strings.NewReader(encoded))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(destination); err != nil {
		return err
	}
	canonical, err := oracleV2Canonical(destination)
	if err != nil || canonical != encoded {
		return fmt.Errorf("noncanonical Oracle v3 evidence encoding")
	}
	return nil
}

func parseOracleV3Vector(encoded string, claim *Claim, request *OracleRequest) (*oracleV3Vector, error) {
	var vector oracleV3Vector
	if err := parseOracleV3Canonical(encoded, &vector); err != nil {
		return nil, err
	}
	if request.PredicateVersion != 0 && request.PredicateVersion != oracleV3PredicateVersion {
		return nil, fmt.Errorf("unsupported Oracle v3 predicate version")
	}
	if vector.Schema != "fact-vector-v3" || vector.ClaimID != claim.ID || vector.ClaimVersion != claim.Version ||
		vector.ManifestHash != request.ManifestHash || vector.PolicyVersion != oracleV3Policy || vector.EvidenceRound != request.EvidenceRound ||
		(vector.EvidenceRound != 1 && vector.EvidenceRound != 2) || request.ThresholdUnits != medicalE4Threshold ||
		vector.ThresholdUnits != request.ThresholdUnits || vector.RiskScoreUnits < 0 || vector.RiskScoreUnits > 1_000_000_000 ||
		vector.ConformalSet < 0 || vector.ConformalSet > 3 || (vector.OODFlag != 0 && vector.OODFlag != 1) ||
		!slices.Contains([]string{"BELOW", "IN", "ABOVE", "FAR_ABOVE"}, vector.TariffBand) ||
		!slices.Contains([]string{"MATCH", "MISMATCH", "ABSENT"}, vector.ReceiptCheck) ||
		len(vector.Facts) != len(oracleV2RequiredFacts)+1 || vector.Bundles == nil || len(vector.Bundles) > 16 {
		return nil, fmt.Errorf("Oracle v3 vector does not match its request or schema")
	}
	for name, fact := range vector.Facts {
		if name != "paymentOccurred" && !slices.Contains(oracleV2RequiredFacts, name) ||
			!slices.Contains([]string{"PASS", "CONTRADICTED", "INSUFFICIENT", "UNVERIFIABLE"}, fact.Status) ||
			fact.Evidence == nil || len(fact.Evidence) > 8 || fact.Status == "PASS" && len(fact.Evidence) != 1 {
			return nil, fmt.Errorf("invalid Oracle v3 fact")
		}
		for i, id := range fact.Evidence {
			if !oracleV2Identifier.MatchString(id) || i > 0 && id <= fact.Evidence[i-1] {
				return nil, fmt.Errorf("noncanonical Oracle v3 evidence reference")
			}
		}
		if fact.Integrity != "" &&
			!(fact.Status == "CONTRADICTED" && ((name == "licenceActiveOnServiceDate" && fact.Integrity == "INACTIVE_LICENCE") ||
				(name == "serviceAccredited" && fact.Integrity == "UNACCREDITED_SERVICE"))) {
			return nil, fmt.Errorf("invalid authenticated integrity assertion")
		}
	}
	for i, proof := range vector.Bundles {
		id := proof.Envelope.RecordID
		if !oracleV2Identifier.MatchString(id) || i > 0 && id <= vector.Bundles[i-1].Envelope.RecordID {
			return nil, fmt.Errorf("noncanonical Oracle v3 proof ordering")
		}
		if len(proof.Payload) > 0 {
			if request.PredicateVersion == 0 {
				return nil, fmt.Errorf("historical Oracle v3 requests use envelope-only bundles")
			}
			if _, err := decodeOracleV3PublicPredicate(proof.Payload); err != nil {
				return nil, err
			}
		}
	}
	return &vector, nil
}

func (c *Contract) deriveOracleV3Decision(ctx contractapi.TransactionContextInterface, claim *Claim, request *OracleRequest, vector *oracleV3Vector) (string, error) {
	proofs := map[string]oracleV3VerifiedProof{}
	for _, bundle := range vector.Bundles {
		if verified, ok := c.authenticateOracleV3Proof(ctx, claim, request, bundle); ok {
			proofs[bundle.Envelope.RecordID] = verified
		}
	}
	if request.PredicateVersion == oracleV3PredicateVersion {
		ok, err := oracleV3PredicatesAgree(ctx, claim, request, vector, proofs)
		if err != nil {
			return "", err
		}
		if !ok {
			return oracleV3PredicateMismatch, nil
		}
	}
	validFact := func(name string) (string, bool) {
		fact := vector.Facts[name]
		if len(fact.Evidence) != 1 {
			return "", false
		}
		id := fact.Evidence[0]
		return id, verifyOracleV3Binding(ctx, name, claim, proofs[id]) &&
			oracleV3Origins(id, proofs, map[string]bool{}, map[string]uint8{})
	}
	for _, name := range oracleV2RequiredFacts {
		if _, yes := validFact(name); yes && vector.Facts[name].Integrity != "" {
			return "INTEGRITY_FAIL", nil
		}
	}
	invoice, _ := validFact("invoiceIssued")
	required := make([]string, 0, len(oracleV2RequiredFacts))
	for _, name := range oracleV2RequiredFacts {
		id, verified := validFact(name)
		if !verified || vector.Facts[name].Status != "PASS" {
			return "PANEL_REVIEW", nil
		}
		switch name {
		case "receiptConsistent":
			if !slices.Contains(proofs[id].bundle.Envelope.DerivedFrom, invoice) {
				return "PANEL_REVIEW", nil
			}
		case "invoiceIssued":
		default:
			if !oracleV3Independent(id, invoice, proofs) {
				return "PANEL_REVIEW", nil
			}
		}
		required = append(required, id)
	}
	if (vector.TariffBand != "BELOW" && vector.TariffBand != "IN") || vector.ReceiptCheck != "MATCH" ||
		vector.RiskScoreUnits >= request.ThresholdUnits || vector.OODFlag != 0 || vector.ConformalSet == 2 {
		return "PANEL_REVIEW", nil
	}
	payment, verified := validFact("paymentOccurred")
	if verified && vector.Facts["paymentOccurred"].Status == "PASS" {
		independent := true
		for _, reference := range required {
			independent = independent && oracleV3Independent(payment, reference, proofs)
		}
		if independent {
			return "AUTO_APPROVE", nil
		}
	}
	if request.EvidenceRound == 1 {
		return "REQUEST_EVIDENCE", nil
	}
	return "PANEL_REVIEW", nil
}

func oracleV3Commitment(channel, requestID string, claimVersion int, subject, vectorHash, decision, salt string) (string, error) {
	if !oracleV2Identifier.MatchString(channel) || !oracleV2Identifier.MatchString(requestID) || !oracleV2Identifier.MatchString(subject) ||
		claimVersion < 1 || !oracleV2Hash.MatchString(vectorHash) || !oracleV2Hash.MatchString(salt) ||
		!slices.Contains([]string{"AUTO_APPROVE", "REQUEST_EVIDENCE", "PANEL_REVIEW", "INTEGRITY_FAIL"}, decision) {
		return "", fmt.Errorf("invalid Oracle v3 commitment binding")
	}
	return oracleV2Digest("oracle-v3:commit", []any{channel, requestID, claimVersion, subject, vectorHash, decision, salt})
}

func medicalV3Manifest(hospital string, now time.Time, ctx contractapi.TransactionContextInterface) (*OracleV2Manifest, string, error) {
	manifest := &OracleV2Manifest{Schema: oracleV3ManifestSchema, RequestedAt: now.Format(time.RFC3339Nano), Pins: []SourceFeedPin{}}
	for _, kind := range []string{"HOSPITAL_HIS", "REGULATOR", "CLAIMANT_RECEIPT"} {
		feed, err := currentOracleV3Feed(ctx, kind, hospital, now)
		if err != nil {
			return nil, "", err
		}
		manifest.Pins = append(manifest.Pins, feed.SourceFeedPin)
	}
	slices.SortFunc(manifest.Pins, func(a, b SourceFeedPin) int { return strings.Compare(a.IssuerID, b.IssuerID) })
	hash, err := oracleV2Digest("oracle-v3:manifest", manifest)
	return manifest, hash, err
}

func currentOracleV3Feed(ctx contractapi.TransactionContextInterface, kind, hospital string, now time.Time) (*SourceFeed, error) {
	pointer, err := getState[SourceIssuer](ctx, "sourceAuthority", sourceScope(kind, hospital))
	if err != nil {
		return nil, fmt.Errorf("Oracle v3 %s authority unavailable", kind)
	}
	issuer, err := new(Contract).ReadSourceIssuer(ctx, pointer.IssuerID, pointer.KeyVersion)
	if err != nil || issuer.Kind != kind || !activeSourceIssuer(issuer, now) {
		return nil, fmt.Errorf("Oracle v3 %s authority is inactive", kind)
	}
	feed, err := getState[SourceFeed](ctx, oracleV3LatestFeed, issuer.IssuerID)
	if err != nil || feed.KeyVersion != issuer.KeyVersion {
		return nil, fmt.Errorf("Oracle v3 %s feed unavailable", kind)
	}
	anchored, err := time.Parse(time.RFC3339Nano, feed.AnchoredAt)
	if err != nil || anchored.After(now) {
		return nil, fmt.Errorf("Oracle v3 %s feed is not effective", kind)
	}
	return feed, nil
}

func (c *Contract) openMedicalEvidenceRound(ctx contractapi.TransactionContextInterface, claim *Claim, request *OracleRequest, hash, code, at string) error {
	if request.PolicyVersion != oracleV3Policy || request.EvidenceRound != 1 ||
		request.EvidenceWindowSeconds < 1 || request.Status != "PENDING" || claim.CurrentOracleRequestID != request.ID {
		return fmt.Errorf("only the current first-round request can ask for evidence")
	}
	now, err := time.Parse(time.RFC3339Nano, at)
	if err != nil {
		return err
	}
	request.Status, request.VerifiedResult, request.ResultHash, request.FinalizationCode, request.FinalizedAt =
		"CONSENSUS", false, hash, code, at
	child := *request
	childID, err := oracleV2Digest("oracle-v3:evidence-request", []any{request.ID, claim.ID, claim.Version})
	if err != nil {
		return err
	}
	child.ID = "evidence-" + childID
	child.EvidenceRound, child.EvidenceParentID, child.Status = 2, request.ID, medicalWaitingPayment
	child.EvidenceDeadline = now.Add(time.Duration(request.EvidenceWindowSeconds) * time.Second).Format(time.RFC3339Nano)
	child.CommitDeadline, child.RevealDeadline = "", child.EvidenceDeadline
	child.CommitmentCount, child.RevealCount = 0, 0
	child.ResultHash, child.FinalizationCode, child.FinalizedAt, child.Decision = "", "", "", ""
	child.FactVectorHash, child.FactVectorJSON = "", ""
	claim.Status, claim.CurrentOracleRequestID, claim.OracleOutcome, claim.OracleResultHash, claim.UpdatedAt =
		"REQUEST_EVIDENCE", child.ID, "REQUEST_EVIDENCE", "", at
	if err := overwriteAsset(ctx, "oracleRequest", request.ID, request); err != nil {
		return err
	}
	if err := putState(ctx, "oracleRequest", child.ID, &child); err != nil {
		return err
	}
	return overwriteAsset(ctx, "claim", claim.ID, claim)
}

func (c *Contract) StartMedicalEvidenceRound(ctx contractapi.TransactionContextInterface, claimID string, version int, proofJSON string) (*OracleRequest, error) {
	claim, err := c.ReadClaim(ctx, claimID)
	if err != nil {
		return nil, err
	}
	if !usesMedicalApprovalCertificates(ctx) || claim.EpisodeID == "" || claim.Version != version || claim.Status != "REQUEST_EVIDENCE" {
		return nil, fmt.Errorf("claim is not awaiting current independent payment evidence")
	}
	if _, err := c.requireMedicalV3Bank(ctx, claim); err != nil {
		return nil, err
	}
	request, err := c.ReadOracleRequest(ctx, claim.CurrentOracleRequestID)
	if err != nil {
		return nil, err
	}
	if request.PolicyVersion != oracleV3Policy || request.EvidenceRound != 2 || request.Status != medicalWaitingPayment ||
		request.ClaimID != claim.ID || request.ClaimVersion != version || request.Manifest == nil || request.EvidenceParentID == "" {
		return nil, fmt.Errorf("evidence request is unavailable")
	}
	if err := c.requireUsableMedicalRelease(ctx, request); err != nil {
		return nil, err
	}
	now, err := ledgerNow(ctx)
	if err != nil {
		return nil, err
	}
	deadline, err := time.Parse(time.RFC3339Nano, request.EvidenceDeadline)
	if err != nil || deadline.Sub(now) < 4*time.Second {
		return nil, fmt.Errorf("insufficient time remains for the evidence quorum")
	}
	var proof oracleV3Proof
	if err := parseOracleV3Canonical(proofJSON, &proof); err != nil {
		return nil, err
	}
	feed, err := currentOracleV3Feed(ctx, "PAYMENT", claim.HospitalID, now)
	if err != nil {
		return nil, err
	}
	manifest := *request.Manifest
	manifest.Pins = append(slices.Clone(manifest.Pins), feed.SourceFeedPin)
	slices.SortFunc(manifest.Pins, func(a, b SourceFeedPin) int { return strings.Compare(a.IssuerID, b.IssuerID) })
	manifest.RequestedAt = now.Format(time.RFC3339Nano)
	request.RequestedAt, request.Manifest = manifest.RequestedAt, &manifest
	item, ok := c.authenticateOracleV3Proof(ctx, claim, request, proof)
	if !ok || !verifyOracleV3Binding(ctx, "paymentOccurred", claim, item) {
		return nil, fmt.Errorf("payment proof does not match the anchored claim binding")
	}
	if request.PredicateVersion == oracleV3PredicateVersion {
		predicate, ok := proof.publicPredicate()
		if !ok || predicate.Kind != "PAYMENT" {
			return nil, fmt.Errorf("payment proof does not carry its signed public predicate")
		}
	} else if len(proof.Payload) > 0 {
		return nil, fmt.Errorf("historical Oracle v3 requests use envelope-only bundles")
	}
	request.ManifestHash, err = oracleV2Digest("oracle-v3:manifest", &manifest)
	if err != nil {
		return nil, err
	}
	wait := min(timingWaits(request.TimingProfile).commit, deadline.Sub(now)/2)
	request.CommitDeadline = now.Add(wait).Format(time.RFC3339Nano)
	request.RevealDeadline, request.Status = request.EvidenceDeadline, "PENDING"
	claim.Status, claim.OracleOutcome, claim.UpdatedAt = "ORACLE_PENDING", "PENDING", request.RequestedAt
	if err := overwriteAsset(ctx, "oracleRequest", request.ID, request); err != nil {
		return nil, err
	}
	if err := overwriteAsset(ctx, "claim", claim.ID, claim); err != nil {
		return nil, err
	}
	return request, emit(ctx, "OracleVerificationRequested", request)
}
