package insurance

import (
	"crypto/ed25519"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"slices"
	"time"

	"github.com/hyperledger/fabric-contract-api-go/v2/contractapi"
)

const oracleV3ManifestSchema = "oracle-v3-source-manifest-v1"
const oracleV3Feed = "oracleV3SourceFeed"
const oracleV3LatestFeed = "latestOracleV3SourceFeed"

type oracleV3EnvelopeBody struct {
	RecordID      string   `json:"recordId"`
	IssuerID      string   `json:"issuerId"`
	KeyVersion    int      `json:"keyVersion"`
	OriginID      string   `json:"originId"`
	DerivedFrom   []string `json:"derivedFrom"`
	EffectiveAt   string   `json:"effectiveAt"`
	BindingHash   string   `json:"bindingHash"`
	PayloadHash   string   `json:"payloadHash"`
	PredicateHash string   `json:"predicateHash"`
}

type oracleV3Envelope struct {
	oracleV3EnvelopeBody
	Signature string `json:"signature"`
}

type oracleV3MerkleProof struct {
	Index    int      `json:"index"`
	Size     int      `json:"size"`
	Siblings []string `json:"siblings"`
}

type oracleV3Proof struct {
	Envelope    oracleV3Envelope    `json:"envelope"`
	FeedVersion int                 `json:"feedVersion"`
	Proof       oracleV3MerkleProof `json:"proof"`
	Payload     json.RawMessage     `json:"payload,omitempty"`
}

type MedicalV3ClaimBinding struct {
	ClaimID            string `json:"claimId"`
	ClaimVersion       int    `json:"claimVersion"`
	HospitalID         string `json:"hospitalId"`
	InvoiceID          string `json:"invoiceId"`
	AmountMinor        int64  `json:"amountMinor"`
	ServiceDate        string `json:"serviceDate"`
	RequestID          string `json:"requestId"`
	PredicateVersion   int    `json:"predicateVersion,omitempty" metadata:",optional"`
	InvoicePayloadHash string `json:"invoicePayloadHash"`
	ReceiptPayloadHash string `json:"receiptPayloadHash"`
	BankID             string `json:"bankId"`
}

func (c *Contract) requireMedicalV3Bank(ctx contractapi.TransactionContextInterface, claim *Claim) (string, error) {
	if _, err := requireIdentity(ctx, "BankMSP", "bankOfficer"); err != nil {
		return "", err
	}
	subject, err := callerSubject(ctx)
	if err != nil {
		return "", err
	}
	policy, err := c.ReadPolicy(ctx, claim.PolicyID)
	if err != nil {
		return "", err
	}
	if !slices.Contains(policy.BankIDs, subject) {
		return "", fmt.Errorf("Bank is not authorized for this policy")
	}
	return subject, nil
}

func oracleV3PrivateHash(ctx contractapi.TransactionContextInterface, claim *Claim, name string) (string, error) {
	var kind, id string
	switch name {
	case "invoiceIssued":
		kind, id = "medicalEpisodeRevision", medicalRevisionKey(claim.EpisodeID, claim.EpisodeRevision)
	case "receiptConsistent":
		kind, id = "medicalOCRSummary", medicalRevisionKey(claim.ID, claim.Version)
	default:
		return "", fmt.Errorf("fact has no private source binding")
	}
	key, err := privateStateKey(ctx, kind, id)
	if err != nil {
		return "", err
	}
	hash, err := ctx.GetStub().GetPrivateDataHash(oracleProofCollection, key)
	return hex.EncodeToString(hash), err
}

func (c *Contract) ReadMedicalV3ClaimBinding(ctx contractapi.TransactionContextInterface, claimID string, version int) (*MedicalV3ClaimBinding, error) {
	claim, err := c.ReadClaim(ctx, claimID)
	if err != nil {
		return nil, err
	}
	if !usesMedicalApprovalCertificates(ctx) || claim.EpisodeID == "" || claim.Version != version {
		return nil, fmt.Errorf("medical v3 claim version unavailable")
	}
	_, msp, role, err := identityDetails(ctx)
	if err != nil {
		return nil, err
	}
	binding := &MedicalV3ClaimBinding{ClaimID: claimID, ClaimVersion: version, HospitalID: claim.HospitalID,
		InvoiceID: claim.HospitalInvoiceID, AmountMinor: claim.AmountMinor, ServiceDate: claim.IncidentDate, RequestID: claim.CurrentOracleRequestID}
	if msp == "BankMSP" {
		if claim.Status != "REQUEST_EVIDENCE" {
			return nil, fmt.Errorf("claim is not awaiting payment evidence")
		}
		binding.BankID, err = c.requireMedicalV3Bank(ctx, claim)
		if err != nil {
			return nil, err
		}
		request, err := c.ReadOracleRequest(ctx, binding.RequestID)
		if err != nil {
			return nil, err
		}
		binding.PredicateVersion = request.PredicateVersion
		return binding, err
	}
	if msp == "OracleMSP" {
		_, subject, err := requireOracleIdentity(ctx)
		if err != nil {
			return nil, err
		}
		request, _, err := c.currentOracleV2Request(ctx, claim.CurrentOracleRequestID, subject)
		if err != nil || request.PolicyVersion != oracleV3Policy {
			return nil, fmt.Errorf("Oracle v3 binding is unavailable")
		}
	} else if claim.Status != "SUBMITTED" && claim.Status != "APPEAL_SUBMITTED" {
		return nil, fmt.Errorf("claim is not awaiting source publication")
	}
	if msp == "HospitalMSP" && role == "hospitalOfficer" {
		subject, err := callerSubject(ctx)
		if err != nil || subject != claim.HospitalID {
			return nil, fmt.Errorf("Hospital is not authorized for this claim")
		}
	} else if msp != "OracleMSP" && (msp != "InsurerMSP" || role != "insurerAdmin") {
		return nil, fmt.Errorf("source binding is unavailable for this authority")
	}
	binding.InvoicePayloadHash, err = oracleV3PrivateHash(ctx, claim, "invoiceIssued")
	if err != nil {
		return nil, err
	}
	if msp == "InsurerMSP" || msp == "OracleMSP" {
		binding.ReceiptPayloadHash, err = oracleV3PrivateHash(ctx, claim, "receiptConsistent")
	}
	return binding, err
}

func verifyOracleSourceSignature(publicKey, signature, digest string) bool {
	if !oracleV2Hash.MatchString(digest) {
		return false
	}
	body, _ := hex.DecodeString(digest)
	sig, err := base64.RawURLEncoding.Strict().DecodeString(signature)
	public, keyErr := sourceEd25519Key(publicKey)
	return err == nil && keyErr == nil && base64.RawURLEncoding.EncodeToString(sig) == signature &&
		ed25519.Verify(public, body, sig)
}

func verifyOracleV3Proof(envelope oracleV3Envelope, proof oracleV3MerkleProof, root string) bool {
	if proof.Size < 1 || proof.Size > 1_000_000 || proof.Index < 0 || proof.Index >= proof.Size || proof.Siblings == nil {
		return false
	}
	hash, err := oracleV2Digest("oracle-v3:leaf", envelope)
	if err != nil {
		return false
	}
	index, size, steps := proof.Index, proof.Size, 0
	for size > 1 {
		if steps >= len(proof.Siblings) || !oracleV2Hash.MatchString(proof.Siblings[steps]) {
			return false
		}
		sibling := proof.Siblings[steps]
		nodes := []string{hash, sibling}
		if index%2 == 1 {
			nodes = []string{sibling, hash}
		} else if index+1 == size && sibling != hash {
			return false
		}
		hash, err = oracleV2Digest("oracle-v3:node", nodes)
		if err != nil {
			return false
		}
		index, size, steps = index/2, (size+1)/2, steps+1
	}
	return steps == len(proof.Siblings) && hash == root
}

type oracleV3VerifiedProof struct {
	bundle oracleV3Proof
	issuer *SourceIssuer
}

func (c *Contract) authenticateOracleV3Proof(ctx contractapi.TransactionContextInterface, claim *Claim, request *OracleRequest, proof oracleV3Proof) (oracleV3VerifiedProof, bool) {
	invalid := oracleV3VerifiedProof{}
	e := proof.Envelope
	if request.Manifest == nil || request.Manifest.Schema != oracleV3ManifestSchema ||
		!oracleV2Identifier.MatchString(e.RecordID) || !oracleV2Identifier.MatchString(e.IssuerID) ||
		!oracleV2Identifier.MatchString(e.OriginID) || e.KeyVersion < 1 || e.DerivedFrom == nil || len(e.DerivedFrom) > 8 ||
		!oracleV2Hash.MatchString(e.BindingHash) || !oracleV2Hash.MatchString(e.PayloadHash) || !oracleV2Hash.MatchString(e.PredicateHash) {
		return invalid, false
	}
	for i, parent := range e.DerivedFrom {
		if !oracleV2Identifier.MatchString(parent) || parent == e.RecordID || i > 0 && parent <= e.DerivedFrom[i-1] {
			return invalid, false
		}
	}
	i := slices.IndexFunc(request.Manifest.Pins, func(pin SourceFeedPin) bool { return pin.IssuerID == e.IssuerID })
	if i < 0 {
		return invalid, false
	}
	pin := request.Manifest.Pins[i]
	if pin.KeyVersion != e.KeyVersion || pin.FeedVersion != proof.FeedVersion {
		return invalid, false
	}
	anchored, err := c.ReadOracleV3SourceFeed(ctx, e.IssuerID, proof.FeedVersion)
	if err != nil || anchored.SourceFeedPin != pin || !verifyOracleV3Proof(e, proof.Proof, pin.Root) {
		return invalid, false
	}
	issued, e1 := time.Parse(time.RFC3339Nano, e.EffectiveAt)
	service, e2 := validateDate("service date", claim.IncidentDate)
	requested, e3 := time.Parse(time.RFC3339Nano, request.RequestedAt)
	feedTime, e4 := time.Parse(time.RFC3339Nano, pin.EffectiveAt)
	anchorTime, e5 := time.Parse(time.RFC3339Nano, pin.AnchoredAt)
	if e1 != nil || e2 != nil || e3 != nil || e4 != nil || e5 != nil || issued.After(feedTime) || anchorTime.After(requested) {
		return invalid, false
	}
	issuer, err := c.ReadSourceIssuer(ctx, e.IssuerID, e.KeyVersion)
	if err != nil || !activeSourceIssuer(issuer, service) || !activeSourceIssuer(issuer, requested) ||
		issuer.Kind == "HOSPITAL_HIS" && issuer.HospitalID != claim.HospitalID {
		return invalid, false
	}
	hash, err := oracleV2Digest("oracle-v3:envelope", e.oracleV3EnvelopeBody)
	if err != nil || !verifyOracleSourceSignature(issuer.PublicKey, e.Signature, hash) {
		return invalid, false
	}
	return oracleV3VerifiedProof{bundle: proof, issuer: issuer}, true
}

func oracleV3BindingDigest(name string, claim *Claim) (string, error) {
	if name == "licenceActiveOnServiceDate" || name == "serviceAccredited" || name == "tariffBand" {
		return oracleV2Digest("oracle-v3:binding", []any{name, claim.HospitalID, "DIAGNOSTIC"})
	}
	return oracleV2Digest("oracle-v3:binding", []any{name, claim.ID, claim.Version, claim.HospitalID,
		claim.HospitalInvoiceID, claim.AmountMinor})
}

func verifyOracleV3Binding(ctx contractapi.TransactionContextInterface, name string, claim *Claim, item oracleV3VerifiedProof) bool {
	if item.issuer == nil || !slices.Contains(sourceFactsByKind[item.issuer.Kind], name) || !slices.Contains(item.issuer.AuthorizedFacts, name) {
		return false
	}
	envelope := item.bundle.Envelope
	expected, err := oracleV3BindingDigest(name, claim)
	if err != nil || envelope.BindingHash != expected {
		return false
	}
	if name == "invoiceIssued" || name == "receiptConsistent" {
		actual, err := oracleV3PrivateHash(ctx, claim, name)
		return err == nil && actual != "" && envelope.PayloadHash == actual
	}
	return envelope.PayloadHash == envelope.PredicateHash
}

func oracleV3Origins(id string, proofs map[string]oracleV3VerifiedProof, origins map[string]bool, visited map[string]uint8) bool {
	item, exists := proofs[id]
	if !exists || visited[id] == 1 {
		return false
	}
	if visited[id] == 2 {
		return true
	}
	visited[id] = 1
	origins[item.bundle.Envelope.OriginID] = true
	for _, parent := range item.bundle.Envelope.DerivedFrom {
		if !oracleV3Origins(parent, proofs, origins, visited) {
			return false
		}
	}
	visited[id] = 2
	return true
}

func oracleV3Independent(left, right string, proofs map[string]oracleV3VerifiedProof) bool {
	if proofs[left].issuer == nil || proofs[right].issuer == nil ||
		proofs[left].issuer.ControlDomain == proofs[right].issuer.ControlDomain {
		return false
	}
	a, b := map[string]bool{}, map[string]bool{}
	if !oracleV3Origins(left, proofs, a, map[string]uint8{}) || !oracleV3Origins(right, proofs, b, map[string]uint8{}) {
		return false
	}
	for origin := range a {
		if b[origin] {
			return false
		}
	}
	return true
}

func (c *Contract) ReadOracleV3SourceFeed(ctx contractapi.TransactionContextInterface, id string, version int) (*SourceFeed, error) {
	return getState[SourceFeed](ctx, oracleV3Feed, sourceKey(id, version))
}

func (c *Contract) ListOracleV3SourceFeeds(ctx contractapi.TransactionContextInterface) ([]SourceFeed, error) {
	return listState[SourceFeed](ctx, oracleV3Feed)
}
