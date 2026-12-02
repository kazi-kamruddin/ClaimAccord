"use client";

import { useState } from "react";
import { StatusBadge } from "@/components/status-badge";
import type { verifyExplanation } from "@/lib/oracle/explanation-receipt";
import { formatActorLabel, formatEnumLabel } from "@/lib/ui/labels";

type Explanation = ReturnType<typeof verifyExplanation>;
type ExplanationV2 = { protocolVersion: "v2"; workers: Array<{ oracleId: string; verified: boolean; retrievalPath?: string;
  explanation?: { contributions?: Record<string, number> }; outOfDistribution?: { distance?: number } }> };

const retrievalLabels: Record<string, string> = {
  DIRECT: "Direct source",
  MIRROR: "Mirror feed",
  ORACLE_PEER_AND_SIGNED_FEEDS: "Oracle peer and signed feeds",
};

const formatUnitsPercent = (units: number) => `${(units / 10_000_000).toFixed(2)}%`;

export function OracleExplanation({ requestId }: { requestId: string }) {
  const [data, setData] = useState<Explanation | ExplanationV2>();
  const [state, setState] = useState<"idle" | "loading" | "unavailable">("idle");

  async function load() {
    setState("loading");
    try {
      const response = await fetch(`/api/medical/explanation/${encodeURIComponent(requestId)}`, { cache: "no-store" });
      if (!response.ok) throw new Error();
      setData(await response.json() as Explanation | ExplanationV2);
      setState("idle");
    } catch {
      setState("unavailable");
    }
  }

  if (!data) return <div className="medicalButtonGroup">
    <button type="button" className="secondary button" disabled={state === "loading"} aria-busy={state === "loading"} onClick={() => void load()}>Read Oracle explanation</button>
    {state === "loading" && <span className="cardNote" role="status">Loading explanation…</span>}
    {state === "unavailable" && <span className="formError" role="alert">Explanation unavailable.</span>}
  </div>;

  if ("protocolVersion" in data) return <div className="medicalSubpanel oracleExplanationPanel">
    <h4>Oracle verification diagnostics</h4>
    <ul>{data.workers.map(worker => <li key={worker.oracleId}>
      {formatActorLabel(worker.oracleId)} · {worker.verified ? "Matches ledger verification digest" : "Receipt unavailable or does not match the ledger"}
      {worker.retrievalPath && ` · ${retrievalLabels[worker.retrievalPath] ?? formatEnumLabel(worker.retrievalPath)}`}
      {worker.verified && worker.outOfDistribution?.distance !== undefined && worker.outOfDistribution.distance > 8.8 &&
        <p className="evidenceWarning">Unusual billing profile detected — routed for panel review.</p>}
      {worker.verified && worker.explanation?.contributions && <ul aria-label="Largest model contributions">
        {Object.entries(worker.explanation.contributions).sort((left, right) => Math.abs(right[1]) - Math.abs(left[1])).slice(0, 5)
          .map(([feature, contribution]) => <li key={feature}>{formatEnumLabel(feature)} · <span className="tabular-nums">{contribution.toFixed(4)}</span></li>)}
      </ul>}
    </li>)}</ul>
  </div>;

  return <div className="medicalSubpanel oracleExplanationPanel">
    <h4>Oracle explanation</h4>
    <p className={data.verified ? "statusSuccess" : "evidenceWarning"} role="status">
      <StatusBadge status={data.verified ? "VERIFIED" : "INVALID"} label={data.verified ? "Verified against ledger" : "Explanation unverified"} />{" "}
      · <span className="tabular-nums">{data.matchingWorkers}</span> matching {data.matchingWorkers === 1 ? "node" : "nodes"}
    </p>
    <p>Reflects the consensus risk factors recorded by the verification quorum for this claim.</p>
    {data.scoreUnits !== null && <p>Risk score <span className="tabular-nums">{formatUnitsPercent(data.scoreUnits)}</span>{data.thresholdUnits !== null && <> · Review threshold <span className="tabular-nums">{formatUnitsPercent(data.thresholdUnits)}</span></>}</p>}
    {data.ood.outOfRange && <p className="evidenceWarning">Unusual billing profile detected — routed for panel review (distance <span className="tabular-nums">{data.ood.distance?.toFixed(2)}</span>, threshold <span className="tabular-nums">{data.ood.threshold.toFixed(2)}</span>).</p>}
    {data.topContributions.length > 0 && <ul aria-label="Top model contributions">{data.topContributions.map(({ feature, contribution }) =>
      <li key={feature}>{formatEnumLabel(feature)} · <span className="tabular-nums">{contribution.toFixed(4)}</span> risk factor impact</li>)}</ul>}
    {data.mandatoryHits.length > 0 && <p>Mandatory review signals · {data.mandatoryHits.map(hit => hit.toLowerCase().replaceAll("_", " ")).join(", ")}</p>}
  </div>;
}
