------------------------------ MODULE OracleV3 ------------------------------
EXTENDS Naturals, FiniteSets

CONSTANT Mutation
VARIABLE s

Subjects == 1..3
Quorum == 2
PanelCap == 1
RequiredFacts == {"invoiceIssued", "licenceActiveOnServiceDate",
                  "serviceAccredited", "tariffBand", "receiptConsistent"}
IntegrityFacts == {"licenceActiveOnServiceDate", "serviceAccredited"}
ProofChecks == {"AnchoredRoot", "MerklePath", "Signature", "Binding", "Lineage"}
NonPassStatuses == {"UNVERIFIABLE", "CONTRADICTED", "INSUFFICIENT"}

\* Each profile keeps one selected fault or policy boundary in focus. A
\* round-two fact fault is introduced by the submitted child vector.
RoutingProfiles ==
  {<<"Routing", detail, "", 0>> : detail \in
      {"Legit", "Empty", "Both", "Override", "Overflow", "Exact", "Copy", "Revocation"}}
  \cup UNION {{<<"Routing", detail, "", round>> : detail \in
      {"Fraud", "OOD", "HighRisk", "TariffAbove", "ReceiptMismatch"}} : round \in 1..2}
FactProfiles ==
  UNION {UNION {{<<"FactStatus", fact, status, round>> : status \in NonPassStatuses}
               : fact \in RequiredFacts} : round \in 1..2}
FactProofProfiles ==
  UNION {UNION {{<<"FactProof", fact, check, round>> : check \in ProofChecks}
               : fact \in RequiredFacts} : round \in 1..2}
IntegrityProfiles ==
  UNION {UNION {{<<"Integrity", fact, check, round>> : check \in {"Valid", "Signature"}}
               : fact \in IntegrityFacts} : round \in 1..2}
PaymentProfiles ==
  {<<"PaymentStatus", status, "", 0>> : status \in NonPassStatuses}
  \cup {<<"PaymentProof", check, "", 0>> : check \in ProofChecks}
Scenarios == RoutingProfiles \cup FactProfiles \cup FactProofProfiles
             \cup IntegrityProfiles \cup PaymentProfiles

\* A separate configuration selects an authentic negative licence attestation.
\* The same protocol transitions apply. Its canonical vector claims PASS.
SemanticScenarios == {<<"AttestedNegative", "licenceActiveOnServiceDate", "SUSPENDED", 0>>}

IsRouting(name) == s.scenario[1] = "Routing" /\ s.scenario[2] = name
AtRoutingBoundary(name, round) == IsRouting(name) /\ s.scenario[4] = round
IsFactFault(kind, fact, round) ==
  s.scenario[1] = kind /\ s.scenario[2] = fact /\ s.scenario[4] = round

\* The canonical vectors carry an asserted fact status and references.
\* Proof flags represent the chaincode's independent verification of those
\* references against the request manifest, issuer and ledger.
BaseStatus(fact, round) ==
  CASE IsFactFault("FactStatus", fact, round) -> s.scenario[3]
    [] IsFactFault("Integrity", fact, round) -> "CONTRADICTED"
    [] OTHER -> "PASS"

BaseProof(fact, round) ==
  [check \in ProofChecks |->
    ~(IsFactFault("FactProof", fact, round) /\ s.scenario[3] = check)
    /\ ~(IsFactFault("Integrity", fact, round) /\ s.scenario[3] = check)]

VerifiedBaseFact(fact, round) ==
  \A check \in ProofChecks : BaseProof(fact, round)[check]

AllBaseFactsVerified(round) ==
  \A fact \in RequiredFacts :
    BaseStatus(fact, round) = "PASS" /\ VerifiedBaseFact(fact, round)

AttestationSupportsPass(fact) ==
  ~(s.scenario[1] = "AttestedNegative" /\ s.scenario[2] = fact)

AuthenticatedIntegrityFailure(round) ==
  \E fact \in IntegrityFacts :
    IsFactFault("Integrity", fact, round) /\ VerifiedBaseFact(fact, round)

PaymentStatus(round) ==
  CASE s.scenario[1] = "PaymentStatus" -> s.scenario[2]
    [] round = 1 /\ s.scenario[1] # "PaymentProof" -> "UNVERIFIABLE"
    [] OTHER -> "PASS"

PaymentProof(round) ==
  [check \in ProofChecks |->
    ~(check = "AnchoredRoot" /\ (round = 1 \/ s.bankCount = 0))
    /\ ~(s.scenario[1] = "PaymentProof" /\ s.scenario[2] = check)]

VerifiedPayment(round) ==
  /\ PaymentStatus(round) = "PASS"
  /\ \A check \in ProofChecks : PaymentProof(round)[check]

ConformalSet(round) ==
  CASE AtRoutingBoundary("Fraud", round) -> {"fraud"}
    [] IsRouting("Both") -> {"legit", "fraud"}
    [] IsRouting("Empty") -> {}
    [] OTHER -> {"legit"}

OOD(round) == AtRoutingBoundary("OOD", round)
HighRisk(round) == AtRoutingBoundary("HighRisk", round)
ModelAllows(round) ==
  /\ ~HighRisk(round)
  /\ ~OOD(round)
  /\ ConformalSet(round) # {"fraud"}

TariffAllows(round) == ~AtRoutingBoundary("TariffAbove", round)
ReceiptMatches(round) == ~AtRoutingBoundary("ReceiptMismatch", round)

DeriveDecision(round) ==
  CASE AuthenticatedIntegrityFailure(round) -> "INTEGRITY_FAIL"
    [] ~AllBaseFactsVerified(round) \/ ~TariffAllows(round) \/ ~ReceiptMatches(round)
       \/ (~ModelAllows(round) /\ Mutation # "IgnoreRiskGate") -> "PANEL_REVIEW"
    [] VerifiedPayment(round)
       \/ (Mutation = "IgnorePaymentProof" /\ round = 2 /\ PaymentStatus(round) = "PASS")
       \/ (Mutation = "SkipRoundOnePayment" /\ round = 1) -> "AUTO_APPROVE"
    [] round = 1 \/ Mutation = "AllowAnotherEvidenceRound" -> "REQUEST_EVIDENCE"
    [] OTHER -> "PANEL_REVIEW"

\* Symbolic digest fields have fixed channel and claim version. The round
\* distinguishes request IDs, and "salt" fixes one representative opening.
\* A choice is the exact vector identity within a profile and round. Three
\* distinct references with equal decisions can reveal all three conflicts.
Choices == IF IsRouting("Exact") THEN 1..3 ELSE {1}
Digest(round, subject, choice, decision) == <<round, subject, choice, decision, "salt">>
Owners(subject) == IF IsRouting("Copy") THEN Subjects ELSE {subject}
Proposals(round) ==
  {DeriveDecision(round)}
  \cup IF s.scenario[1] \in {"FactProof", "PaymentProof"}
       THEN {"AUTO_APPROVE"} ELSE {}

PanelRoute(state, decision) ==
  IF state.slots < PanelCap
  THEN [state EXCEPT !.stage = "PANEL", !.slots = @ + 1, !.decision = decision]
  ELSE [state EXCEPT !.stage = "HELD", !.everHeld = TRUE, !.decision = decision]

Init ==
  \E scenario \in Scenarios :
    s = [scenario |-> scenario, stage |-> "COMMIT", round |-> 1, requests |-> 0,
         bankCount |-> 0, commits |-> {}, reveals |-> {}, revoked |-> {},
         decision |-> "PENDING", selected |-> 0, slots |-> 0, panelDay |-> 0,
         everHeld |-> FALSE, admittedAfterHold |-> FALSE]

Actors(rows) == {row[1] : row \in rows}
Digests(rows) == {row[2] : row \in rows}

Commit(subject, digest) ==
  /\ subject \notin s.revoked
  /\ subject \notin Actors(s.commits)
  /\ digest \notin Digests(s.commits) \/ Mutation = "AllowDuplicateDigest"
  /\ s' = [s EXCEPT !.commits = @ \cup {<<subject, digest>>}]

SubmitCommitment ==
  /\ s.stage = "COMMIT"
  /\ \E subject \in Subjects, choice \in Choices, decision \in Proposals(s.round) :
       \E owner \in Owners(subject) : Commit(subject, Digest(s.round, owner, choice, decision))

OpenReveal ==
  /\ s.stage = "COMMIT"
  /\ Actors(s.commits) = Subjects
  /\ s' = [s EXCEPT !.stage = "REVEAL"]

CommitDeadline ==
  /\ s.stage = "COMMIT"
  /\ s' = [s EXCEPT !.stage = "REVEAL"]

EligibleReveals(rows) == {row \in rows : row[1] \notin s.revoked}
ExactCount(rows, choice, decision) ==
  Cardinality({row \in EligibleReveals(rows) : row[2] = choice /\ row[3] = decision})

Finalize(rows, choice, decision) ==
  LET state == [s EXCEPT !.reveals = rows, !.selected = choice, !.decision = decision]
  IN CASE decision = "REQUEST_EVIDENCE" ->
            [state EXCEPT !.stage = "WAIT_PAYMENT", !.requests = @ + 1]
       [] decision = "AUTO_APPROVE" /\ (~IsRouting("Override") \/ Mutation = "IgnorePanelOverride") ->
            [state EXCEPT !.stage = "AUTO_APPROVED"]
       [] OTHER -> PanelRoute(state, decision)

Reveal(subject, choice) ==
  /\ subject \notin s.revoked
  /\ subject \notin Actors(s.reveals)
  /\ LET decision == DeriveDecision(s.round)
         openings == IF Mutation = "IgnoreCommitmentSubject" THEN Subjects ELSE {subject}
         rows == s.reveals \cup {<<subject, choice, decision>>}
         matches == IF Mutation = "CountDecisionOnly"
                    THEN Cardinality({row \in EligibleReveals(rows) : row[3] = decision})
                    ELSE ExactCount(rows, choice, decision)
     IN /\ \E owner \in openings :
               <<subject, Digest(s.round, owner, choice, decision)>> \in s.commits
        /\ s' = IF matches >= Quorum THEN Finalize(rows, choice, decision)
                ELSE IF Actors(rows) = Subjects
                     THEN PanelRoute([s EXCEPT !.reveals = rows], "CONFLICT")
                     ELSE [s EXCEPT !.reveals = rows]

SubmitReveal ==
  /\ s.stage = "REVEAL"
  /\ \E subject \in Subjects, choice \in Choices : Reveal(subject, choice)

RevokeSubject ==
  /\ IsRouting("Revocation")
  /\ s.stage \in {"COMMIT", "REVEAL"}
  /\ \E subject \in Subjects \ s.revoked : s' = [s EXCEPT !.revoked = @ \cup {subject}]

BankConfirms ==
  /\ s.stage = "WAIT_PAYMENT"
  /\ s.requests = 1
  /\ s.bankCount = 0
  /\ s' = [s EXCEPT !.stage = "COMMIT", !.round = 2, !.bankCount = 1,
                   !.commits = {}, !.reveals = {}, !.selected = 0, !.decision = "PENDING"]

\* When fewer than four seconds remain the Bank can no longer open
\* commits. After expiry of the 180-second window an eligible actor can close
\* the waiting child or a child whose commit and reveal are still pending.
BankCutoff ==
  /\ s.stage = "WAIT_PAYMENT"
  /\ s' = [s EXCEPT !.stage = "PAYMENT_CUTOFF"]

EvidenceDeadline ==
  /\ s.stage = "PAYMENT_CUTOFF" \/ (s.round = 2 /\ s.stage \in {"COMMIT", "REVEAL"})
  /\ s' = PanelRoute(s, "TIMEOUT")

RevealDeadline ==
  /\ s.stage = "REVEAL"
  /\ s.round = 1
  /\ s' = PanelRoute(s, "TIMEOUT")

\* An unrelated admission uses the only slot. The tracked claim is the
\* single FIFO entry, so a later UTC window makes its release possible.
FillPanelWindow ==
  /\ IsRouting("Overflow")
  /\ s.stage \in {"COMMIT", "REVEAL", "WAIT_PAYMENT", "PAYMENT_CUTOFF"}
  /\ s.slots = 0
  /\ s' = [s EXCEPT !.slots = PanelCap]

AdvancePanelWindow ==
  /\ s.stage = "HELD"
  /\ s.panelDay = 0
  /\ s' = [s EXCEPT !.panelDay = 1, !.slots = 0]

AdmitHeldClaim ==
  /\ s.stage = "HELD"
  /\ s.panelDay = 1
  /\ s.slots < PanelCap
  /\ s' = [s EXCEPT !.slots = @ + 1, !.admittedAfterHold = TRUE,
                   !.stage = IF Mutation = "ApproveHeldOnRelease" THEN "AUTO_APPROVED" ELSE "PANEL"]

PanelDecides ==
  /\ s.stage = "PANEL"
  /\ \E outcome \in {"PANEL_APPROVED", "PANEL_REJECTED"} :
       s' = [s EXCEPT !.stage = outcome]

Next ==
  \/ SubmitCommitment \/ OpenReveal \/ CommitDeadline \/ SubmitReveal \/ RevokeSubject
  \/ BankConfirms \/ BankCutoff \/ EvidenceDeadline \/ RevealDeadline
  \/ FillPanelWindow \/ AdvancePanelWindow \/ AdmitHeldClaim \/ PanelDecides

Spec ==
  /\ Init
  /\ [][Next]_s
  /\ WF_s(CommitDeadline)
  /\ WF_s(RevealDeadline)
  /\ WF_s(BankCutoff)
  /\ WF_s(EvidenceDeadline)

NoAutoApproveWithoutVerifiedPayment ==
  s.stage = "AUTO_APPROVED" =>
    /\ AllBaseFactsVerified(s.round)
    /\ VerifiedPayment(s.round)

AutoApprovalRequiresAttestedBasePass ==
  s.stage = "AUTO_APPROVED" =>
    \A fact \in RequiredFacts : AttestationSupportsPass(fact)

NoAutoApproveOnFraudSetOODOrHighRisk ==
  s.stage = "AUTO_APPROVED" => ModelAllows(s.round)

NoAutoApproveInRoundOneWithoutPayment ==
  (s.stage = "AUTO_APPROVED" /\ s.round = 1) => VerifiedPayment(1)

AtMostOneEvidenceRound ==
  /\ s.requests <= 1
  /\ s.bankCount <= s.requests
  /\ s.round = 1 + s.bankCount

OverflowNeverApproves ==
  s.everHeld =>
    /\ s.stage # "AUTO_APPROVED"
    /\ (s.stage = "PANEL_APPROVED" => s.admittedAfterHold)

PanelOverridesRespected ==
  IsRouting("Override") => s.stage # "AUTO_APPROVED"

OracleDecisions == {"AUTO_APPROVE", "INTEGRITY_FAIL", "PANEL_REVIEW", "REQUEST_EVIDENCE"}
DecisionBackedByExactQuorum ==
  s.decision \in OracleDecisions =>
    /\ s.selected \in Choices
    /\ ExactCount(s.reveals, s.selected, s.decision) >= Quorum

CommitmentsUnique ==
  /\ Cardinality(s.commits) = Cardinality(Actors(s.commits))
  /\ Cardinality(s.commits) = Cardinality(Digests(s.commits))

CopiedCommitmentCannotContribute ==
  \A row \in s.reveals :
    <<row[1], Digest(s.round, row[1], row[2], row[3])>> \in s.commits

Routed == s.stage \in {"AUTO_APPROVED", "PANEL", "HELD", "PANEL_APPROVED", "PANEL_REJECTED"}
EveryEvidenceRequestTerminates == (s.requests > 0 /\ ~Routed) ~> Routed
DecisionOrPanel == <>Routed
=============================================================================
