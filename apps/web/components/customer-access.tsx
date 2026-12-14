"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { customerApi, type CodeResponse } from "./customer-api";

const title = { signup: "Sign up for an insurance account", login: "Customer sign-in" };

export function CustomerAccess({ mode }: { mode: keyof typeof title }) {
  const [phase, setPhase] = useState<"email" | "code" | "profile" | "received">("email");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [displayCode, setDisplayCode] = useState("");
  const [busy, setBusy] = useState(false);
  const nextControl = useRef<HTMLInputElement>(null);
  const completion = useRef<HTMLParagraphElement>(null);
  const moveFocus = useRef(false);
  const endpoint = mode === "signup" ? "/api/auth/signup" : "/api/auth/login";

  useEffect(() => {
    if (!moveFocus.current) return;
    if (phase === "received") completion.current?.focus();
    else nextControl.current?.focus();
  }, [phase]);

  async function run(action: () => Promise<void>) {
    setError("");
    setBusy(true);
    try {
      await action();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Please try again.");
    } finally {
      setBusy(false);
    }
  }

  function requestCode(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault();
    void run(async () => {
      const result = await customerApi<CodeResponse>(endpoint, { action: "request", email });
      setCode("");
      setDisplayCode(result.displayCode ?? "");
      setMessage(result.message ?? "Check your email for the next step.");
      moveFocus.current = true;
      setPhase("code");
    });
  }

  function verifyCode(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const submittedCode = code.trim();
    void run(async () => {
      const result = await customerApi<{ next?: "complete-profile" }>(endpoint, { action: "verify", email, code: submittedCode });
      setCode("");
      setDisplayCode("");
      setMessage("");
      if (mode === "signup" || result.next === "complete-profile") setPhase("profile");
      else window.location.assign(new URL("/workspace/policyholder", window.location.origin));
    });
  }

  function submitProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    void run(async () => {
      await customerApi("/api/auth/signup", {
        action: "profile",
        fullName: fields.get("fullName"),
        phone: fields.get("phone"),
        dateOfBirth: fields.get("dateOfBirth"),
        nid: fields.get("nid"),
        address: fields.get("address") || undefined,
        dataSharing: fields.has("consent"),
      });
      setPhase("received");
    });
  }

  return (
    <section className="shell signInPanel customerAccess" aria-labelledby="customer-access-heading">
      <h1 className="workspaceTitle" id="customer-access-heading">{title[mode]}</h1>
      {phase === "email" && <form className="guidedForm" onSubmit={requestCode}>
        <label className="wideField">Email address
          <input ref={nextControl} name="email" type="email" autoComplete="email" maxLength={254} value={email} disabled={busy} onChange={event => setEmail(event.target.value)} required />
        </label>
        <button type="submit" className="primary button" disabled={busy} aria-busy={busy}>{busy ? "Sending…" : "Send code"}</button>
      </form>}
      {phase === "code" && <form className="guidedForm" onSubmit={verifyCode}>
        <p className="wideField customerEmail">Email address <strong>{email}</strong></p>
        <label className="wideField">Verification code
          <input ref={nextControl} name="code" type="text" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" minLength={6} maxLength={6} value={code} disabled={busy} onChange={event => setCode(event.target.value)} required />
        </label>
        {displayCode && <p className="wideField statusSuccess">One-time verification code: <output aria-label="One-time verification code"><strong>{displayCode}</strong></output></p>}
        <div className="wideField medicalButtonGroup">
          <button type="submit" className="primary button" disabled={busy} aria-busy={busy}>{busy ? "Verifying…" : mode === "signup" ? "Verify code" : "Sign in"}</button>
          <button type="button" className="secondary button" disabled={busy} aria-busy={busy} onClick={() => requestCode()}>Send another code</button>
          <button type="button" className="secondary button" disabled={busy} onClick={() => {
            setPhase("email");
            setCode("");
            setDisplayCode("");
            setMessage("");
            setError("");
          }}>Change email address</button>
        </div>
      </form>}
      {phase === "profile" && <form className="guidedForm" onSubmit={submitProfile}>
        <label>Full name<input ref={nextControl} name="fullName" autoComplete="name" maxLength={120} disabled={busy} required /></label>
        <label>Phone<input name="phone" type="tel" autoComplete="tel" maxLength={32} disabled={busy} required /></label>
        <label>Date of birth<input name="dateOfBirth" type="date" autoComplete="bday" disabled={busy} required aria-describedby="birth-help" />
          <small id="birth-help">The policyholder must be 18 or older.</small></label>
        <label>National ID<input name="nid" type="text" inputMode="numeric" autoComplete="off" pattern="[0-9]{10}|[0-9]{13}|[0-9]{17}" maxLength={17} disabled={busy} aria-describedby="nid-help" required />
          <small id="nid-help">Enter a 10-, 13-, or 17-digit number.</small></label>
        <label className="wideField">Address (optional)<input name="address" autoComplete="street-address" maxLength={300} disabled={busy} /></label>
        <label className="customerConsent wideField"><input name="consent" type="checkbox" disabled={busy} required />I consent to sharing my information with the insurer for coverage and claims</label>
        <button type="submit" className="primary button" disabled={busy} aria-busy={busy}>{busy ? "Submitting…" : "Submit profile"}</button>
      </form>}
      {phase === "received" && <p ref={completion} className="statusSuccess" tabIndex={-1} role="status">Profile submitted. The insurer will review it before you can sign in.</p>}
      {message && <p className="statusSuccess" role="status">{message}</p>}
      {error && <p className="formError" role="alert">{error}</p>}
      <div className="medicalButtonGroup">
        {mode === "signup" ? <Link className="secondary button" href="/signin">Already have an account? Sign in</Link> : <Link className="secondary button" href="/signup">Create an insurance account</Link>}
        <Link className="secondary button" href="/workspace">Staff sign-in</Link>
      </div>
    </section>
  );
}
