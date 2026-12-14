"use client";

import { useEffect, useState } from "react";
import { EmptyState, MonoHash } from "./ui/surfaces";
import { StatusBadge } from "./status-badge";
import { customerApi, type CustomerView } from "./customer-api";

const queueUrl = "/api/insurer/customers";
type Decision = "approve" | "reject" | "suspend" | "reactivate";

export function CustomerOnboardingQueue() {
  const [customers, setCustomers] = useState<CustomerView[]>();
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    customerApi<{ customers: CustomerView[] }>(queueUrl)
      .then((result) => { if (active) setCustomers(result.customers); })
      .catch((failure: unknown) => {
        if (active) setError(failure instanceof Error ? failure.message : "The customer queue could not be loaded.");
      })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await action();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "The customer update could not be completed.");
    } finally {
      setBusy(false);
    }
  }

  function decide(form: HTMLFormElement | null, memberId: string, action: Decision) {
    if (!form || !form.reportValidity()) return;
    const reason = new FormData(form).get("reason");
    void run(async () => {
      const result = await customerApi<{ customer: CustomerView }>(queueUrl, { action, memberId, reason: reason || undefined });
      setCustomers(current => current?.map(item => item.memberId === memberId ? result.customer : item));
      setMessage({ approve: "Customer approved.", reject: "Profile rejected.", suspend: "Customer suspended.", reactivate: "Customer reactivated." }[action]);
    });
  }

  return <article className="workCard" aria-labelledby="customer-onboarding-heading">
    <h2 id="customer-onboarding-heading">Customer onboarding</h2>
    {message && <p className="statusSuccess" role="status">{message}</p>}
    {error && <p className="formError" role="alert">{error}</p>}
    <button type="button" className="secondary button" disabled={busy} aria-busy={busy || loading} onClick={() => void run(async () => {
      const result = await customerApi<{ customers: CustomerView[] }>(queueUrl);
      setCustomers(result.customers);
    })}>{busy ? "Refreshing…" : "Refresh customers"}</button>
    {loading && !customers && <p className="cardNote" role="status">Loading customer profiles…</p>}
    {customers?.length === 0 && <EmptyState>No customer profiles are waiting or on record.</EmptyState>}
    {customers && customers.length > 0 && <div className="queueList">
      {[...customers].sort((left, right) => Number(right.status === "PENDING_KYC") - Number(left.status === "PENDING_KYC")).map(customer => <article className="queueItem customerQueueEntry" key={customer.memberId} aria-label={customer.memberId}>
        <div className="queueTitle"><strong>{customer.fullName || customer.memberId}</strong><StatusBadge status={customer.status} /></div>
        <dl className="customerCardDetails">
          <dt>Member ID</dt><dd><MonoHash value={customer.memberId} /></dd>
          <dt>Email</dt><dd>{customer.email}</dd>
          {customer.dateOfBirth && <><dt>Date of birth</dt><dd>{customer.dateOfBirth}</dd></>}
          {customer.phone && <><dt>Phone</dt><dd>{customer.phone}</dd></>}
          {customer.address && <><dt>Address</dt><dd>{customer.address}</dd></>}
          {customer.nidLast3 && <><dt>National ID ends in</dt><dd><MonoHash value={customer.nidLast3} /></dd></>}
          <dt>Data-sharing consent</dt><dd>{customer.consent?.dataSharing ? "Given" : "Not recorded"}</dd>
        </dl>
        {customer.duplicateNationalIdOf && <p className="formError" role="note">The same national ID is held by member {customer.duplicateNationalIdOf}. This application cannot be approved while that account is active or suspended.</p>}
        {(customer.status === "PENDING_KYC" || customer.status === "ACTIVE" || customer.status === "SUSPENDED") && <form className="guidedForm" key={`${customer.memberId}-${customer.status}`} onSubmit={event => event.preventDefault()}>
          <label className="wideField">Decision note (optional)<input name="reason" maxLength={300} disabled={busy} /></label>
          <div className="wideField medicalButtonGroup">
            {customer.status === "PENDING_KYC" && <>
              <button type="button" className="primary button" disabled={busy || Boolean(customer.duplicateNationalIdOf)} aria-busy={busy} onClick={event => decide(event.currentTarget.form, customer.memberId, "approve")}>Approve customer</button>
              <button type="button" className="secondary button" disabled={busy} aria-busy={busy} onClick={event => decide(event.currentTarget.form, customer.memberId, "reject")}>Reject customer</button>
            </>}
            {customer.status === "ACTIVE" && <button type="button" className="secondary button" disabled={busy} aria-busy={busy} onClick={event => decide(event.currentTarget.form, customer.memberId, "suspend")}>Suspend customer</button>}
            {customer.status === "SUSPENDED" && <button type="button" className="primary button" disabled={busy} aria-busy={busy} onClick={event => decide(event.currentTarget.form, customer.memberId, "reactivate")}>Reactivate customer</button>}
          </div>
        </form>}
      </article>)}
    </div>}
  </article>;
}
