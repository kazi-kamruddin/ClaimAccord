package insurance

import (
	"crypto/ed25519"
	"crypto/rand"
	"crypto/sha256"
	"crypto/x509"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"testing"
)

func predicateReadyMedicalV3Fixture(t testing.TB) medicalV3Fixture {
	t.Helper()
	fixture := readMedicalV3Fixture(t)
	episode := MedicalEpisode{ID: "episode-v3", Revision: 1, HospitalID: fixture.Binding.HospitalID,
		Service: "DIAGNOSTIC", ServiceDate: fixture.Binding.ServiceDate, BillMinor: 15000}
	private, err := json.Marshal(episode)
	if err != nil {
		t.Fatal(err)
	}
	fixture.InvoicePrivate = string(private)
	// The legacy portable vectors use an opaque private invoice fixture. The
	// positive content test supplies a valid episode and a test-only HIS issuer.
	public, secret, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	der, err := x509.MarshalPKIXPublicKey(public)
	if err != nil {
		t.Fatal(err)
	}
	his := fixture.Issuers["S-A"]
	his.PublicKey = base64.RawURLEncoding.EncodeToString(der)
	fixture.Issuers["S-A"] = his
	for index := range fixture.Bundles {
		bundle := &fixture.Bundles[index]
		switch bundle.Envelope.IssuerID {
		case "S-A":
			checksum := sha256.Sum256(private)
			bundle.Envelope.PayloadHash = hex.EncodeToString(checksum[:])
			digest, err := oracleV2Digest("oracle-v3:envelope", bundle.Envelope.oracleV3EnvelopeBody)
			if err != nil {
				t.Fatal(err)
			}
			decoded, err := hex.DecodeString(digest)
			if err != nil {
				t.Fatal(err)
			}
			bundle.Envelope.Signature = base64.RawURLEncoding.EncodeToString(ed25519.Sign(secret, decoded))
		case "S-B", "S-D":
			for _, row := range fixture.Feeds[bundle.Envelope.IssuerID].Records {
				if row.Envelope.RecordID == bundle.Envelope.RecordID {
					canonical, err := oracleV2Canonical(row.Payload)
					if err != nil {
						t.Fatal(err)
					}
					bundle.Payload = json.RawMessage(canonical)
				}
			}
			if _, ok := bundle.publicPredicate(); !ok {
				t.Fatal("fixture public predicate does not match the portable signed envelope")
			}
		}
	}
	return fixture
}

func TestOracleV3PublicPredicateContent(t *testing.T) {
	claim := &Claim{ID: "claim", Version: 1, HospitalID: "hospital", HospitalInvoiceID: "invoice",
		IncidentDate: "2026-11-30", AmountMinor: 1100}
	episode := &MedicalEpisode{Service: "DIAGNOSTIC", BillMinor: 1500}
	request := &OracleRequest{RequestedAt: "2026-12-01T08:00:00Z"}
	public, signer, err := ed25519.GenerateKey(rand.Reader)
	requireNoError(t, err)
	der, err := x509.MarshalPKIXPublicKey(public)
	requireNoError(t, err)
	sourceKey := base64.RawURLEncoding.EncodeToString(der)
	cases := []struct {
		name string
		fact string
		band string
		body string
		want bool
	}{
		{"active licence", "licenceActiveOnServiceDate", "IN", `{"hospitalId":"hospital","kind":"LICENCE","status":"ACTIVE","validFrom":"2026-11-01","validUntil":"2026-12-01"}`, true},
		{"suspended licence", "licenceActiveOnServiceDate", "IN", `{"hospitalId":"hospital","kind":"LICENCE","status":"SUSPENDED","validFrom":"2026-11-01","validUntil":"2026-12-01"}`, false},
		{"exclusive expiry date", "licenceActiveOnServiceDate", "IN", `{"hospitalId":"hospital","kind":"LICENCE","status":"ACTIVE","validFrom":"2026-11-01","validUntil":"2026-11-30"}`, false},
		{"accreditation", "serviceAccredited", "IN", `{"hospitalId":"hospital","kind":"ACCREDITATION","service":"DIAGNOSTIC","status":"ACCREDITED","validFrom":"2026-11-01","validUntil":"2026-12-01"}`, true},
		{"unaccredited", "serviceAccredited", "IN", `{"hospitalId":"hospital","kind":"ACCREDITATION","service":"DIAGNOSTIC","status":"UNACCREDITED","validFrom":"2026-11-01","validUntil":"2026-12-01"}`, false},
		{"wrong accredited service", "serviceAccredited", "IN", `{"hospitalId":"hospital","kind":"ACCREDITATION","service":"INPATIENT","status":"ACCREDITED","validFrom":"2026-11-01","validUntil":"2026-12-01"}`, false},
		{"bill in tariff", "tariffBand", "IN", `{"bandMaxMinor":1700,"bandMinMinor":1000,"hospitalId":"hospital","kind":"TARIFF","service":"DIAGNOSTIC","validFrom":"2026-11-01","validUntil":"2026-12-01"}`, true},
		{"bill outside stated tariff", "tariffBand", "IN", `{"bandMaxMinor":1400,"bandMinMinor":1000,"hospitalId":"hospital","kind":"TARIFF","service":"DIAGNOSTIC","validFrom":"2026-11-01","validUntil":"2026-12-01"}`, false},
		{"accurately reported above tariff", "tariffBand", "ABOVE", `{"bandMaxMinor":1400,"bandMinMinor":1000,"hospitalId":"hospital","kind":"TARIFF","service":"DIAGNOSTIC","validFrom":"2026-11-01","validUntil":"2026-12-01"}`, true},
		{"verified payment", "paymentOccurred", "IN", `{"claimId":"claim","claimVersion":1,"hospitalId":"hospital","invoiceId":"invoice","kind":"PAYMENT","paidMinor":1100,"paymentDate":"2026-11-30","status":"OCCURRED"}`, true},
		{"payment not occurred", "paymentOccurred", "IN", `{"claimId":"claim","claimVersion":1,"hospitalId":"hospital","invoiceId":"invoice","kind":"PAYMENT","paidMinor":0,"paymentDate":"2026-11-30","status":"NOT_OCCURRED"}`, false},
		{"different amount", "paymentOccurred", "IN", `{"claimId":"claim","claimVersion":1,"hospitalId":"hospital","invoiceId":"invoice","kind":"PAYMENT","paidMinor":1101,"paymentDate":"2026-11-30","status":"OCCURRED"}`, false},
		{"before service", "paymentOccurred", "IN", `{"claimId":"claim","claimVersion":1,"hospitalId":"hospital","invoiceId":"invoice","kind":"PAYMENT","paidMinor":1100,"paymentDate":"2026-11-29","status":"OCCURRED"}`, false},
		{"after request", "paymentOccurred", "IN", `{"claimId":"claim","claimVersion":1,"hospitalId":"hospital","invoiceId":"invoice","kind":"PAYMENT","paidMinor":1100,"paymentDate":"2026-12-02","status":"OCCURRED"}`, false},
	}
	for _, sample := range cases {
		t.Run(sample.name, func(t *testing.T) {
			encoded, err := oracleV2Canonical(json.RawMessage(sample.body))
			requireNoError(t, err)
			hash := oracleV2HashCanonical("oracle-v3:payload", encoded)
			envelope := oracleV3EnvelopeBody{DerivedFrom: []string{}, PayloadHash: hash, PredicateHash: hash}
			digest, err := oracleV2Digest("oracle-v3:envelope", envelope)
			requireNoError(t, err)
			bytes, err := hex.DecodeString(digest)
			requireNoError(t, err)
			signature := base64.RawURLEncoding.EncodeToString(ed25519.Sign(signer, bytes))
			if !verifyOracleSourceSignature(sourceKey, signature, digest) {
				t.Fatal("synthetic source signature failed to verify")
			}
			proof := oracleV3Proof{Envelope: oracleV3Envelope{oracleV3EnvelopeBody: envelope, Signature: signature}, Payload: json.RawMessage(encoded)}
			payload, ok := proof.publicPredicate()
			if !ok {
				t.Fatal("synthetic public predicate hash failed to verify")
			}
			if got := payload.agreesWith(sample.fact, "PASS", sample.band, claim, episode, request); got != sample.want {
				t.Fatalf("predicate content agreement = %t, want %t", got, sample.want)
			}
		})
	}
}

func TestOracleV3PredicatePinRequiresAuthenticatedPayload(t *testing.T) {
	c, ctx, claim, request, vector := startMedicalV3Test(t)
	if got, err := c.deriveOracleV3Decision(ctx, claim, request, vector); err != nil || got != "AUTO_APPROVE" {
		t.Fatalf("historical fixture lost its original decision: %s", got)
	}
	request.PredicateVersion = oracleV3PredicateVersion
	if got, err := c.deriveOracleV3Decision(ctx, claim, request, vector); err != nil || got != oracleV3PredicateMismatch {
		t.Fatalf("new request without predicate bodies returned %s", got)
	}
}

func TestOracleV3PublicPredicateRejectsPrivateFields(t *testing.T) {
	_, err := decodeOracleV3PublicPredicate(json.RawMessage(`{"hospitalId":"hospital","kind":"LICENCE","patientReference":"private","status":"ACTIVE","validFrom":"2026-11-01","validUntil":"2026-12-01"}`))
	if err == nil {
		t.Fatal("a public licence predicate accepted a private field")
	}
}

func TestOracleV3PublicPredicateVerifiedRounds(t *testing.T) {
	fixture := predicateReadyMedicalV3Fixture(t)
	for _, sample := range []struct {
		round int
		want  string
	}{{1, "REQUEST_EVIDENCE"}, {2, "AUTO_APPROVE"}} {
		c, ctx := medicalTestContext()
		claim := oracleV3BenchmarkClaim(t, ctx, fixture)
		request, encoded := oracleV3BenchmarkRequest(t, ctx, claim, fixture, sample.round, oracleV3PredicateVersion)
		vector, err := parseOracleV3Vector(encoded, claim, request)
		requireNoError(t, err)
		got, err := c.deriveOracleV3Decision(ctx, claim, request, vector)
		requireNoError(t, err)
		if got != sample.want {
			t.Fatalf("round %d returned %s, want %s", sample.round, got, sample.want)
		}
		// A modified public preimage is not evidence for its signed digest.
		for index := range vector.Bundles {
			bundle := &vector.Bundles[index]
			if bundle.Envelope.RecordID == "licence-row" {
				bundle.Payload = json.RawMessage(`{"hospitalId":"hospital-a","kind":"LICENCE","status":"SUSPENDED","validFrom":"2029-01-01","validUntil":"2030-01-01"}`)
			}
		}
		got, err = c.deriveOracleV3Decision(ctx, claim, request, vector)
		requireNoError(t, err)
		if got != oracleV3PredicateMismatch {
			t.Fatalf("round %d returned %s for a modified public preimage", sample.round, got)
		}
	}
}
