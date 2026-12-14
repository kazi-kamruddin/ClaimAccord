"use client";

import { StatusBadge } from "@/components/status-badge";
import { EmptyState, MonoHash } from "./ui/surfaces";
import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { oracleGovernanceActions, type GovernanceAction, type GovernanceRole, type GovernanceView } from "@/lib/fabric/oracle-governance";
import { formatActorLabel, formatModelLabel, organizationLabel } from "@/lib/ui/labels";

const endpoint = "/api/medical/oracle-governance";

export function OracleGovernance({ role, fallback }: { role: GovernanceRole; fallback?: ReactNode }) {
  const [data, setData] = useState<GovernanceView>();
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [loadError, setLoadError] = useState("");
  const [action, setAction] = useState<GovernanceAction>(role === "hospitalOfficer" ? "AnchorSourceFeed" : role === "auditor" ? "ApproveSourceIssuer" : "ProposeSourceIssuer");
  const [busy, setBusy] = useState(false);
  const [clock, setClock] = useState(() => Date.now());
  const hasCountdown = role !== "hospitalOfficer" && Boolean(data?.releases.some(r => r.status === "APPROVED" && r.activationEligibleAt));

  useEffect(() => {
    const controller = new AbortController();
    void fetch(endpoint, { signal: controller.signal }).then(async response => {
      if (response.ok) {
        setData(await response.json() as GovernanceView);
        setLoadError("");
      } else {
        setLoadError("Oracle governance records could not be loaded.");
      }
    }).catch((failure: unknown) => {
      if (!controller.signal.aborted && !(failure instanceof DOMException && failure.name === "AbortError")) {
        setLoadError("Could not reach source governance.");
      }
    });
    return () => { controller.abort(); };
  }, []);

  useEffect(() => {
    if (!hasCountdown) return;
    const timer = setInterval(() => setClock(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [hasCountdown]);

  if (loadError && !data) return <section className="workCard workCardWide oracleGovernanceCard"><h2>{role === "hospitalOfficer" ? "Anchor your own signed feed" : "Oracle source and release governance"}</h2><p className="formError" role="alert">{loadError}</p></section>;
  if (!data?.supported) return fallback ?? null;

  const allowed = Object.entries(oracleGovernanceActions).filter(([, entry]) => (entry.roles as GovernanceRole[]).includes(role));
  const selected = oracleGovernanceActions[action];
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    const args = selected.fields.map(({ name }) => String(values.get(name) ?? ""));
    setBusy(true);
    setMessage("");
    setError("");
    try {
      const response = await fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, args }) });
      const body = await response.json();
      if (!response.ok) { setError(body.message ?? "Action could not be confirmed."); return; }
      setMessage("Ledger action confirmed.");
      const refreshed = await fetch(endpoint);
      if (refreshed.ok) setData(await refreshed.json() as GovernanceView);
    } catch { setError("Could not reach source governance."); }
    finally { setBusy(false); }
  }
  return <section className="workCard workCardWide oracleGovernanceCard">
    <h2>{role === "hospitalOfficer" ? "Anchor your own signed feed" : "Oracle source and release governance"}</h2>
    <h3>Issuer keys</h3>
    {data.issuers.length ? <ul>{data.issuers.map(issuer => <li key={`${issuer.issuerId}:${issuer.keyVersion}`}>
      <div className="reviewSummaryRow"><span>{issuer.issuerId} · key {issuer.keyVersion}</span><StatusBadge status={issuer.status ?? "ACTIVE"} />{issuer.approvedMsps?.length ? <span>· {issuer.approvedMsps.map(organizationLabel).join(", ")}</span> : null}</div>
    </li>)}</ul> : <EmptyState>No issuer keys registered.</EmptyState>}
    <h3>Anchored feeds</h3>
    {data.feeds.length ? <ul>{data.feeds.map(feed => <li key={`${feed.issuerId}:${feed.feedVersion}`}>{feed.issuerId} · version {feed.feedVersion} · {feed.root ? <MonoHash value={feed.root} /> : "—"}</li>)}</ul>
      : <EmptyState>No feeds anchored.</EmptyState>}
    {role !== "hospitalOfficer" && <>
      <h3>Oracle rosters</h3>
      {data.rosters.length ? <ul>{data.rosters.map(row => <li key={row.version}><div className="reviewSummaryRow"><span>{row.version}</span><StatusBadge status={row.status ?? "ACTIVE"} /><span>· {row.subjects?.map(subject => formatActorLabel(subject.subjectId)).join(", ")}</span></div></li>)}</ul>
        : <EmptyState>No roster proposed.</EmptyState>}
      <h3>Model releases</h3>
      {data.releases.length ? <ul>{data.releases.map(row => {
        const eligibleAt = Date.parse(row.activationEligibleAt ?? "");
        const remainingSeconds = Number.isFinite(eligibleAt) && clock ? Math.max(0, Math.ceil((eligibleAt - clock) / 1000)) : null;
        return <li key={row.id}><div className="reviewSummaryRow"><span>{row.id}{row.modelVersion && ` · ${formatModelLabel(row.modelVersion)}`}</span><StatusBadge status={row.status ?? "PENDING"} />
          {row.status === "APPROVED" && remainingSeconds !== null && <span className="tabular-nums">· {remainingSeconds ? `Activation in ${remainingSeconds} s` : "Activation window open"}</span>}
        </div></li>;
      })}</ul> : <EmptyState>No model release registered.</EmptyState>}
    </>}
    <form onSubmit={submit} className="workflowForm">
      <label className="guidedActionPicker">Governance action<select value={action} onChange={event => setAction(event.target.value as GovernanceAction)} disabled={busy}>
        {allowed.map(([name, entry]) => <option key={name} value={name}>{entry.label}</option>)}
      </select></label>
      <div key={action} className="guidedForm">{selected.fields.map(field => <label className={"type" in field && field.type === "json" ? "wideField" : undefined} key={field.name}>{field.label}
        {"type" in field && field.type === "json" ? <textarea className="monoJson" name={field.name} placeholder={"placeholder" in field ? field.placeholder : undefined} disabled={busy} spellCheck={false} maxLength={4096} required /> :
          "type" in field && field.type === "select" && "options" in field && field.options ? <select name={field.name} disabled={busy} required={!("optional" in field && field.optional)}>
            {field.options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
          </select> :
          <input name={field.name} maxLength={4096} placeholder={"placeholder" in field ? field.placeholder : undefined} disabled={busy} spellCheck={false} autoComplete="off" required={!("optional" in field && field.optional)}
            inputMode={"type" in field && field.type === "number" ? "numeric" : "text"} />}
      </label>)}</div>
      <button type="submit" disabled={busy} aria-busy={busy} className="primary button">{selected.label}</button>
    </form>
    {message && <p className="statusSuccess" role="status">{message}</p>}
    {error && <p className="formError" role="alert">{error}</p>}
  </section>;
}
