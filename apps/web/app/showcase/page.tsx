import Link from "next/link";
import { SiteHeader } from "@/components/site-header";
import { signedInWorkspaceHref } from "@/lib/auth/workspace-href";
import { Table } from "@/components/ui/surfaces";

const organizations = [
  ["Block-Insure (Insurer)", "Coordinates policies, verification, and liabilities", "Cannot edit hospital records or confirm bank execution"],
  ["Hospital Network", "Owns the independent patient invoice register", "Cannot approve or settle insurance claims"],
  ["Partner Bank", "Owns balances, mandates, transfers, and returned-payment decisions", "Cannot approve claims or change policy terms"],
  ["Independent Audit Panel", "Casts assigned certificate-bound review votes", "One vote cannot finalize a governed review"],
  ["Verification Network", "Runs three independent commit/reveal verification workers", "Cannot settle a claim or expose unrevealed results"],
] as const;

const boundaryMatrix = [
  ["Insurer", "Publish packages, issue policies, open claims, create settlement liabilities", "Hospital billing updates, bank transfer execution, unrevealed verification inputs", "Insurer & bank settlement records, hospital & insurer verification proofs"],
  ["Hospital Network", "Register and finalize contracted invoices, record medical episode intake", "Approve claims, move bank funds, modify coverage packages", "Hospital & insurer verification proofs"],
  ["Partner Bank", "Manage partner accounts, process OTP/EFT mandates, confirm settled or returned transfers", "Approve insurance claims, alter benefit schedules, read medical files", "Insurer & bank settlement records"],
  ["Independent Audit Panel", "Inspect granted dossiers, request clarifications, cast quorum review votes", "Self-finalize single votes, trigger bank settlement, edit medical invoices", "Explicit evidence access grants only"],
  ["Verification Network", "Commit and reveal 2-of-3 invoice verification certificates against hospital records", "Unilateral claim approval, exposure of uncommitted verification results", "Hospital & insurer verification proofs"],
] as const;

const stories = [
  { index: "A", title: "Premium integrity", flow: "Policyholder → Bank → Insurer", detail: "A one-time code or scheduled EFT debit creates a single linked transfer and premium payment. Verified funds settle from customer to insurer—or return on insufficient balance—without altering policy coverage dates." },
  { index: "B", title: "Claim integrity", flow: "Hospital → Policyholder → Insurer → Oracles", detail: "Each claim binds to a finalized contracted-hospital invoice. The insurer initiates processing, and independent Oracle nodes verify invoice facts toward a version-bound 2-of-3 consensus result." },
  { index: "C", title: "Governed fallback", flow: "Oracles → Auditors → Insurer → Bank", detail: "Flagged, conflicting, or timed-out verification enters fixed-quorum auditor review. Approval establishes a payable liability; bank confirmation completes settlement." },
] as const;


export default async function ShowcasePage() {
  const workspaceHref = await signedInWorkspaceHref();
  return (
    <>
      <SiteHeader activeRoute="/showcase" workspaceHref={workspaceHref} />
      <main id="main-content" tabIndex={-1} className="showcasePage">
        <section className="shell showcaseHero">
          <span className="eyebrow">How it works</span>
          <h1>One insurance journey. Five institutional boundaries.</h1>
          <p className="lede">Block-Insure is the coordination layer. Hospitals maintain billing registers, partner banks verify and execute settlements, assigned auditors cast independent votes, and the shared ledger preserves cryptographic proof.</p>
          <div className="actions">
            <Link className="primary" href="/signup">Get covered</Link>
            <Link className="secondary" href="/#policies">View packages</Link>
          </div>
        </section>

        <section className="shell showcaseSection">
          <div className="sectionHeading">
            <div><h2>Authority stays with the organization that owns it.</h2></div>
            <p>Each organization operates through its own portal, and every state change is validated against the identity that organization issued.</p>
          </div>
          <div className="organizationBoard">
            {organizations.map(([name, purpose, boundary]) => (
              <article key={name}><h3>{name}</h3><p>{purpose}</p><small>{boundary}</small></article>
            ))}
          </div>
          <div className="boundaryTableWrap" role="region" aria-labelledby="boundary-table-caption" tabIndex={0}>
            <Table className="boundaryTable">
              <caption id="boundary-table-caption">Organizational capability, prohibition, and private data scope</caption>
              <thead>
                <tr>
                  <th scope="col">Organization</th>
                  <th scope="col">Authorized actions</th>
                  <th scope="col">Enforced exclusions</th>
                  <th scope="col">Private data scope</th>
                </tr>
              </thead>
              <tbody>
                {boundaryMatrix.map(([org, authorized, excluded, scope]) => (
                  <tr key={org}>
                    <th scope="row">{org}</th>
                    <td>{authorized}</td>
                    <td>{excluded}</td>
                    <td>{scope}</td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </div>
        </section>

        <section className="shell showcaseSection">
          <div className="sectionHeading">
            <div><h2>Three journeys, each with a verifiable record.</h2></div>
            <p>Every journey ends with a tamper-evident ledger record that the participating organizations can verify independently.</p>
          </div>
          <div className="storyGrid">
            {stories.map((story) => <article key={story.index}>
              <span className="storyIndex">{story.index}</span><small>{story.flow}</small><h3>{story.title}</h3><p>{story.detail}</p>
            </article>)}
          </div>
        </section>

      </main>
      <footer className="shell footer"><span>Block-Insure</span><span><Link href="/">Home</Link> · <Link href="/workspace">Sign in</Link></span></footer>
    </>
  );
}
