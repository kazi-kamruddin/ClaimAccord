package insurance

import (
	"encoding/json"
	"os"
	"slices"
	"strings"
	"testing"
	"time"

	"google.golang.org/protobuf/types/known/timestamppb"
)

type medicalV3Fixture struct {
	Binding        MedicalV3ClaimBinding   `json:"binding"`
	InvoicePrivate string                  `json:"invoicePrivate"`
	ReceiptPrivate string                  `json:"receiptPrivate"`
	RequestedAt    string                  `json:"requestedAt"`
	Facts          map[string]OracleV2Fact `json:"facts"`
	Issuers        map[string]SourceIssuer `json:"issuers"`
	Anchors        map[string]SourceFeed   `json:"anchors"`
	Bundles        []oracleV3Proof         `json:"bundles"`
	Feeds          map[string]struct {
		Records []struct {
			Envelope oracleV3Envelope `json:"envelope"`
			Payload  json.RawMessage  `json:"payload"`
		} `json:"records"`
	} `json:"feeds"`
}

func readMedicalV3Fixture(t testing.TB) medicalV3Fixture {
	t.Helper()
	payload, err := os.ReadFile("testdata/oracle-v3-portable.json")
	var fixture medicalV3Fixture
	if err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(payload, &fixture); err != nil {
		t.Fatal(err)
	}
	return fixture
}

func startMedicalV3Test(t *testing.T) (*Contract, *testContext, *Claim, *OracleRequest, *oracleV3Vector) {
	t.Helper()
	fixture := readMedicalV3Fixture(t)
	c, ctx := medicalTestContext()
	ctx.stub.channelID = medicalSequenceFiveScratchChannel
	at, err := time.Parse(time.RFC3339Nano, fixture.RequestedAt)
	requireNoError(t, err)
	ctx.stub.timestamp = timestamppb.New(at)

	binding := fixture.Binding
	claim := &Claim{ID: binding.ClaimID, Version: binding.ClaimVersion, HospitalID: binding.HospitalID, IncidentDate: binding.ServiceDate,
		HospitalInvoiceID: binding.InvoiceID, AmountMinor: binding.AmountMinor, EpisodeID: "episode-v3", EpisodeRevision: 1,
		PolicyID: "policy-v3", Status: "ORACLE_PENDING", CurrentOracleRequestID: "request-v3"}
	for _, item := range []struct{ kind, id, value string }{
		{"medicalEpisodeRevision", medicalRevisionKey(claim.EpisodeID, claim.EpisodeRevision), fixture.InvoicePrivate},
		{"medicalOCRSummary", medicalRevisionKey(claim.ID, claim.Version), fixture.ReceiptPrivate},
	} {
		key, err := privateStateKey(ctx, item.kind, item.id)
		requireNoError(t, err)
		requireNoError(t, ctx.stub.PutPrivateData(oracleProofCollection, key, []byte(item.value)))
	}
	pins := make([]SourceFeedPin, 0, len(fixture.Anchors))
	for _, id := range []string{"S-A", "S-B", "S-C", "S-D"} {
		anchor, issuer := fixture.Anchors[id], fixture.Issuers[id]
		requireNoError(t, putState(ctx, "sourceIssuer", sourceKey(id, 1), &issuer))
		requireNoError(t, putState(ctx, "sourceAuthority", sourceScope(issuer.Kind, issuer.HospitalID), &issuer))
		r1Actor(ctx, "insurerAdmin", "insurer")
		if id == "S-D" {
			_, err := c.AnchorSourceFeed(ctx, id, 1, 1, anchor.Root, anchor.EffectiveAt, anchor.CoverageHash, anchor.Signature)
			requireError(t, err, "BankMSP")
			r1Actor(ctx, "bankOfficer", "bank-test")
		}
		result, err := c.AnchorSourceFeed(ctx, id, 1, 1, anchor.Root, anchor.EffectiveAt, anchor.CoverageHash, anchor.Signature)
		requireNoError(t, err)
		pins = append(pins, result.SourceFeedPin)
	}
	r1Actor(ctx, "insurerAdmin", "insurer")
	requireNoError(t, putState(ctx, "policy", claim.PolicyID, &Policy{ID: claim.PolicyID, BankIDs: []string{"bank-test"}}))
	requireNoError(t, putState(ctx, "medicalV3Policy", medicalV3GovernanceKey, &MedicalV3Policy{Revision: 1,
		EvidenceWindowSeconds: 600, PanelAdmissionsPerWindow: 1}))
	manifest := &OracleV2Manifest{Schema: oracleV3ManifestSchema, RequestedAt: fixture.RequestedAt, Pins: pins}
	mh, err := oracleV2Digest("oracle-v3:manifest", manifest)
	requireNoError(t, err)
	request := &OracleRequest{ID: claim.CurrentOracleRequestID, ClaimID: claim.ID, ClaimVersion: claim.Version,
		ProtocolVersion: "v2", Status: "PENDING", ModelVersion: medicalModelE4, ModelHash: medicalE4Identity,
		PolicyVersion: oracleV3Policy, EvidenceRound: 2, ThresholdUnits: medicalE4Threshold,
		RequestedAt: fixture.RequestedAt, ManifestHash: mh, Manifest: manifest}
	vector := &oracleV3Vector{Schema: "fact-vector-v3", ClaimID: claim.ID, ClaimVersion: claim.Version,
		ManifestHash: mh, PolicyVersion: oracleV3Policy, EvidenceRound: 2, ThresholdUnits: medicalE4Threshold,
		RiskScoreUnits: 1000, ConformalSet: 3, Facts: fixture.Facts, Bundles: fixture.Bundles, TariffBand: "IN", ReceiptCheck: "MATCH"}
	return c, ctx, claim, request, vector
}

func TestMedicalV3NodeProofsAndPolicy(t *testing.T) {
	c, ctx, claim, request, vector := startMedicalV3Test(t)
	encoded, err := oracleV2Canonical(vector)
	requireNoError(t, err)
	parsed, err := parseOracleV3Vector(encoded, claim, request)
	requireNoError(t, err)
	if got, err := c.deriveOracleV3Decision(ctx, claim, request, parsed); err != nil || got != "AUTO_APPROVE" {
		t.Fatalf("verified independent sources should permit automatic approval, got %s", got)
	}
	for _, tc := range []struct {
		name string
		edit func(*oracleV3Vector)
	}{
		{"inclusive threshold", func(v *oracleV3Vector) { v.RiskScoreUnits = medicalE4Threshold }},
		{"out of distribution", func(v *oracleV3Vector) { v.OODFlag = 1 }},
		{"fraud singleton", func(v *oracleV3Vector) { v.ConformalSet = 2 }},
		{"missing payment", func(v *oracleV3Vector) {
			v.Facts["paymentOccurred"] = OracleV2Fact{Status: "INSUFFICIENT", Evidence: []string{}}
		}},
		{"contradicted payment", func(v *oracleV3Vector) {
			v.Facts["paymentOccurred"] = OracleV2Fact{Status: "CONTRADICTED", Evidence: []string{"payment-row"}}
		}},
		{"missing signature", func(v *oracleV3Vector) { v.Bundles[0].Envelope.Signature = "" }},
		{"wrong Merkle sibling", func(v *oracleV3Vector) { v.Bundles[0].Proof.Siblings[0] = strings.Repeat("0", 64) }},
		{"invalid signature", func(v *oracleV3Vector) { v.Bundles[0].Envelope.Signature = strings.Repeat("a", 86) }},
		{"wrong feed pin", func(v *oracleV3Vector) { v.Bundles[0].FeedVersion++ }},
		{"missing ancestor", func(v *oracleV3Vector) {
			v.Bundles = slices.DeleteFunc(v.Bundles, func(p oracleV3Proof) bool { return p.Envelope.RecordID == "invoice-row" })
		}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var current oracleV3Vector
			requireNoError(t, json.Unmarshal([]byte(encoded), &current))
			tc.edit(&current)
			if got, err := c.deriveOracleV3Decision(ctx, claim, request, &current); err != nil || got != "PANEL_REVIEW" {
				t.Fatalf("expected panel review, got %s", got)
			}
		})
	}
	changed := *claim
	changed.AmountMinor++
	if got, err := c.deriveOracleV3Decision(ctx, &changed, request, parsed); err != nil || got != "PANEL_REVIEW" {
		t.Fatalf("different amount reached %s", got)
	}
	key, err := privateStateKey(ctx, "medicalOCRSummary", medicalRevisionKey(claim.ID, claim.Version))
	requireNoError(t, err)
	requireNoError(t, ctx.stub.PutPrivateData(oracleProofCollection, key, []byte("{}")))
	if got, err := c.deriveOracleV3Decision(ctx, claim, request, parsed); err != nil || got != "PANEL_REVIEW" {
		t.Fatalf("changed private receipt reached %s", got)
	}
}

func TestMedicalV3OneEvidenceRoundBankScopeAndTimeout(t *testing.T) {
	c, ctx, claim, request, vector := startMedicalV3Test(t)
	request.Manifest.Pins = request.Manifest.Pins[:3]
	request.EvidenceRound, request.EvidenceWindowSeconds = 1, 600
	vector.EvidenceRound = 1
	if got, err := c.deriveOracleV3Decision(ctx, claim, request, vector); err != nil || got != "REQUEST_EVIDENCE" {
		t.Fatalf("expected first-round payment request, got %s", got)
	}
	requireNoError(t, putState(ctx, "claim", claim.ID, claim))
	requireNoError(t, putState(ctx, "oracleRequest", request.ID, request))
	requireNoError(t, c.openMedicalEvidenceRound(ctx, claim, request, strings.Repeat("a", 64), "REQUEST_EVIDENCE", request.RequestedAt))
	childID := claim.CurrentOracleRequestID
	child, err := c.ReadOracleRequest(ctx, childID)
	requireNoError(t, err)
	if child.EvidenceParentID != request.ID || child.EvidenceRound != 2 || child.Status != medicalWaitingPayment {
		t.Fatalf("unexpected evidence request %#v", child)
	}
	r1Actor(ctx, "bankOfficer", "another-bank")
	_, err = c.ReadMedicalV3ClaimBinding(ctx, claim.ID, claim.Version)
	requireError(t, err, "not authorized")
	index := slices.IndexFunc(vector.Bundles, func(p oracleV3Proof) bool { return p.Envelope.IssuerID == "S-D" })
	proof, err := oracleV2Canonical(vector.Bundles[index])
	requireNoError(t, err)
	_, err = c.StartMedicalEvidenceRound(ctx, claim.ID, claim.Version, proof)
	requireError(t, err, "not authorized")
	r1Actor(ctx, "bankOfficer", "bank-test")
	opened, err := c.StartMedicalEvidenceRound(ctx, claim.ID, claim.Version, proof)
	requireNoError(t, err)
	if opened.ID != childID || len(opened.Manifest.Pins) != 4 || opened.Status != "PENDING" || opened.RevealDeadline != child.EvidenceDeadline {
		t.Fatalf("unexpected started evidence request %#v", opened)
	}
	_, err = c.StartMedicalEvidenceRound(ctx, claim.ID, claim.Version, proof)
	requireError(t, err, "awaiting")
	r1Actor(ctx, "insurerAdmin", "insurer")
	_, err = c.FinalizeOracleTimeout(ctx, childID)
	requireError(t, err, "not timed out")
	deadline, err := time.Parse(time.RFC3339Nano, child.EvidenceDeadline)
	requireNoError(t, err)
	ctx.stub.timestamp = timestamppb.New(deadline.Add(time.Second))
	_, err = c.FinalizeOracleTimeout(ctx, childID)
	requireNoError(t, err)
	updated, err := c.ReadClaim(ctx, claim.ID)
	requireNoError(t, err)
	if updated.Status != "MEDICAL_REVIEW_REQUIRED" {
		t.Fatalf("timed-out evidence must route to review, got %s", updated.Status)
	}
}

func TestMedicalV3SourceAuthorityAndIndependence(t *testing.T) {
	for _, tc := range []struct {
		name string
		edit func(*SourceIssuer)
	}{
		{"revoked issuer", func(issuer *SourceIssuer) { issuer.Status = "REVOKED" }},
		{"expired key", func(issuer *SourceIssuer) { issuer.ValidUntil = "2029-01-15T00:00:00Z" }},
		{"key not yet valid for service date", func(issuer *SourceIssuer) { issuer.ValidFrom = "2029-02-05T00:00:00Z" }},
		{"unauthorized fact", func(issuer *SourceIssuer) { issuer.AuthorizedFacts = nil }},
		{"same control domain", func(issuer *SourceIssuer) { issuer.ControlDomain = "S-A" }},
	} {
		t.Run(tc.name, func(t *testing.T) {
			c, ctx, claim, request, vector := startMedicalV3Test(t)
			issuer, err := c.ReadSourceIssuer(ctx, "S-D", 1)
			requireNoError(t, err)
			tc.edit(issuer)
			requireNoError(t, overwriteAsset(ctx, "sourceIssuer", sourceKey("S-D", 1), issuer))
			if got, err := c.deriveOracleV3Decision(ctx, claim, request, vector); err != nil || got != "PANEL_REVIEW" {
				t.Fatalf("ineligible payment evidence reached %s", got)
			}
		})
	}
	c, ctx, claim, request, vector := startMedicalV3Test(t)
	proofs := map[string]oracleV3VerifiedProof{}
	for _, bundle := range vector.Bundles {
		item, ok := c.authenticateOracleV3Proof(ctx, claim, request, bundle)
		if !ok {
			t.Fatalf("reference bundle %s failed authentication", bundle.Envelope.RecordID)
		}
		proofs[bundle.Envelope.RecordID] = item
	}
	payment := proofs["payment-row"]
	payment.bundle.Envelope.DerivedFrom = []string{"invoice-row"}
	proofs["payment-row"] = payment
	if oracleV3Independent("payment-row", "invoice-row", proofs) {
		t.Fatal("distinct control domains sharing an origin cannot establish independence")
	}
	key, err := stateKey(ctx, "sourceIssuer", sourceKey("S-D", 1))
	requireNoError(t, err)
	delete(ctx.stub.state, key)
	if got, err := c.deriveOracleV3Decision(ctx, claim, request, vector); err != nil || got != "PANEL_REVIEW" {
		t.Fatalf("unregistered payment reached %s", got)
	}
}

func TestMedicalV3WaitingPaymentClosesAtEvidenceDeadline(t *testing.T) {
	c, ctx, claim, request, _ := startMedicalV3Test(t)
	request.Manifest.Pins = request.Manifest.Pins[:3]
	request.EvidenceRound, request.EvidenceWindowSeconds = 1, 600
	requireNoError(t, putState(ctx, "claim", claim.ID, claim))
	requireNoError(t, putState(ctx, "oracleRequest", request.ID, request))
	requireNoError(t, c.openMedicalEvidenceRound(ctx, claim, request, strings.Repeat("a", 64), "REQUEST_EVIDENCE", request.RequestedAt))
	waiting, err := c.ReadOracleRequest(ctx, claim.CurrentOracleRequestID)
	requireNoError(t, err)
	expires, err := time.Parse(time.RFC3339Nano, waiting.EvidenceDeadline)
	requireNoError(t, err)
	ctx.stub.timestamp = timestamppb.New(expires.Add(time.Second))
	closed, err := c.FinalizeOracleTimeout(ctx, waiting.ID)
	requireNoError(t, err)
	current, err := c.ReadClaim(ctx, claim.ID)
	requireNoError(t, err)
	if current.Status != "MEDICAL_REVIEW_REQUIRED" || closed.Status != "FAILED" || closed.FinalizationCode != "TIMEOUT" {
		t.Fatal("unconfirmed payment must reach the governed panel")
	}
}
