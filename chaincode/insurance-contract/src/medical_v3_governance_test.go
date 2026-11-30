package insurance

import (
	"strings"
	"testing"
	"time"

	"google.golang.org/protobuf/types/known/timestamppb"
)

func activateMedicalV3TestPolicy(t *testing.T, c *Contract, ctx *testContext, id string, cap int) {
	t.Helper()
	r1Actor(ctx, "insurerAdmin", "insurer")
	_, err := c.ProposeMedicalV3Policy(ctx, id, 60, cap)
	requireNoError(t, err)
	r1Actor(ctx, "auditor", "auditor-one")
	_, err = c.ApproveMedicalV3Policy(ctx, id)
	requireNoError(t, err)
	r1Actor(ctx, "insurerAdmin", "insurer")
}

func TestMedicalV3PolicyRequiresSeparateApproverAndRejectsStale(t *testing.T) {
	c, ctx := medicalTestContext()
	ctx.stub.channelID = medicalDevLiteChannel
	_, err := c.ReadMedicalV3Policy(ctx)
	requireError(t, err, "not configured")
	_, err = c.ProposeMedicalV3Policy(ctx, "invalid-policy", 1, 0)
	requireError(t, err, "invalid medical v3 policy settings")
	_, err = c.ProposeMedicalV3Policy(ctx, "first-policy", 60, 1)
	requireNoError(t, err)
	_, err = c.ProposeMedicalV3Policy(ctx, "second-policy", 90, 2)
	requireNoError(t, err)
	_, err = c.ApproveMedicalV3Policy(ctx, "first-policy")
	requireError(t, err, "AuditorMSP")

	r1Actor(ctx, "auditor", "auditor-one")
	_, err = c.ApproveMedicalV3Policy(ctx, "first-policy")
	requireNoError(t, err)
	_, err = c.ApproveMedicalV3Policy(ctx, "second-policy")
	requireError(t, err, "stale")
	policy, err := c.ReadMedicalV3Policy(ctx)
	requireNoError(t, err)
	if policy.Revision != 1 || policy.EvidenceWindowSeconds != 60 || policy.PanelAdmissionsPerWindow != 1 {
		t.Fatalf("unexpected active policy: %+v", policy)
	}
}

func TestMedicalV3PanelCapacityHoldsAndAdmitsFIFOInLaterUTCWindows(t *testing.T) {
	c, ctx := medicalTestContext()
	ctx.stub.channelID = medicalDevLiteChannel
	activateMedicalV3TestPolicy(t, c, ctx, "initial-policy", 1)
	day := time.Date(2026, 9, 5, 23, 59, 0, 0, time.UTC)
	route := func(id, wantStatus string, at time.Time) {
		t.Helper()
		ctx.stub.timestamp = timestamppb.New(at)
		claim := &Claim{ID: id, EpisodeID: "episode-one", Version: 1, Status: "ORACLE_PENDING"}
		requireNoError(t, routeMedicalV3Panel(ctx, claim, at.In(dhakaBusinessZone).Format(time.RFC3339Nano)))
		if claim.Status != wantStatus {
			t.Fatalf("%s state = %s, want %s", id, claim.Status, wantStatus)
		}
		requireNoError(t, putState(ctx, "claim", claim.ID, claim))
	}
	route("claim-one", "MEDICAL_REVIEW_REQUIRED", day)
	activateMedicalV3TestPolicy(t, c, ctx, "expanded-policy", 2)
	route("claim-two", "HELD", day)
	route("claim-three", "HELD", day)
	_, err := c.AdmitHeldMedicalClaim(ctx, "claim-two")
	requireError(t, err, "later UTC panel window")

	nextDay := day.Add(time.Minute)
	route("claim-four", "HELD", nextDay)
	_, err = c.AdmitHeldMedicalClaim(ctx, "claim-three")
	requireError(t, err, "not first")
	for _, id := range []string{"claim-two", "claim-three"} {
		admitted, err := c.AdmitHeldMedicalClaim(ctx, id)
		requireNoError(t, err)
		if admitted.Status != "MEDICAL_REVIEW_REQUIRED" {
			t.Fatalf("%s re-admitted to unexpected state: %s", id, admitted.Status)
		}
	}
	_, err = c.AdmitHeldMedicalClaim(ctx, "claim-four")
	requireError(t, err, "later UTC panel window")
	route("claim-five", "HELD", nextDay.Add(time.Hour))
	held, err := c.ReadClaim(ctx, "claim-four")
	requireNoError(t, err)
	if held.Status != "HELD" {
		t.Fatalf("claim-four state = %s, want HELD", held.Status)
	}
	ctx.stub.timestamp = timestamppb.New(nextDay.Add(24 * time.Hour))
	admitted, err := c.AdmitHeldMedicalClaim(ctx, "claim-four")
	requireNoError(t, err)
	if admitted.Status != "MEDICAL_REVIEW_REQUIRED" {
		t.Fatalf("claim-four re-admitted to unexpected state: %s", admitted.Status)
	}
}

func TestGovernedOracleSubjectRevocationRejectsWorkerAndRequiresTwoAuthorities(t *testing.T) {
	c, ctx := medicalTestContext()
	ctx.stub.channelID = medicalDevLiteChannel
	r1Roster(t, c, ctx)
	reason := strings.Repeat("a", 64)
	r1Actor(ctx, "oracle", "oracle2")
	_, err := c.ProposeOracleSubjectRevocation(ctx, "oracle1", 1, reason)
	requireError(t, err, "InsurerMSP")
	_, err = c.ApproveOracleSubjectRevocation(ctx, "oracle1", 1)
	requireError(t, err, "requires Insurer or Auditor")
	requireError(t, c.RevokeOracleSubject(ctx, "oracle1", 1, reason), "requires Insurer or Auditor")

	r1Actor(ctx, "insurerAdmin", "insurer")
	proposal, err := c.ProposeOracleSubjectRevocation(ctx, "oracle1", 1, reason)
	requireNoError(t, err)
	if len(proposal.ApprovedMSPs) != 0 {
		t.Fatal("proposal was created with prior approval")
	}
	_, err = c.ApproveOracleSubjectRevocation(ctx, "oracle1", 1)
	requireNoError(t, err)
	r1Actor(ctx, "insurerAdmin", "insurer-two")
	_, err = c.ApproveOracleSubjectRevocation(ctx, "oracle1", 1)
	requireError(t, err, "already approved by InsurerMSP")
	requireError(t, c.RevokeOracleSubject(ctx, "oracle1", 1, reason), "matching Insurer and Auditor approvals")

	r1Actor(ctx, "auditor", "auditor-one")
	_, err = c.ApproveOracleSubjectRevocation(ctx, "oracle1", 1)
	requireNoError(t, err)
	requireError(t, c.RevokeOracleSubject(ctx, "oracle1", 1, strings.Repeat("b", 64)), "matching Insurer and Auditor approvals")
	requireNoError(t, c.RevokeOracleSubject(ctx, "oracle1", 1, reason))
	revoked, err := oracleSubjectRevoked(ctx, OracleRosterSubject{SubjectID: "oracle1", KeyVersion: 1})
	requireNoError(t, err)
	rotated, err := oracleSubjectRevoked(ctx, OracleRosterSubject{SubjectID: "oracle1", KeyVersion: 2})
	requireNoError(t, err)
	if !revoked || rotated {
		t.Fatalf("unexpected revocation scope: v1=%v v2=%v", revoked, rotated)
	}
}
