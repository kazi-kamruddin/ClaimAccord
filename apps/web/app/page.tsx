import Link from "next/link";
import { SiteHeader } from "@/components/site-header";
import { StatusBadge } from "@/components/status-badge";
import { ledger } from "@/lib/fabric/ledger";
import { signedInWorkspaceHref } from "@/lib/auth/workspace-href";

export const dynamic = "force-dynamic";

const capabilities = [
  ["Insurer", "Issue policies, govern packages, and authorize settlements"],
  ["Policyholder", "Submit claims and register tamper-evident evidence references"],
  ["Hospital", "Maintain an independent invoice register under a contracted provider agreement"],
  ["Oracle", "Reach two-certificate commit/reveal consensus over versioned registry facts"],
  ["Auditor", "Record independent approval or rejection decisions"],
  ["Bank", "Operate connected mandates and payment confirmations through a distinct partner portal"],
];

function money(minor: number) {
  return new Intl.NumberFormat("en-BD", { style: "currency", currency: "BDT" }).format(minor / 100);
}

function LedgerProofGraphic() {
  return (
    <svg className="ledgerProofGraphic" viewBox="0 0 420 350" fill="none" aria-hidden="true">
      <path className="ledgerProofRule" d="M20 72h380M20 175h380M20 278h380M98 26v298M210 26v298M322 26v298" />
      <path className="ledgerProofTrace" d="M98 72v65h57m-57 141v-65h57M322 72v65h-57m57 141v-65h-57M210 26v92" />
      <g className="ledgerProofNodes">
        <rect x="74" y="56" width="48" height="32" rx="7" />
        <rect x="298" y="56" width="48" height="32" rx="7" />
        <rect x="74" y="262" width="48" height="32" rx="7" />
        <rect x="298" y="262" width="48" height="32" rx="7" />
        <rect x="186" y="12" width="48" height="32" rx="7" />
        <path d="M87 72h22m202 0h22M87 278h22m202 0h22M199 28h22" />
      </g>
      <rect className="ledgerProofCore" x="155" y="118" width="110" height="114" rx="13" />
      <path className="ledgerProofTrace" d="M175 147h70m-70 28h70m-70 28h70" />
      <path className="ledgerProofMarks" d="M179 147h18m-18 28h28m-28 28h22" />
      <circle className="ledgerProofMark" cx="237" cy="147" r="3.5" />
      <circle className="ledgerProofMark" cx="237" cy="175" r="3.5" />
      <circle className="ledgerProofMark" cx="237" cy="203" r="3.5" />
    </svg>
  );
}

export default async function Home() {
  const workspaceHref = await signedInWorkspaceHref();
  const [packages, agreements] = await Promise.all([
    ledger.listPolicyPackages().then((items) => items.filter((item) => item.status === "PUBLISHED")).catch(() => []),
    ledger.listPartnerAgreements().then((items) => items.filter((item) => item.status === "ACTIVE")).catch(() => []),
  ]);
  const partnerName = new Map(agreements.map((item) => [item.partnerId, item.name]));
  const showcasePackage = packages.find((item) => item.id === "showcase-health-v1");
  const featuredPackages = showcasePackage ? [showcasePackage] : packages.slice(0, 5);
  const remainingPackages = packages.filter((item) => !featuredPackages.some((featured) => featured.id === item.id));
  const packageCard = (item: (typeof packages)[number]) => (
    <article className="capability catalogCard" key={item.id}>
      <StatusBadge status={item.status} label={`v${item.version} · Published`} />
      <h3>{item.name}</h3>
      <p>{item.description || "Published governed health coverage"}</p>
      <p><strong>{money(item.premiumMinor)}</strong> premium · {money(item.coverageLimitMinor)} limit</p>
      <p><strong>Hospitals:</strong> {(item.hospitalIds ?? []).map((id) => partnerName.get(id) ?? id).join(", ") || "Not configured"}</p>
      <p><strong>Banks:</strong> {(item.bankIds ?? []).map((id) => partnerName.get(id) ?? id).join(", ") || "Not configured"}</p>
    </article>
  );
  return (
    <>
      <SiteHeader activeRoute="/" brandHref="#top" workspaceHref={workspaceHref} />
      <main id="main-content" tabIndex={-1}>
        <section className="shell hero landingHero" id="top">
          <div className="landingHeroCopy">
            <div className="eyebrow">Hyperledger Fabric · Permissioned by design</div>
            <h1>Insurance coordination with proof built in.</h1>
            <p className="lede">
              Health insurance shared across insurers, policyholders, hospitals, auditors, and banks.
              Every organization operates from its own portal, and every decision is recorded and verifiable.
            </p>
            <div className="actions">
              <Link className="primary" href="/signup">Get covered</Link>
              <Link className="secondary" href={workspaceHref ?? "/workspace"}>{workspaceHref ? "My workspace" : "Sign in"}</Link>
              <Link className="secondary" href="/showcase">How it works</Link>
            </div>
          </div>
          <LedgerProofGraphic />
        </section>

        <section className="shell network" id="policies">
          <div className="sectionHeading">
            <div><h2>Published coverage packages</h2></div>
            <p>Current packages from our partner network. Create an account to buy coverage and manage it online.</p>
          </div>
          <div className="capabilityGrid featuredCatalog">
            {featuredPackages.length ? featuredPackages.map(packageCard) : <article className="capability catalogUnavailable"><h3>Catalog unavailable</h3><p>Packages are temporarily unavailable. Please try again shortly.</p></article>}
          </div>
          {remainingPackages.length > 0 && (
            <details className="catalogMore">
              <summary>Browse {remainingPackages.length} more published package versions</summary>
              <div className="capabilityGrid">{remainingPackages.map(packageCard)}</div>
            </details>
          )}
        </section>

        <section className="shell network" id="network">
          <div className="sectionHeading">
            <div>
              <h2>Five organizations. Six operational roles.</h2>
            </div>
            <p>Each organization acts solely through its issued identity, and the shared ledger validates every action against it.</p>
          </div>
          <div className="capabilityGrid homeRoleGrid">
            {capabilities.map(([role, description]) => (
              <article className="capability homeRoleCard" key={role}>
                <h3>{role}</h3>
                <p>{description}</p>
              </article>
            ))}
          </div>
        </section>
      </main>
      <footer className="shell footer">
        <span>Block-Insure</span>
        <span><Link href="/showcase">How it works</Link> · <Link href="/signin">Customer sign-in</Link> · <Link href="/workspace">Staff sign-in</Link></span>
      </footer>
    </>
  );
}
