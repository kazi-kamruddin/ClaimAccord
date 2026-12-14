import Link from "next/link";
import { redirect } from "next/navigation";
import { SiteHeader } from "./site-header";
import { CustomerAccess } from "./customer-access";
import { signedInWorkspaceHref } from "@/lib/auth/workspace-href";
import { onboardingEnabled } from "@/lib/customers/settings";

export async function CustomerAccessPage({ mode }: { mode: "signup" | "login" }) {
  if (!onboardingEnabled()) redirect("/workspace");
  const workspaceHref = await signedInWorkspaceHref();
  if (workspaceHref) redirect(workspaceHref);
  return (
    <>
      <SiteHeader activeRoute={mode === "signup" ? "/signup" : "/signin"} />
      <main id="main-content" tabIndex={-1} className="workspacePage">
        <CustomerAccess mode={mode} />
      </main>
      <footer className="shell footer">
        <span>Block-Insure</span>
        <span><Link href="/">Home</Link> · <Link href="/workspace">Staff sign-in</Link></span>
      </footer>
    </>
  );
}
