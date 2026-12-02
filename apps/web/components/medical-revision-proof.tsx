"use client";

import { useEffect, useState } from "react";
import { revisionMatches, type RevisionProof } from "@/lib/fabric/revision-proof";
import { formatEnumLabel } from "@/lib/ui/labels";

export function MedicalRevisionProof({ proof }: { proof: RevisionProof | null | undefined }) {
  const [checked, setChecked] = useState<{ proof: RevisionProof; matches: boolean }>();
  useEffect(() => {
    if (!proof) return;
    let current = true;
    void revisionMatches(proof).then(matches => {
      if (current) setChecked({ proof, matches });
    }).catch(() => {
      if (current) setChecked({ proof, matches: false });
    });
    return () => { current = false; };
  }, [proof]);

  const verified = Boolean(proof && checked?.proof === proof && checked.matches);
  const mismatch = Boolean(proof && checked?.proof === proof && !checked.matches);

  return <div className="medicalSubpanel revisionProofPanel">
    {!proof && <p className="cardNote" role="status">Revision hash check unavailable for this evidence.</p>}
    {proof && checked?.proof !== proof && <p className="cardNote" role="status">Checking public revision hash…</p>}
    {verified && <p className="statusSuccess" role="status">Episode facts match the public revision hash.</p>}
    {mismatch && <p className="formError" role="alert">Episode facts do not match the public revision hash.</p>}
    {proof && <p>{formatEnumLabel(proof.service)} · Service {proof.serviceDate} · Admission {proof.admissionDate} · Discharge {proof.dischargeDate} · Invoice {proof.invoiceDate}</p>}
    {verified && <p className="cardNote">Verified against the immutable claim revision digest.</p>}
  </div>;
}
