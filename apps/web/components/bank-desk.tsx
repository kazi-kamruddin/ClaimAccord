"use client";

import { useEffect, useState } from "react";
import { EmptyState } from "./ui/surfaces";
import { StatusBadge } from "@/components/status-badge";
import type { BankAccountLinkRequest, BankMandate, PremiumCollection } from "@/lib/fabric/types";
import { formatBdt } from "@/lib/banking/premium-schedule";
import { postWorkflow, randomToken, readJson, shortId, textHash } from "@/lib/banking/client";
import { bdtToMinor, nonNegativeBdtToMinor } from "@/lib/workflows/forms";
import { bankDisplayName } from "@/lib/ui/labels";

type AccountDisplay = { id: string; ownerId: string; accountLabel: string; maskedAccount: string; balanceMinor: number } | null;
type DeskView = {
  links: BankAccountLinkRequest[];
  mandates: (BankMandate & { account: AccountDisplay })[];
  collections: (PremiumCollection & { account: AccountDisplay })[];
};

async function fetchDesk() {
  return readJson<DeskView>(await fetch("/api/banking/bank-desk", { cache: "no-store" }));
}

export function BankDesk({ show = "all" }: { show?: "all" | "links" | "collections" }) {
  const [view, setView] = useState<DeskView | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [balances, setBalances] = useState<Record<string, string>>({});
  const [funding, setFunding] = useState<Record<string, string>>({});

  const load = async () => setView(await fetchDesk());
  useEffect(() => {
    let active = true;
    fetchDesk().then((next) => { if (active) setView(next); })
      .catch((cause: unknown) => { if (active) setError(cause instanceof Error ? cause.message : "The bank work queue is unavailable."); });
    return () => { active = false; };
  }, []);

  async function act(label: string, task: () => Promise<unknown>) {
    setBusy(true);
    setMessage("");
    setError("");
    try {
      await task();
      await load();
      setMessage(label);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The action failed");
    } finally {
      setBusy(false);
    }
  }

  const decision = (kind: string, id: string, outcome: string) => textHash(`${kind}:${id}:${outcome}:${new Date().toISOString()}`);

  const title = show === "links" ? "Account link requests" : show === "collections" ? "Pending collections & mandates" : "Bank work queue";
  return <article className="workCard workCardWide bankDeskCard" id="bank-desk" aria-label={title}>
    <h2>{title}</h2>
    {message && <p className="statusSuccess" role="status">{message}</p>}
    {error && <p className="formError" role="alert">{error}</p>}

    {!view && !error && <p className="cardNote" role="status">Loading bank work queue…</p>}
    {show !== "collections" && <>
    {show === "all" && <h3>Account link requests</h3>}
    {view?.links.length === 0 && <EmptyState>No pending link requests.</EmptyState>}
    {view?.links.map((link) => <div className="queueItem" key={link.id}>
      <div><div className="queueTitle"><strong>{link.ownerId} · {link.accountLabel} · {link.maskedAccount}</strong><StatusBadge status={link.status} /></div>
        <p>{bankDisplayName(link.bankId)} · {link.id}</p>
        <label>Verified balance (BDT)<input inputMode="decimal" disabled={busy} value={balances[link.id] ?? "25000.00"} onChange={(event) => setBalances({ ...balances, [link.id]: event.target.value })} /></label>
      </div>
      <div className="evidenceActions">
        <button type="button" className="primary button" disabled={busy} aria-busy={busy} onClick={() => void act(`Account ${link.maskedAccount} linked for ${link.ownerId}.`, async () => postWorkflow({
          operation: "reviewBankAccountLink", id: link.id, outcome: "APPROVE", accountReferenceId: shortId("account"),
          // Generate an opaque vault reference token for the linked account.
          accountTokenHash: await textHash(randomToken("vault")),
          openingBalanceMinor: nonNegativeBdtToMinor(balances[link.id] ?? "25000.00"),
          decisionHash: await decision("bank-link", link.id, "APPROVE"),
        }))}>Verify and link</button>
        <button type="button" className="secondary button" disabled={busy} aria-busy={busy} onClick={() => void act("Link request rejected.", async () => postWorkflow({
          operation: "reviewBankAccountLink", id: link.id, outcome: "REJECT", accountReferenceId: "", accountTokenHash: "", openingBalanceMinor: 0,
          decisionHash: await decision("bank-link", link.id, "REJECT"),
        }))}>Reject</button>
      </div>
    </div>)}

    </>}

    {show !== "links" && <>
    <h3>EFT mandates to review</h3>
    {view?.mandates.length === 0 && <EmptyState>No pending mandates.</EmptyState>}
    {view?.mandates.map((mandate) => <div className="queueItem" key={mandate.id}>
      <div><div className="queueTitle"><strong>{mandate.ownerId} · {formatBdt(mandate.amountMinor)} every {mandate.intervalDays} days</strong><StatusBadge status={mandate.status} /></div>
        <p>From {mandate.account ? `${mandate.account.accountLabel} ${mandate.account.maskedAccount} (${formatBdt(mandate.account.balanceMinor)})` : mandate.accountReferenceId} · first debit {mandate.nextDebitDate} · until {mandate.expiryDate}</p></div>
      <div className="evidenceActions">
        <button type="button" className="primary button" disabled={busy} aria-busy={busy} onClick={() => void act("Mandate approved.", async () => postWorkflow({
          operation: "reviewBankMandate", id: mandate.id, outcome: "APPROVE", decisionHash: await decision("mandate", mandate.id, "APPROVE") }))}>Approve mandate</button>
        <button type="button" className="secondary button" disabled={busy} aria-busy={busy} onClick={() => void act("Mandate rejected.", async () => postWorkflow({
          operation: "reviewBankMandate", id: mandate.id, outcome: "REJECT", decisionHash: await decision("mandate", mandate.id, "REJECT") }))}>Reject</button>
      </div>
    </div>)}

    <h3>Premium collections</h3>
    {view?.collections.length === 0 && <EmptyState>No collections are due. The insurer schedules collections on each billing due date.</EmptyState>}
    {view?.collections.map((collection) => <div className="queueItem" key={collection.id}>
      <div><div className="queueTitle"><strong>{formatBdt(collection.amountMinor)} due {collection.dueDate}</strong><StatusBadge status={collection.status} /></div>
        <p>{collection.account ? `${collection.account.ownerId} · ${collection.account.accountLabel} ${collection.account.maskedAccount} · balance ${formatBdt(collection.account.balanceMinor)}` : collection.mandateId} · attempts {collection.attemptCount}{collection.failureCode ? ` · ${collection.failureCode.replaceAll("_", " ").toLowerCase()}` : ""}</p>
        {collection.status === "BOUNCED" && <p>The insurer decides whether to retry. The customer can also deposit money first.</p>}
        {collection.account && <label>Deposit (BDT)<input inputMode="decimal" disabled={busy} value={funding[collection.id] ?? (collection.amountMinor / 100).toFixed(2)} onChange={(event) => setFunding({ ...funding, [collection.id]: event.target.value })} /></label>}
      </div>
      <div className="evidenceActions">
        {collection.status !== "BOUNCED" && <button type="button" className="primary button" disabled={busy} aria-busy={busy}
          onClick={() => void act("Collection submitted for settlement.", async () => readJson(await fetch("/api/banking/bank-desk", {
            method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "processCollection", collectionId: collection.id }),
          })))}>Collect premium</button>}
        {collection.account && <button type="button" className="secondary button" disabled={busy} aria-busy={busy} onClick={() => void act("Deposit recorded.", async () => {
            const reference = randomToken("deposit");
            return postWorkflow({ operation: "adjustBankAccountBalance", transferId: shortId("deposit"), accountId: collection.account!.id,
              direction: "CREDIT", amountMinor: bdtToMinor(funding[collection.id] ?? (collection.amountMinor / 100).toFixed(2)), externalReferenceHash: await textHash(reference) });
          })}>Record customer deposit</button>}
      </div>
    </div>)}
    </>}
    <div className="evidenceActions"><button type="button" className="secondary button" disabled={busy} aria-busy={busy} onClick={() => void act("Queue refreshed.", async () => undefined)}>Refresh</button></div>
  </article>;
}
