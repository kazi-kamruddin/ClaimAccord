package insurance

import (
	"encoding/json"
	"fmt"
	"math"
	"slices"
	"time"

	"github.com/hyperledger/fabric-contract-api-go/v2/contractapi"
)

const medicalV3GovernanceKey = "active"

type MedicalV3Policy struct {
	Revision                 int `json:"revision"`
	EvidenceWindowSeconds    int `json:"evidenceWindowSeconds"`
	PanelAdmissionsPerWindow int `json:"panelAdmissionsPerWindow"`
}

type MedicalV3PolicyProposal struct {
	ID     string          `json:"id"`
	Status string          `json:"status"`
	Policy MedicalV3Policy `json:"policy"`
}

func medicalV3OptionalState[T any](ctx contractapi.TransactionContextInterface, kind, id string) (T, bool, error) {
	var result T
	key, err := stateKey(ctx, kind, id)
	if err != nil {
		return result, false, err
	}
	data, err := ctx.GetStub().GetState(key)
	if err != nil {
		return result, false, fmt.Errorf("read %s %s: %w", kind, id, err)
	}
	if data == nil {
		return result, false, nil
	}
	if err := json.Unmarshal(data, &result); err != nil {
		return result, false, fmt.Errorf("decode %s %s: %w", kind, id, err)
	}
	return result, true, nil
}

func readMedicalV3Policy(ctx contractapi.TransactionContextInterface) (*MedicalV3Policy, error) {
	policy, found, err := medicalV3OptionalState[MedicalV3Policy](ctx, "medicalV3Policy", medicalV3GovernanceKey)
	if err != nil {
		return nil, err
	}
	if !found {
		return nil, fmt.Errorf("medical v3 policy is not configured")
	}
	return &policy, nil
}

func (c *Contract) ReadMedicalV3Policy(ctx contractapi.TransactionContextInterface) (*MedicalV3Policy, error) {
	return readMedicalV3Policy(ctx)
}

func (c *Contract) ProposeMedicalV3Policy(ctx contractapi.TransactionContextInterface, id string, evidenceWindowSeconds, panelAdmissionsPerWindow int) (*MedicalV3PolicyProposal, error) {
	if _, err := requireIdentity(ctx, "InsurerMSP", "insurerAdmin"); err != nil {
		return nil, err
	}
	if evidenceWindowSeconds < 2 || int64(evidenceWindowSeconds) > math.MaxInt64/int64(time.Second) ||
		panelAdmissionsPerWindow < 1 || int64(panelAdmissionsPerWindow) > oracleV2SafeInteger {
		return nil, fmt.Errorf("invalid medical v3 policy settings")
	}
	current, _, err := medicalV3OptionalState[MedicalV3Policy](ctx, "medicalV3Policy", medicalV3GovernanceKey)
	if err != nil {
		return nil, err
	}
	if int64(current.Revision) >= oracleV2SafeInteger {
		return nil, fmt.Errorf("medical v3 policy revision limit reached")
	}
	proposal := &MedicalV3PolicyProposal{
		ID: id, Status: "PROPOSED",
		Policy: MedicalV3Policy{Revision: current.Revision + 1, EvidenceWindowSeconds: evidenceWindowSeconds,
			PanelAdmissionsPerWindow: panelAdmissionsPerWindow},
	}
	if err := putState(ctx, "medicalV3PolicyProposal", id, proposal); err != nil {
		return nil, err
	}
	return proposal, emit(ctx, "MedicalV3PolicyProposed", proposal)
}

func (c *Contract) ApproveMedicalV3Policy(ctx contractapi.TransactionContextInterface, id string) (*MedicalV3Policy, error) {
	if _, err := requireIdentity(ctx, "AuditorMSP", "auditor"); err != nil {
		return nil, err
	}
	proposal, err := getState[MedicalV3PolicyProposal](ctx, "medicalV3PolicyProposal", id)
	if err != nil {
		return nil, err
	}
	current, _, err := medicalV3OptionalState[MedicalV3Policy](ctx, "medicalV3Policy", medicalV3GovernanceKey)
	if err != nil {
		return nil, err
	}
	if proposal.Status != "PROPOSED" || proposedRevisionInvalid(current.Revision, proposal.Policy.Revision) {
		return nil, fmt.Errorf("medical v3 policy proposal is stale or already decided")
	}
	if err := overwriteAsset(ctx, "medicalV3Policy", medicalV3GovernanceKey, &proposal.Policy); err != nil {
		return nil, err
	}
	proposal.Status = "APPROVED"
	if err := overwriteAsset(ctx, "medicalV3PolicyProposal", id, proposal); err != nil {
		return nil, err
	}
	return &proposal.Policy, emit(ctx, "MedicalV3PolicyActivated", proposal)
}

func proposedRevisionInvalid(current, next int) bool {
	return next <= current || next-current != 1
}

type medicalV3PanelWindow struct {
	Cap      int `json:"cap"`
	Admitted int `json:"admitted"`
}

type medicalV3PanelQueue struct {
	Head int64 `json:"head"`
	Tail int64 `json:"tail"`
}

type medicalV3PanelEntry struct {
	ClaimID      string `json:"claimId"`
	ClaimVersion int    `json:"claimVersion"`
	HeldDay      string `json:"heldDay"`
}

func medicalV3Window(ctx contractapi.TransactionContextInterface, day string) (*medicalV3PanelWindow, error) {
	window, found, err := medicalV3OptionalState[medicalV3PanelWindow](ctx, "medicalV3PanelWindow", day)
	if err != nil {
		return nil, err
	}
	if !found {
		policy, err := readMedicalV3Policy(ctx)
		if err != nil {
			return nil, err
		}
		window.Cap = policy.PanelAdmissionsPerWindow
	}
	return &window, nil
}

func routeMedicalV3Panel(ctx contractapi.TransactionContextInterface, claim *Claim, timestamp string) error {
	now, err := time.Parse(time.RFC3339Nano, timestamp)
	if err != nil {
		return fmt.Errorf("parse v3 panel timestamp: %w", err)
	}
	day := now.UTC().Format(time.DateOnly)
	window, err := medicalV3Window(ctx, day)
	if err != nil {
		return err
	}
	queue, _, err := medicalV3OptionalState[medicalV3PanelQueue](ctx, "medicalV3PanelQueue", medicalV3GovernanceKey)
	if err != nil {
		return err
	}
	// Even a fresh window cannot bypass the existing FIFO. An empty queue
	// may consume a slot directly. The point read and write on the day key
	// make concurrent admissions conflict under Fabric MVCC.
	if queue.Head == queue.Tail && window.Admitted < window.Cap {
		window.Admitted++
		if err := overwriteAsset(ctx, "medicalV3PanelWindow", day, window); err != nil {
			return err
		}
		claim.Status = "MEDICAL_REVIEW_REQUIRED"
		return nil
	}
	if queue.Tail >= oracleV2SafeInteger {
		return fmt.Errorf("medical v3 panel queue limit reached")
	}
	queue.Tail++
	entry := medicalV3PanelEntry{ClaimID: claim.ID, ClaimVersion: claim.Version, HeldDay: day}
	if err := putState(ctx, "medicalV3PanelEntry", fmt.Sprintf("entry-%d", queue.Tail), entry); err != nil {
		return err
	}
	if err := overwriteAsset(ctx, "medicalV3PanelQueue", medicalV3GovernanceKey, queue); err != nil {
		return err
	}
	claim.Status = "HELD"
	return nil
}

func (c *Contract) AdmitHeldMedicalClaim(ctx contractapi.TransactionContextInterface, claimID string) (*Claim, error) {
	if _, err := requireIdentity(ctx, "InsurerMSP", "insurerAdmin"); err != nil {
		return nil, err
	}
	queue, _, err := medicalV3OptionalState[medicalV3PanelQueue](ctx, "medicalV3PanelQueue", medicalV3GovernanceKey)
	if err != nil {
		return nil, err
	}
	if queue.Head >= queue.Tail {
		return nil, fmt.Errorf("medical v3 panel queue is empty")
	}
	entry, err := getState[medicalV3PanelEntry](ctx, "medicalV3PanelEntry", fmt.Sprintf("entry-%d", queue.Head+1))
	if err != nil {
		return nil, err
	}
	if entry.ClaimID != claimID {
		return nil, fmt.Errorf("held claim is not first in the medical v3 panel queue")
	}
	now, err := ledgerNow(ctx)
	if err != nil {
		return nil, err
	}
	day := now.UTC().Format(time.DateOnly)
	if day <= entry.HeldDay {
		return nil, fmt.Errorf("held claim requires a later UTC panel window")
	}
	claim, err := c.ReadClaim(ctx, claimID)
	if err != nil {
		return nil, err
	}
	if claim.Status != "HELD" || claim.Version != entry.ClaimVersion || claim.EpisodeID == "" || claim.CurrentReviewID != "" {
		return nil, fmt.Errorf("claim no longer matches the held medical v3 version")
	}
	window, err := medicalV3Window(ctx, day)
	if err != nil {
		return nil, err
	}
	if window.Admitted >= window.Cap {
		return nil, fmt.Errorf("medical v3 panel capacity is exhausted for the UTC window")
	}
	window.Admitted++
	queue.Head++
	if err := overwriteAsset(ctx, "medicalV3PanelWindow", day, window); err != nil {
		return nil, err
	}
	if err := overwriteAsset(ctx, "medicalV3PanelQueue", medicalV3GovernanceKey, queue); err != nil {
		return nil, err
	}
	claim.Status, claim.UpdatedAt = "MEDICAL_REVIEW_REQUIRED", now.Format(time.RFC3339Nano)
	if err := overwriteAsset(ctx, "claim", claimID, claim); err != nil {
		return nil, err
	}
	return claim, emit(ctx, "MedicalHeldClaimAdmitted", claim)
}

type OracleSubjectRevocationProposal struct {
	SubjectID    string   `json:"subjectId"`
	KeyVersion   int      `json:"keyVersion"`
	ReasonHash   string   `json:"reasonHash"`
	ApprovedMSPs []string `json:"approvedMsps"`
}

func validOracleSubjectRevocation(subjectID string, keyVersion int) bool {
	return idPattern.MatchString(subjectID) && len(subjectID) <= 115 && keyVersion >= 1 && keyVersion <= 999999999
}

func oracleRevocationAuthority(ctx contractapi.TransactionContextInterface) (string, error) {
	_, msp, role, err := identityDetails(ctx)
	if err != nil {
		return "", err
	}
	if (msp == "InsurerMSP" && role == "insurerAdmin") || (msp == "AuditorMSP" && role == "auditor") {
		return msp, nil
	}
	return "", fmt.Errorf("Oracle subject revocation requires Insurer or Auditor authority")
}

func (c *Contract) ProposeOracleSubjectRevocation(ctx contractapi.TransactionContextInterface, subjectID string, keyVersion int, reasonHash string) (*OracleSubjectRevocationProposal, error) {
	if _, err := requireIdentity(ctx, "InsurerMSP", "insurerAdmin"); err != nil {
		return nil, err
	}
	if !validOracleSubjectRevocation(subjectID, keyVersion) || !oracleV2Hash.MatchString(reasonHash) {
		return nil, fmt.Errorf("invalid Oracle subject revocation")
	}
	revoked, err := oracleSubjectRevoked(ctx, OracleRosterSubject{SubjectID: subjectID, KeyVersion: keyVersion})
	if err != nil {
		return nil, err
	}
	if revoked {
		return nil, fmt.Errorf("Oracle subject revocation already exists")
	}
	proposal := &OracleSubjectRevocationProposal{SubjectID: subjectID, KeyVersion: keyVersion, ReasonHash: reasonHash,
		ApprovedMSPs: []string{}}
	if err := putState(ctx, "oracleSubjectRevocationProposal", sourceKey(subjectID, keyVersion), proposal); err != nil {
		return nil, err
	}
	return proposal, emit(ctx, "OracleSubjectRevocationProposed", proposal)
}

func (c *Contract) ReadOracleSubjectRevocationProposal(ctx contractapi.TransactionContextInterface, subjectID string, keyVersion int) (*OracleSubjectRevocationProposal, error) {
	if !validOracleSubjectRevocation(subjectID, keyVersion) {
		return nil, fmt.Errorf("invalid Oracle subject revocation")
	}
	return getState[OracleSubjectRevocationProposal](ctx, "oracleSubjectRevocationProposal", sourceKey(subjectID, keyVersion))
}

func (c *Contract) ApproveOracleSubjectRevocation(ctx contractapi.TransactionContextInterface, subjectID string, keyVersion int) (*OracleSubjectRevocationProposal, error) {
	msp, err := oracleRevocationAuthority(ctx)
	if err != nil {
		return nil, err
	}
	proposal, err := c.ReadOracleSubjectRevocationProposal(ctx, subjectID, keyVersion)
	if err != nil {
		return nil, err
	}
	if slices.Contains(proposal.ApprovedMSPs, msp) {
		return nil, fmt.Errorf("Oracle subject revocation already approved by %s", msp)
	}
	proposal.ApprovedMSPs = append(proposal.ApprovedMSPs, msp)
	slices.Sort(proposal.ApprovedMSPs)
	if err := overwriteAsset(ctx, "oracleSubjectRevocationProposal", sourceKey(subjectID, keyVersion), proposal); err != nil {
		return nil, err
	}
	return proposal, emit(ctx, "OracleSubjectRevocationApproved", proposal)
}
