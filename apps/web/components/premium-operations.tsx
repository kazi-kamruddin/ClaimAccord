"use client";

import { EmptyState } from "./ui/surfaces";

import { useEffect, useState } from "react";
import { StatusBadge } from "@/components/status-badge";
import type { Policy, PremiumCollection } from "@/lib/fabric/types";
import { dhakaToday, formatBdt, premiumStanding } from "@/lib/banking/premium-schedule";
import { postWorkflow, readJson, textHash } from "@/lib/banking/client";

const maxAttempts = 3;

async function fetchRecords() {
  const [collections, policies] = await Promise.all([
    readJson<{ result: PremiumCollection[] }>(await fetch("/api/ledger/collection", { cache: "no-store" })),
    readJson<{ result: Policy[] }>(await fetch("/api/ledger/policy", { cache: "no-store" })),
  ]);
  return { collections: collections.result, policies: policies.result };
}

export function PremiumOperations() {
  const [collections, setCollections] = useState<PremiumCollection[] | null>(null);
  const [policies, setPolicies] = useState<Policy[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const today = dhakaToday();

  function show(records: Awaited<ReturnType<typeof fetchRecords>>) {
    setCollections(records.collections);
    setPolicies(records.policies);
  }
  const load = async () => show(await fetchRecords());
  useEffect(() => {
    let active = true;
    fetchRecords().then((records) => { if (active) show(records); })
      .catch((cause: unknown) => { if (active) setError(cause instanceof Error ? cause.message : "Premium records are unavailable"); });
    return () => { active = false; };
  }, []);

  async function act(label: (result: unknown) => string, task: () => Promise<unknown>) {
    setBusy(true);
    setMessage("");
    setError("");
    try {
      const result = await task();
      await load();
      setMessage(label(result));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The action failed");
    } finally {
      setBusy(false);
    }
  }

  const open = collections?.filter((item) => item.status !== "COMPLETED" && item.status !== "SUPERSEDED").sort((left, right) => left.dueDate.localeCompare(right.dueDate));
  const overdue = policies?.filter((policy) => ["ACTIVE", "GRACE"].includes(policy.status) && policy.nextPremiumDueDate && policy.nextPremiumDueDate <= today);
  // Medical policies whose grace period has ended can only return through reinstatement.
  const reinstatable = policies?.filter((policy) => policy.medicalRulesVersion && today <= policy.endDate &&
    ["ACTIVE", "GRACE", "LAPSED"].includes(policy.status) && !premiumStanding(policy, today).canPay)
    .sort((left, right) => (left.nextPremiumDueDate ?? "").localeCompare(right.nextPremiumDueDate ?? ""));

  return <article className="workCard workCardWide premiumOperationsCard" id="premium-operations" aria-label="Premium operations">
    <h2>Premium collections and policy status</h2>
    <p className="cardNote">Business date {today} (Bangladesh Standard Time). Collections and lapses are processed up to this date only.</p>
    {message && <p className="statusSuccess" role="status">{message}</p>}
    {error && <p className="formError" role="alert">{error}</p>}
    <div className="evidenceActions">
      <button type="button" className="primary button" disabled={busy} aria-busy={busy} onClick={() => void act(
        (result) => {
          const count = Array.isArray(result) ? result.length : 0;
          return `${count} ${count === 1 ? "collection" : "collections"} scheduled for mandates due by ${today}.`;
        },
        () => postWorkflow({ operation: "schedulePremiumCollections", asOfDate: today }))}>Schedule due EFT collections</button>
      <button type="button" className="secondary button" disabled={busy} aria-busy={busy} onClick={() => void act(() => "Schedule updated.", async () => undefined)}>Refresh</button>
    </div>

    <h3>Open collections</h3>
    {!open && !error && <p className="cardNote" role="status">Loading scheduled collections…</p>}
    {open?.length === 0 && <EmptyState>Every scheduled collection is complete.</EmptyState>}
    {open?.map((collection) => <div className="queueItem" key={collection.id}>
      <div><div className="queueTitle"><strong>{collection.policyId} · {formatBdt(collection.amountMinor)} due {collection.dueDate}</strong><StatusBadge status={collection.status} /></div>
        <p>{collection.id} · attempts {collection.attemptCount}/{maxAttempts}{collection.failureCode ? ` · ${collection.failureCode.replaceAll("_", " ").toLowerCase()}` : ""}</p></div>
      {collection.status === "BOUNCED" && <button type="button" className="secondary button" disabled={busy || collection.attemptCount >= maxAttempts} aria-busy={busy}
        onClick={() => void act(() => "Retry queued. The partner bank collects it on the next cycle.", () => postWorkflow({ operation: "retryPremiumCollection", collectionId: collection.id }))}>
        {collection.attemptCount >= maxAttempts ? "No retries left" : "Retry collection"}</button>}
    </div>)}

    <h3>Policies past their due date</h3>
    {!overdue && !error && <p className="cardNote" role="status">Checking policy due dates…</p>}
    {overdue?.length === 0 && <EmptyState>No active policy is past its premium due date.</EmptyState>}
    {overdue?.map((policy) => <div className="queueItem" key={policy.id}>
      <div><div className="queueTitle"><strong>{policy.id} · due {policy.nextPremiumDueDate}</strong><StatusBadge status={policy.status} /></div>
        <p>{policy.policyholderId} · paid through {policy.paidThroughDate || "—"} · {policy.gracePeriodDays ?? 15}-day grace period</p></div>
      <button type="button" className="secondary button" disabled={busy} aria-busy={busy} onClick={() => void act(
        (result) => {
          const next = (result as Policy | undefined)?.status;
          return `Policy is now ${next ? next.toLowerCase().replaceAll("_", " ") : "unchanged"}.`;
        },
        () => postWorkflow({ operation: "advancePolicyLifecycle", id: policy.id, asOfDate: today }))}>Check grace and lapse</button>
    </div>)}

    <h3>Lapsed medical policies</h3>
    <p className="cardNote">Reinstatement starts a new installment today. The customer must pay it today; the lapse gap stays uncovered and waiting periods restart.</p>
    {!reinstatable && !error && <p className="cardNote" role="status">Checking lapsed policies…</p>}
    {reinstatable?.length === 0 && <EmptyState>No medical policy is waiting for reinstatement.</EmptyState>}
    {reinstatable?.map((policy) => <div className="queueItem" key={policy.id}>
      <div><div className="queueTitle"><strong>{policy.id} · paid through {policy.paidThroughDate || "—"}</strong><StatusBadge status={policy.status} /></div>
        <p>{policy.policyholderId} · {formatBdt(policy.premiumMinor)} per installment{policy.reinstatedDate ? ` · last reinstated ${policy.reinstatedDate}` : ""}</p></div>
      <button type="button" className="secondary button" disabled={busy} aria-busy={busy} onClick={() => void act(
        () => "Reinstatement offered for today. The customer can now pay today's installment.",
        async () => postWorkflow({ operation: "reinstatePolicy", id: policy.id, reasonHash: await textHash(`reinstate ${policy.id} ${today}`) }))}>Reinstate from today</button>
    </div>)}
  </article>;
}
