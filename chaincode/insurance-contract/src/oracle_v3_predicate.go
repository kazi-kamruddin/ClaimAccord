package insurance

import (
	"encoding/json"
	"fmt"
	"regexp"
	"slices"
	"time"

	"github.com/hyperledger/fabric-contract-api-go/v2/contractapi"
)

const oracleV3PredicateVersion = 1
const oracleV3PredicateMismatch = "V3_PREDICATE_MISMATCH"

var oracleV3PublicFacts = [...]string{"licenceActiveOnServiceDate", "serviceAccredited", "tariffBand", "paymentOccurred"}
var oracleV3PublicStatus = regexp.MustCompile(`^[A-Z][A-Z0-9_]{0,31}$`)

type oracleV3PublicPredicate struct {
	Kind         string `json:"kind"`
	HospitalID   string `json:"hospitalId"`
	Service      string `json:"service"`
	Status       string `json:"status"`
	ValidFrom    string `json:"validFrom"`
	ValidUntil   string `json:"validUntil"`
	BandMinMinor int64  `json:"bandMinMinor"`
	BandMaxMinor int64  `json:"bandMaxMinor"`
	ClaimID      string `json:"claimId"`
	ClaimVersion int    `json:"claimVersion"`
	InvoiceID    string `json:"invoiceId"`
	PaidMinor    int64  `json:"paidMinor"`
	PaymentDate  string `json:"paymentDate"`
}

// The existing source signatures cover these exact public objects. Reject
// unknown fields before a reveal can store its vector on the public ledger.
func decodeOracleV3PublicPredicate(raw json.RawMessage) (oracleV3PublicPredicate, error) {
	invalid := fmt.Errorf("invalid Oracle v3 public predicate shape")
	var body oracleV3PublicPredicate
	if len(raw) == 0 || len(raw) > 1024 {
		return body, invalid
	}
	value, err := oracleV2ParseJSON(raw)
	fields, ok := value.(map[string]any)
	if err != nil || !ok {
		return body, invalid
	}
	var required, optional []string
	switch fields["kind"] {
	case "LICENCE":
		required = []string{"kind", "hospitalId", "status", "validFrom", "validUntil"}
		optional = []string{"service"}
	case "ACCREDITATION":
		required = []string{"kind", "hospitalId", "service", "status", "validFrom", "validUntil"}
	case "TARIFF":
		required = []string{"kind", "hospitalId", "service", "validFrom", "validUntil", "bandMinMinor", "bandMaxMinor"}
		optional = []string{"supersedes"}
	case "PAYMENT":
		required = []string{"kind", "hospitalId", "claimId", "claimVersion", "invoiceId", "paidMinor", "paymentDate", "status"}
	default:
		return body, invalid
	}
	for _, name := range required {
		if _, ok := fields[name]; !ok {
			return body, invalid
		}
	}
	for name, value := range fields {
		if !slices.Contains(required, name) && !slices.Contains(optional, name) {
			return body, invalid
		}
		switch name {
		case "bandMinMinor", "bandMaxMinor", "claimVersion", "paidMinor":
			number, ok := value.(int64)
			if !ok || number < 0 || ((name == "bandMaxMinor" || name == "claimVersion") && number == 0) {
				return body, invalid
			}
		case "validFrom", "validUntil", "paymentDate":
			date, ok := value.(string)
			if !ok {
				return body, invalid
			}
			if _, err := validateDate(name, date); err != nil {
				return body, invalid
			}
		case "status":
			status, ok := value.(string)
			if !ok || !oracleV3PublicStatus.MatchString(status) {
				return body, invalid
			}
		default:
			id, ok := value.(string)
			if !ok || !oracleV2Identifier.MatchString(id) {
				return body, invalid
			}
		}
	}
	if err := json.Unmarshal(raw, &body); err != nil {
		return body, invalid
	}
	return body, nil
}

func (body oracleV3PublicPredicate) agreesWith(name, status, band string, claim *Claim, episode *MedicalEpisode, request *OracleRequest) bool {
	if body.HospitalID != claim.HospitalID {
		return false
	}
	matchesStatus := func(positive bool) bool {
		if positive {
			return status == "PASS" || status == "INSUFFICIENT"
		}
		return status == "CONTRADICTED"
	}
	if name == "paymentOccurred" {
		if body.Kind != "PAYMENT" || body.ClaimID != claim.ID || body.ClaimVersion != claim.Version || body.InvoiceID != claim.HospitalInvoiceID {
			return false
		}
		paymentDate, paymentErr := validateDate("payment date", body.PaymentDate)
		serviceDate, serviceErr := validateDate("service date", claim.IncidentDate)
		requestedAt, requestErr := time.Parse(time.RFC3339Nano, request.RequestedAt)
		return matchesStatus(paymentErr == nil && serviceErr == nil && requestErr == nil &&
			!paymentDate.Before(serviceDate) && !paymentDate.After(requestedAt) &&
			body.Status == "OCCURRED" && body.PaidMinor == claim.AmountMinor)
	}
	if episode == nil || body.ValidFrom > claim.IncidentDate || claim.IncidentDate >= body.ValidUntil {
		return false
	}
	switch name {
	case "licenceActiveOnServiceDate":
		return body.Kind == "LICENCE" && matchesStatus(body.Status == "ACTIVE")
	case "serviceAccredited":
		return body.Kind == "ACCREDITATION" && body.Service == episode.Service && matchesStatus(body.Status == "ACCREDITED")
	case "tariffBand":
		return body.Kind == "TARIFF" && body.Service == episode.Service && body.BandMinMinor <= body.BandMaxMinor &&
			episode.BillMinor > 0 && (status == "PASS" || status == "INSUFFICIENT") &&
			band == oracleV2TariffBand(episode.BillMinor, body.BandMinMinor, body.BandMaxMinor)
	}
	return false
}

func (proof oracleV3Proof) publicPredicate() (oracleV3PublicPredicate, bool) {
	body, err := decodeOracleV3PublicPredicate(proof.Payload)
	if err != nil {
		return body, false
	}
	hash := oracleV2HashCanonical("oracle-v3:payload", string(proof.Payload))
	return body, hash == proof.Envelope.PayloadHash && hash == proof.Envelope.PredicateHash
}

func oracleV3PredicatesAgree(ctx contractapi.TransactionContextInterface, claim *Claim, request *OracleRequest, vector *oracleV3Vector, proofs map[string]oracleV3VerifiedProof) (bool, error) {
	var episode *MedicalEpisode
	for _, name := range oracleV3PublicFacts {
		fact := vector.Facts[name]
		if len(fact.Evidence) != 1 {
			// Absence or ambiguous records can legitimately result in a non-PASS.
			if fact.Status == "PASS" || fact.Integrity != "" {
				return false, nil
			}
			continue
		}
		item := proofs[fact.Evidence[0]]
		if !verifyOracleV3Binding(ctx, name, claim, item) {
			return false, nil
		}
		body, ok := item.bundle.publicPredicate()
		if !ok {
			return false, nil
		}
		if name != "paymentOccurred" && episode == nil {
			var err error
			episode, err = readMedicalEpisode(ctx, claim.EpisodeID, claim.EpisodeRevision)
			if err != nil {
				return false, fmt.Errorf("read the pinned medical episode for Oracle v3 predicates: %w", err)
			}
		}
		if !body.agreesWith(name, fact.Status, vector.TariffBand, claim, episode, request) {
			return false, nil
		}
	}
	return true, nil
}
