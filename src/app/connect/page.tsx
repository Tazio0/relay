import type { Metadata } from 'next';
import { Wordmark } from '../../features/ui/primitives.tsx';

export const metadata: Metadata = { title: 'Connect a repository' };
export const dynamic = 'force-static';

export default function ConnectPage() {
  return (
    <div className="shell">
      <header className="site-header"><Wordmark /><nav aria-label="Main"><a className="btn btn-small btn-quiet" href="/demo">Try the demo</a></nav></header>
      <main id="main" tabIndex={-1} className="stack">
        <h1>Connect a repository</h1>
        <p className="muted">Relay reads your repository through a read-only GitHub App that you install on the repositories you choose. It never writes to a repository and never asks for a personal access token.</p>
        <div className="notice warn" role="status">Connecting is not set up in this deployment yet. The demo and the manifest import work without it.</div>
        <div className="btn-row"><a className="btn btn-accent" href="/demo">Try the demo</a><a className="btn btn-quiet" href="/import">Try a manifest</a></div>
      </main>
    </div>
  );
}
