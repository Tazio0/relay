'use client';

import { useEffect, useState } from 'react';
import { COVERAGE_TABLE } from '../../domain/coverage.ts';
import { Notice, TableWrap, Wordmark } from '../ui/primitives.tsx';

type Health = { backend: boolean; github: boolean; scheduledSync: boolean };

/** What connecting does, and whether this deployment can do it. Reads only the value-free /api/health. */
export function ConnectInfo() {
  const [health, setHealth] = useState<Health | 'unknown' | null>(null);
  useEffect(() => {
    let live = true;
    fetch('/api/health', { cache: 'no-store' })
      .then((r) => (r.ok ? (r.json() as Promise<Health>) : Promise.reject(new Error('health'))))
      .then((h) => { if (live) setHealth(h); })
      .catch(() => { if (live) setHealth('unknown'); });
    return () => { live = false; };
  }, []);

  const h = health && health !== 'unknown' ? health : null;
  return (
    <div className="shell">
      <header className="site-header"><Wordmark /><nav aria-label="Main"><a className="btn btn-small btn-quiet" href="/sign-in">Sign in</a></nav></header>
      <main id="main" tabIndex={-1} className="stack">
        <h1>Connect a repository</h1>
        <p className="muted">Relay uses the GitHub App or GitLab read-only API access. Signing in identifies you. You choose which repository to connect to a workspace. Relay never writes to your code.</p>

        <section><h2>GitLab</h2><p>Choose a project from your GitLab.com memberships. Relay reads its default branch, compares changed paths and shows limited issue, merge request and pipeline summaries. Reauthorize when your read session expires. GitLab pipelines cannot approve GitHub workflow gates.</p></section>
      <h2>GitHub</h2>
      {health === null ? <p role="status" className="muted">Checking what this deployment supports…</p> : null}
        {health === 'unknown' ? <Notice tone="warn" role="status">Could not check this deployment. Connecting is not set up or not available right now. You can still check a manifest locally.</Notice> : null}
        {h && !h.backend ? <Notice tone="warn" role="status">Connecting is not set up in this deployment: it has no accounts backend yet. You can still check a manifest locally.</Notice> : null}
        {h && h.backend && !h.github ? <Notice tone="warn" role="status">The GitHub App is not configured here. You can still sign in, create a workspace and add resources from a manifest.</Notice> : null}
        {h && h.backend && h.github ? (
          <Notice tone="ok" role="status">GitHub integration is configured. Sign in, open a workspace, and choose Repositories.{h.scheduledSync ? '' : ' Scheduled catch-up is not configured, so repositories sync on demand and when events arrive.'}</Notice>
        ) : null}

        <div className="btn-row">
          {h?.backend ? <a className="btn btn-accent" href="/app">Open your workspaces</a> : null}
          <a className="btn btn-quiet" href="/import">Check a manifest</a>
        </div>

        <section aria-labelledby="reads-h" className="stack">
          <h2 id="reads-h">What Relay reads, and where it stops</h2>
          <p className="muted">Relay holds the current state of what you connect plus the updates it receives after connecting. It does not claim to hold a repository&apos;s full history. Each source can be current, syncing, limited, waiting for a permission, unsupported, stale or disconnected, and says which.</p>
          <TableWrap label="What each source reads">
            <table>
              <thead><tr><th scope="col">Source</th><th scope="col">Reads</th><th scope="col">Permission</th><th scope="col">Bounds</th></tr></thead>
              <tbody>{COVERAGE_TABLE.map((r) => <tr key={r.kind}><th scope="row">{r.label}</th><td>{r.reads}</td><td>{r.permission}</td><td>{r.bounds}</td></tr>)}</tbody>
            </table>
          </TableWrap>
          <p className="muted small">Relay never changes your repository, never posts to it, and stops reading it the moment you disconnect.</p>
        </section>
      </main>
    </div>
  );
}
