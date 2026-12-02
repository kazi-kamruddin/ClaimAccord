"use client";

import { useEffect, useState } from "react";
import { BentoCard, EmptyState } from "./ui/surfaces";
import { StatusBadge } from "@/components/status-badge";
import type { BankAccountLinkRequest, BankAccountReference, BankMandate, PremiumCollection } from "@/lib/fabric/types";
import { formatBdt, maskAccountNumber } from "@/lib/banking/premium-schedule";
import { postWorkflow, readJson, shortId } from "@/lib/banking/client";
import { bankDisplayName } from "@/lib/ui/labels";

type CenterPolicy = {
  id: string; packageId: string; status: string; createdAt: string; startDate: string; endDate: string; premiumMinor: number;
  paidThroughDate: string; nextPremiumDueDate: string; bankIds: string[];
  nextInstallment: { start: string; end: string; amountMinor: number } | null;
  coverStartDate: string; reinstatedDate: string; standing: { canPay: boolean; note: string };
  insurerAccount: { id: string; bankId: string; accountLabel: string; maskedAccount: string } | null;
};
type CenterView = {
  banks: { id: string; name: string }[];
  accounts: Omit<BankAccountReference, "accountTokenHash">[];
  links: BankAccountLinkRequest[];
  policies: CenterPolicy[];
  mandates: BankMandate[];
  collections: PremiumCollection[];
};
export type PreparedPremiumPayment = {
  policyId: string; sourceAccountId: string; destinationAccountId: string; transferId: string; paymentId: string;
  periodStartDate: string; periodEndDate: string; amountBdt: string; externalReference: string;
  /** Account name and masked number, for display only. */
  sourceLabel?: string;
};

async function fetchCenter() {
  return readJson<CenterView>(await fetch("/api/banking/premium-center", { cache: "no-store" }));
}

export function PremiumCenter({ onPreparePayment }: { onPreparePayment: (payment: PreparedPremiumPayment) => void }) {
  const [view, setView] = useState<CenterView | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [link, setLink] = useState({ bankId: "", accountLabel: "", lastDigits: "" });
  const [choice, setChoice] = useState<Record<string, string>>({});
  const [showAll, setShowAll] = useState(false);

  function show(next: CenterView) {
    setView(next);
    setLink((current) => current.bankId ? current : { ...current, bankId: next.banks[0]?.id ?? "" });
  }
  const load = async () => show(await fetchCenter());

  useEffect(() => {
    let active = true;
    fetchCenter().then((next) => { if (active) show(next); })
      .catch((cause: unknown) => { if (active) setError(cause instanceof Error ? cause.message : "Premium details are unavailable"); });
    const changed = () => {
      fetchCenter().then((next) => { if (active) { show(next); setError(""); setMessage("Policies and balances updated from the ledger."); } }).catch(() => undefined);
    };
    window.addEventListener("block-insure:coverage-changed", changed);
    return () => { active = false; window.removeEventListener("block-insure:coverage-changed", changed); };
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

  const accountsFor = (policy: CenterPolicy) => (view?.accounts ?? []).filter((account) => account.status === "VERIFIED" && policy.bankIds.includes(account.bankId));
  const selectedAccount = (policy: CenterPolicy) => choice[policy.id] || accountsFor(policy)[0]?.id || "";
  // Show the newest accounts and policies first.
  const limit = showAll ? Number.POSITIVE_INFINITY : 4;
  const nonLinkedLinks = view?.links.filter((item) => item.status !== "LINKED") ?? [];
  const hidden = Math.max(0, (view?.accounts.length ?? 0) - 4) + Math.max(0, nonLinkedLinks.length - 4) + Math.max(0, (view?.policies.length ?? 0) - 4);

  return <BentoCard className="workCard workCardWide premiumCenter" id="premium-center" aria-label="My bank and premiums">
    <h2>My bank and premiums</h2>
    <p className="cardNote">Pay each premium from a linked bank account using a one-time code, or authorize automatic recurring collection.</p>
    {message && <p className="statusSuccess" role="status">{message}</p>}
    {error && <p className="formError" role="alert">{error}</p>}

    <h3>Linked bank accounts</h3>
    {!view && !error && <p className="cardNote" role="status">Loading linked accounts and policies…</p>}
    {view && view.accounts.length === 0 && nonLinkedLinks.length === 0 && <EmptyState>No linked account yet. Request an account link below to get started.</EmptyState>}
    {view?.accounts.slice(0, limit).map((account) => <div className="queueItem" key={account.id}>
      <div><div className="queueTitle"><strong>{account.accountLabel} · {account.maskedAccount}</strong><StatusBadge status={account.status} /></div>
        <p>{bankDisplayName(account.bankId, view.banks)} · balance <span className="tabular-nums">{formatBdt(account.balanceMinor)}</span></p></div>
    </div>)}
    {nonLinkedLinks.slice(0, limit).map((item) => <div className="queueItem" key={item.id}>
      <div><div className="queueTitle"><strong>Link request · {item.accountLabel} · {item.maskedAccount}</strong><StatusBadge status={item.status} /></div><p>{bankDisplayName(item.bankId, view?.banks)}</p></div>
      {item.status === "PENDING" && <button type="button" className="secondary button" disabled={busy} aria-busy={busy}
        onClick={() => void act("Link request canceled.", () => postWorkflow({ operation: "cancelBankAccountLink", id: item.id }))}>Cancel request</button>}
    </div>)}
    <form className="evidenceFields premiumLinkForm" onSubmit={(event) => {
      event.preventDefault();
      void act("Link request submitted for bank verification.", async () => {
        await postWorkflow({
          operation: "requestBankAccountLink", id: shortId("bank-link"), bankId: link.bankId,
          accountLabel: link.accountLabel.trim(), maskedAccount: maskAccountNumber(link.lastDigits),
        });
        setLink((current) => ({ ...current, accountLabel: "", lastDigits: "" }));
      });
    }}>
      <label>Bank<select aria-label="Bank" disabled={busy} value={link.bankId} onChange={(event) => setLink({ ...link, bankId: event.target.value })}>
        {view?.banks.map((bank) => <option key={bank.id} value={bank.id}>{bank.name}</option>)}
      </select></label>
      <label>Account nickname<input required maxLength={80} disabled={busy} value={link.accountLabel} onChange={(event) => setLink({ ...link, accountLabel: event.target.value })} placeholder="Salary account" /></label>
      <label>Last digits of the account<input required inputMode="numeric" maxLength={6} disabled={busy} value={link.lastDigits} onChange={(event) => setLink({ ...link, lastDigits: event.target.value.replace(/\D/g, "") })} placeholder="1234" /></label>
      <div className="evidenceActions"><button type="submit" className="primary button" disabled={busy || !link.bankId} aria-busy={busy}>{busy ? "Submitting…" : "Request account link"}</button></div>
    </form>

    <h3>My policies</h3>
    {view && view.policies.length === 0 && <EmptyState>No policies yet. Select a published coverage package on the Policies page to enroll.</EmptyState>}
    {view?.policies.slice(0, limit).map((policy) => {
      const accounts = accountsFor(policy);
      const sourceAccountId = selectedAccount(policy);
      const mandates = view.mandates.filter((mandate) => mandate.policyId === policy.id);
      const live = mandates.find((mandate) => ["PENDING", "ACTIVE"].includes(mandate.status));
      const collections = view.collections.filter((collection) => collection.policyId === policy.id).slice(-4);
      const supportedBanks = policy.bankIds.map((bankId) => bankDisplayName(bankId, view.banks)).join(" or ");
      return <div className="queueItem premiumPolicy" key={policy.id}>
        <div className="queueTitle"><strong>{policy.id} · <span className="tabular-nums">{formatBdt(policy.premiumMinor)}</span> per installment</strong><StatusBadge status={policy.status} /></div>
        <p>Term {policy.startDate} to {policy.endDate} · cover from {policy.coverStartDate || "the first premium payment"}{policy.reinstatedDate ? ` · reinstated ${policy.reinstatedDate}` : ""} · {policy.paidThroughDate ? `paid through ${policy.paidThroughDate}` : "not yet paid"} · next due {policy.nextPremiumDueDate || policy.startDate}</p>
        {policy.standing.note && <p className={policy.standing.canPay ? "cardNote" : "evidenceWarning"}>{policy.standing.note}</p>}
        {accounts.length === 0 ? <p className="evidenceWarning">Link an account at {supportedBanks || "a partner bank"} to pay this policy.</p> : <>
          <label>Pay from<select aria-label="Pay from" disabled={busy} value={sourceAccountId} onChange={(event) => setChoice({ ...choice, [policy.id]: event.target.value })}>
            {accounts.map((account) => <option key={account.id} value={account.id}>{account.accountLabel} {account.maskedAccount} ({formatBdt(account.balanceMinor)})</option>)}
          </select></label>
          <div className="evidenceActions">
            <button type="button" className="primary button" disabled={busy || !policy.standing.canPay || !policy.nextInstallment || !policy.insurerAccount}
              onClick={() => {
                if (!policy.nextInstallment || !policy.insurerAccount) return;
                const tag = shortId("premium");
                const source = accounts.find((account) => account.id === sourceAccountId);
                onPreparePayment({
                  policyId: policy.id, sourceAccountId, destinationAccountId: policy.insurerAccount.id,
                  sourceLabel: source?.accountLabel ? `${source.accountLabel} ${source.maskedAccount}` : undefined,
                  transferId: `transfer-${tag}`, paymentId: `payment-${tag}`,
                  periodStartDate: policy.nextInstallment.start, periodEndDate: policy.nextInstallment.end,
                  amountBdt: (policy.nextInstallment.amountMinor / 100).toFixed(2), externalReference: `otp-${tag}`,
                });
                setMessage(`Installment ${policy.nextInstallment.start} to ${policy.nextInstallment.end} is ready below. Request the code, then authorize.`);
              }}>{policy.status === "PENDING_PAYMENT" ? "Pay first premium now" : "Pay next installment by OTP"}</button>
            {!live && <button type="button" className="secondary button" disabled={busy || !policy.standing.canPay} aria-busy={busy}
              onClick={() => void act("Automatic payment requested. Your bank will confirm the mandate.", () => postWorkflow({
                operation: "requestBankMandate", id: shortId("mandate"), policyId: policy.id, accountReferenceId: sourceAccountId, expiryDate: policy.endDate,
              }))}>Set up automatic EFT payment</button>}
            {live && <button type="button" className="secondary button" disabled={busy} aria-busy={busy}
              onClick={() => void act("Automatic payment canceled.", () => postWorkflow({ operation: "cancelBankMandate", id: live.id }))}>Cancel automatic payment</button>}
          </div>
          {!policy.insurerAccount && <p className="evidenceWarning">The insurer does not yet have a verified premium account at this bank.</p>}
        </>}
        {mandates.map((mandate) => <p key={mandate.id}><StatusBadge status={mandate.status} /> EFT mandate {mandate.id} · next debit {mandate.nextDebitDate || "—"} · until {mandate.expiryDate}</p>)}
        {collections.map((collection) => <p key={collection.id}><StatusBadge status={collection.status} /> Collection due {collection.dueDate} · attempts {collection.attemptCount}{collection.failureCode ? ` · ${collection.failureCode.replaceAll("_", " ").toLowerCase()}` : ""}</p>)}
      </div>;
    })}
    <div className="evidenceActions">
      <button type="button" className="secondary button" disabled={busy} aria-busy={busy} onClick={() => void act("Coverage updated.", async () => undefined)}>Refresh</button>
      {(hidden > 0 || showAll) && <button type="button" className="secondary button" onClick={() => setShowAll(!showAll)}>{showAll ? "Show newest only" : `Show ${hidden} older records`}</button>}
    </div>
  </BentoCard>;
}
