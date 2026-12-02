import Link from "next/link";

export default function WorkspaceSectionNotFound() {
  return (
    <section className="workCard workspaceNotFound" aria-labelledby="workspace-not-found">
      <h1 id="workspace-not-found" className="pageTitle">Page not found</h1>
      <p>This page is not part of your workspace.</p>
      <Link className="primary button" href="/workspace">Back to overview</Link>
    </section>
  );
}
