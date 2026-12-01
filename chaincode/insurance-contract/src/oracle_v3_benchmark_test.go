package insurance

import (
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"slices"
	"testing"
)

// The portable fixture contributes genuine signed envelopes and valid claims.
// The remaining leaves are opaque, deterministic hashes for synthetic feed sizes.
func oracleV3BenchmarkFeed(b testing.TB, size int, bundles []*oracleV3Proof) string {
	b.Helper()
	level := make([]string, size)
	for i := range level {
		hash := sha256.Sum256([]byte(fmt.Sprintf("benchmark-leaf-%d", i)))
		level[i] = hex.EncodeToString(hash[:])
	}
	indices := make([]int, len(bundles))
	for i, bundle := range bundles {
		index := size - 1 - i*3
		indices[i] = index
		bundle.Proof = oracleV3MerkleProof{Index: index, Size: size, Siblings: []string{}}
		level[index] = oracleV3BenchmarkDigest(b, "oracle-v3:leaf", bundle.Envelope)
	}
	for len(level) > 1 {
		for i, bundle := range bundles {
			sibling := min(indices[i]^1, len(level)-1)
			bundle.Proof.Siblings = append(bundle.Proof.Siblings, level[sibling])
			indices[i] /= 2
		}
		parents := make([]string, (len(level)+1)/2)
		for i := range parents {
			left, right := level[i*2], level[min(i*2+1, len(level)-1)]
			parents[i] = oracleV3BenchmarkDigest(b, "oracle-v3:node", []string{left, right})
		}
		level = parents
	}
	return level[0]
}

func oracleV3BenchmarkDigest(b testing.TB, domain string, value any) string {
	b.Helper()
	hash, err := oracleV2Digest(domain, value)
	if err != nil {
		b.Fatal(err)
	}
	return hash
}

func oracleV3BenchmarkClaim(b testing.TB, ctx *testContext, fixture medicalV3Fixture) *Claim {
	b.Helper()
	binding := fixture.Binding
	claim := &Claim{ID: binding.ClaimID, Version: binding.ClaimVersion, HospitalID: binding.HospitalID,
		HospitalInvoiceID: binding.InvoiceID, AmountMinor: binding.AmountMinor, IncidentDate: binding.ServiceDate,
		EpisodeID: "episode-v3", EpisodeRevision: 1}
	for _, item := range []struct{ kind, id, value string }{
		{"medicalEpisodeRevision", medicalRevisionKey(claim.EpisodeID, claim.EpisodeRevision), fixture.InvoicePrivate},
		{"medicalOCRSummary", medicalRevisionKey(claim.ID, claim.Version), fixture.ReceiptPrivate},
	} {
		key, err := privateStateKey(ctx, item.kind, item.id)
		if err != nil {
			b.Fatal(err)
		}
		if err := ctx.stub.PutPrivateData(oracleProofCollection, key, []byte(item.value)); err != nil {
			b.Fatal(err)
		}
	}
	return claim
}

func BenchmarkOracleV3Verification(b *testing.B) {
	fixture := readMedicalV3Fixture(b)
	_, ctx := medicalTestContext()
	claim := oracleV3BenchmarkClaim(b, ctx, fixture)
	bundlesByRecord := make(map[string]oracleV3Proof, len(fixture.Bundles))
	for _, bundle := range fixture.Bundles {
		bundlesByRecord[bundle.Envelope.RecordID] = bundle
	}
	invoice := bundlesByRecord["invoice-row"]
	b.Run("envelope-signature", func(b *testing.B) {
		issuer := fixture.Issuers[invoice.Envelope.IssuerID]
		digest := oracleV3BenchmarkDigest(b, "oracle-v3:envelope", invoice.Envelope.oracleV3EnvelopeBody)
		b.ReportAllocs()
		for b.Loop() {
			if !verifyOracleSourceSignature(issuer.PublicKey, invoice.Envelope.Signature, digest) {
				b.Fatal("signed envelope did not verify")
			}
		}
	})
	for _, size := range []int{31, 834, 10_000} {
		b.Run(fmt.Sprintf("merkle/%d-leaves", size), func(b *testing.B) {
			bundle := invoice
			root := oracleV3BenchmarkFeed(b, size, []*oracleV3Proof{&bundle})
			b.ReportAllocs()
			for b.Loop() {
				if !verifyOracleV3Proof(bundle.Envelope, bundle.Proof, root) {
					b.Fatal("Merkle path did not verify")
				}
			}
		})
	}
	for _, name := range []string{"invoiceIssued", "paymentOccurred"} {
		b.Run("binding/"+name, func(b *testing.B) {
			bundle := bundlesByRecord[fixture.Facts[name].Evidence[0]]
			issuer := fixture.Issuers[bundle.Envelope.IssuerID]
			item := oracleV3VerifiedProof{bundle: bundle, issuer: &issuer}
			b.ReportAllocs()
			for b.Loop() {
				if !verifyOracleV3Binding(ctx, name, claim, item) {
					b.Fatal("claim binding did not verify")
				}
			}
		})
	}
	for _, sample := range []struct {
		round int
		want  string
	}{{1, "REQUEST_EVIDENCE"}, {2, "AUTO_APPROVE"}} {
		b.Run(fmt.Sprintf("request/round-%d", sample.round), func(b *testing.B) {
			c, ctx := medicalTestContext()
			claim := oracleV3BenchmarkClaim(b, ctx, fixture)
			request, encoded := oracleV3BenchmarkRequest(b, ctx, claim, fixture, sample.round, 0)
			b.ReportAllocs()
			for b.Loop() {
				vector, err := parseOracleV3Vector(encoded, claim, request)
				if err != nil {
					b.Fatal(err)
				}
				if got, err := c.deriveOracleV3Decision(ctx, claim, request, vector); err != nil || got != sample.want {
					b.Fatalf("got %s, want %s", got, sample.want)
				}
			}
		})
	}
	b.Run("predicate-content", func(b *testing.B) {
		predicateFixture := predicateReadyMedicalV3Fixture(b)
		for _, version := range []int{0, oracleV3PredicateVersion} {
			for _, round := range []int{1, 2} {
				b.Run(fmt.Sprintf("version-%d/round-%d", version, round), func(b *testing.B) {
					c, ctx := medicalTestContext()
					claim := oracleV3BenchmarkClaim(b, ctx, predicateFixture)
					request, encoded := oracleV3BenchmarkRequest(b, ctx, claim, predicateFixture, round, version)
					want := "REQUEST_EVIDENCE"
					if round == 2 {
						want = "AUTO_APPROVE"
					}
					b.ReportAllocs()
					for b.Loop() {
						vector, err := parseOracleV3Vector(encoded, claim, request)
						if err != nil {
							b.Fatal(err)
						}
						got, err := c.deriveOracleV3Decision(ctx, claim, request, vector)
						if err != nil || got != want {
							b.Fatalf("got %s (%v), want %s", got, err, want)
						}
					}
				})
			}
		}
	})
}

func oracleV3BenchmarkRequest(b testing.TB, ctx *testContext, claim *Claim, fixture medicalV3Fixture, round, predicateVersion int) (*OracleRequest, string) {
	b.Helper()
	bundles := slices.Clone(fixture.Bundles)
	if predicateVersion == 0 {
		for i := range bundles {
			bundles[i].Payload = nil
		}
	}
	vector := oracleV3Vector{Schema: "fact-vector-v3", ClaimID: claim.ID, ClaimVersion: claim.Version,
		PolicyVersion: oracleV3Policy, EvidenceRound: round, ThresholdUnits: medicalE4Threshold,
		RiskScoreUnits: 1000, ConformalSet: 3, TariffBand: "IN", ReceiptCheck: "MATCH",
		Facts: make(map[string]OracleV2Fact, len(fixture.Facts))}
	for name, fact := range fixture.Facts {
		vector.Facts[name] = fact
	}
	if round == 1 {
		vector.Facts["paymentOccurred"] = OracleV2Fact{Status: "INSUFFICIENT", Evidence: []string{}}
		bundles = slices.DeleteFunc(bundles, func(bundle oracleV3Proof) bool { return bundle.Envelope.IssuerID == "S-D" })
	}
	manifest := &OracleV2Manifest{Schema: oracleV3ManifestSchema, RequestedAt: fixture.RequestedAt}
	for _, id := range []string{"S-A", "S-B", "S-C", "S-D"} {
		var sourceBundles []*oracleV3Proof
		for i := range bundles {
			if bundles[i].Envelope.IssuerID == id {
				sourceBundles = append(sourceBundles, &bundles[i])
			}
		}
		if len(sourceBundles) == 0 {
			continue
		}
		// Three regulator rows across 60 synthetic sites give 180 leaves.
		// Other issuers are sized for 834 target claims per synthetic site.
		size := 834
		if id == "S-B" {
			size = 180
		}
		feed := fixture.Anchors[id]
		feed.Root = oracleV3BenchmarkFeed(b, size, sourceBundles)
		if err := putState(ctx, oracleV3Feed, sourceKey(id, feed.FeedVersion), &feed); err != nil {
			b.Fatal(err)
		}
		issuer := fixture.Issuers[id]
		if err := putState(ctx, "sourceIssuer", sourceKey(id, issuer.KeyVersion), &issuer); err != nil {
			b.Fatal(err)
		}
		manifest.Pins = append(manifest.Pins, feed.SourceFeedPin)
	}
	vector.Bundles = bundles
	vector.ManifestHash = oracleV3BenchmarkDigest(b, "oracle-v3:manifest", manifest)
	request := &OracleRequest{RequestedAt: fixture.RequestedAt, Manifest: manifest, ManifestHash: vector.ManifestHash,
		PolicyVersion: oracleV3Policy, EvidenceRound: round, ThresholdUnits: medicalE4Threshold, PredicateVersion: predicateVersion}
	encoded, err := oracleV2Canonical(&vector)
	if err != nil {
		b.Fatal(err)
	}
	return request, encoded
}
