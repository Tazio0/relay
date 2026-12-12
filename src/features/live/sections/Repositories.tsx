'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { parseManifest, type Manifest } from '../../../domain/manifest.ts';
import { COVERAGE_TABLE, STATE_WORDS } from '../../../domain/coverage.ts';
import { parseRepositoryInput } from '../../../domain/repository.ts';
import { effectiveSources } from '../../../live/derive.ts';
import { CONNECT_ERRORS } from '../../../live/connectMessages.ts';
import { Notice, TableWrap } from '../../ui/primitives.tsx';
import { Field, when, type Ctx } from '../common.tsx';

type Sync = { ran: number; results: { status: string; reason?: string }[] };

export function Repositories({ c }: { c: Ctx }) {
  const { snap } = c;
  const lead = snap.me.role === 'owner' || snap.me.role === 'lead';
  const [canConnect, setCanConnect] = useState<boolean | null>(null);
  const [repo, setRepo] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [confirmPurge, setConfirmPurge] = useState<string | null>(null);
  const rows = effectiveSources(snap, c.now);

  useEffect(() => {
    let live = true;
    void c.api.canConnect(snap.workspace.id).then((r) => { if (live) setCanConnect(r.ok ? r.data : false); });
    return () => { live = false; };
  }, [c.api, snap.workspace.id, snap.me.role, snap.me.can_connect_repos]);

  const code = c.query.get('error');
  const returned = c.query.get('connected') ? 'The repository is connected and its first read is queued. Press Sync now to run it.'
    : c.query.get('installed') ? 'The GitHub App is installed, but no repository was chosen yet. Enter the repository below to connect it.'
    : c.query.get('confirmed') ? 'Your GitHub access was confirmed. Private details you are entitled to are now visible to you for the next hour.' : null;

  async function start(purpose: 'connect' | 'confirm', e?: FormEvent) {
    e?.preventDefault();
    setProblem(null);
    let body: Record<string, string> = { workspaceId: snap.workspace.id, purpose };
    if (purpose === 'connect') {
      const parsed = parseRepositoryInput(repo);
      if (!parsed.ok) return setProblem(parsed.reason);
      body = { workspaceId: snap.workspace.id, repository: parsed.fullName };
    }
    try {
      const res = await fetch('/api/github/start', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const data = (await res.json()) as { url?: string; message?: string; error?: string; missing?: string[]; invalid?: string[] };
      if (!res.ok) {
        if (data.error === 'not-configured') return setProblem(`The GitHub App is not configured on this deployment. Missing: ${[...(data.missing ?? []), ...(data.invalid ?? []).map((n) => `${n} (invalid)`)].join(', ') || 'unknown'}.`);
        return setProblem(data.message ?? 'Could not start the connection. Try again.');
      }
      // Only ever follow GitHub's own address.
      if (typeof data.url === 'string' && /^https:\/\/github\.com\//.test(data.url)) window.location.assign(data.url);
      else setProblem('The server returned an unexpected address, so Relay did not follow it.');
    } catch {
      setProblem('Could not reach the server. Try again.');
    }
  }

  async function syncNow(repoId: string) {
    const r = await c.act('Sync requested.', c.api.requestSync(repoId));
    if (!r.ok) return;
    try {
      const res = await fetch('/api/sync', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ repositoryId: repoId }) });
      if (res.ok) {
        const out = (await res.json()) as Sync;
        await c.refresh();
        void out;
      } else if (res.status === 503) setProblem('The sync was queued, but this deployment cannot run it yet (the GitHub App or backend is not configured). It will run once it is.');
    } catch { /* the queued job stays; the next catch-up runs it */ }
  }

  return (
    <div className="stack">
      <h2 id="section-heading" tabIndex={-1}>Repositories</h2>
      {returned ? <Notice tone="ok" role="status">{returned}</Notice> : null}
      {code ? <Notice tone="err" role="alert">{CONNECT_ERRORS[code] ?? 'The connection did not finish. Nothing was connected.'}</Notice> : null}
      {problem ? <Notice tone="err" role="alert">{problem}</Notice> : null}

      <div className="card stack">
        <h3 style={{ margin: 0 }}>Connect a repository</h3>
        <p className="muted" style={{ margin: 0 }}>Relay reads your repository through a read-only GitHub App that you install on the repositories you choose. It never writes to a repository and never asks for a personal access token.</p>
        {canConnect ? (
          <form onSubmit={(e) => void start('connect', e)} className="row" style={{ alignItems: 'end', flexWrap: 'wrap' }}>
            <Field label="Repository" hint="owner/name or a github.com address"><input type="text" value={repo} onChange={(e) => setRepo(e.target.value)} autoComplete="off" spellCheck={false} style={{ minWidth: '18rem' }} /></Field>
            <button type="submit" className="btn btn-accent" disabled={!repo.trim()}>Continue on GitHub</button>
          </form>
        ) : <p className="muted small" style={{ margin: 0 }}>{canConnect === null ? 'Checking what you may do…' : 'Only an owner, or a lead the owner has allowed, can connect a repository.'}</p>}
        <div className="btn-row"><button type="button" className="btn btn-small btn-quiet" onClick={() => void start('confirm')}>Confirm my own access on GitHub</button></div>
        <p className="muted small" style={{ margin: 0 }}>Private details need two things: a role in this workspace that covers the repository, and GitHub confirming that you can see it. Confirming lasts an hour.</p>
      </div>

      <div className="card stack">
        <h3 style={{ margin: 0 }}>Connected repositories</h3>
        {rows.length === 0 ? <p className="muted">None yet.</p> : (
          <TableWrap label="Connected repositories">
            <table>
              <thead><tr><th scope="col">Repository</th><th scope="col">Visibility</th><th scope="col">Sources</th><th scope="col">Last read</th><th scope="col">Actions</th></tr></thead>
              <tbody>
                {rows.map(({ repo: r, summary, sources }) => (
                  <tr key={r.id}>
                    <th scope="row"><span className="mono">{r.full_name}</span></th>
                    <td>{r.visibility}</td>
                    <td><span data-testid={`source-summary-${r.full_name}`}>{STATE_WORDS[summary].shape} {STATE_WORDS[summary].label}</span></td>
                    <td>{when(r.last_sync_at)}</td>
                    <td>
                      <div className="row" style={{ flexWrap: 'wrap', gap: '0.4rem' }}>
                        <button type="button" className="btn btn-small btn-quiet" aria-expanded={open === r.id} onClick={() => setOpen(open === r.id ? null : r.id)}>{open === r.id ? 'Hide sources' : `Sources (${sources.length})`}</button>
                        {lead && r.status !== 'disconnected' ? <button type="button" className="btn btn-small" disabled={c.busy} onClick={() => void syncNow(r.id)}>Sync now</button> : null}
                        {canConnect && r.status !== 'disconnected' ? <button type="button" className="btn btn-small btn-quiet" onClick={() => setConfirmPurge(r.id)}>Disconnect</button> : null}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        )}
        {confirmPurge ? (
          <div className="notice warn" role="alertdialog" aria-labelledby="purge-h">
            <b id="purge-h">Disconnect {snap.repositories.find((r) => r.id === confirmPurge)?.full_name}?</b>
            <p style={{ margin: '0.4rem 0' }}>Relay stops reading it, cancels queued work, and stops showing what it read earlier. You can also delete everything Relay stored for it; that cannot be undone.</p>
            <div className="btn-row">
              <button type="button" className="btn btn-small" onClick={async () => { const id = confirmPurge; setConfirmPurge(null); await c.act('Disconnected. Nothing more is read from it.', c.api.disconnectRepository(id, false)); }}>Disconnect and keep what was read</button>
              <button type="button" className="btn btn-small btn-primary" onClick={async () => { const id = confirmPurge; setConfirmPurge(null); await c.act('Disconnected, and everything stored for it was deleted.', c.api.disconnectRepository(id, true)); }}>Disconnect and delete what was read</button>
              <button type="button" className="btn btn-small btn-quiet" onClick={() => setConfirmPurge(null)}>Cancel</button>
            </div>
          </div>
        ) : null}
        {rows.filter((r) => r.repo.id === open).map(({ repo: r, sources }) => (
          <div key={r.id} className="stack" role="region" aria-label={`Sources for ${r.full_name}`}>
            <h4 style={{ margin: 0 }}>Sources for <span className="mono">{r.full_name}</span></h4>
            {sources.length === 0 ? <p className="muted">Not read yet. {lead ? 'Press Sync now.' : 'A lead can press Sync now.'}</p> : (
              <TableWrap label={`Sources for ${r.full_name}`}>
                <table>
                  <thead><tr><th scope="col">Source</th><th scope="col">State</th><th scope="col">Last read</th><th scope="col">What is monitored, what is left out, what to do</th></tr></thead>
                  <tbody>
                    {sources.map((s) => (
                      <tr key={s.kind}>
                        <th scope="row">{COVERAGE_TABLE.find((x) => x.kind === s.kind)?.label ?? s.kind}</th>
                        <td>{STATE_WORDS[s.state].shape} {STATE_WORDS[s.state].label}</td>
                        <td>{when(s.lastSuccessAt)}</td>
                        <td>{s.scope ? <>{s.scope}. </> : null}{s.omissions.length ? <>Left out: {s.omissions.join('; ')}. </> : null}<span className="muted">{s.nextAction}</span></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </TableWrap>
            )}
          </div>
        ))}
      </div>

      <details className="card">
        <summary><b>What Relay reads, and what it does not</b></summary>
        <p className="muted">Relay holds the current state of what you connect plus the updates it receives after connecting. It does not claim to hold a repository&apos;s full history, and each source below says where it stops.</p>
        <TableWrap label="What each source reads">
          <table>
            <thead><tr><th scope="col">Source</th><th scope="col">Reads</th><th scope="col">Permission</th><th scope="col">Events</th><th scope="col">Bounds</th></tr></thead>
            <tbody>{COVERAGE_TABLE.map((r) => <tr key={r.kind}><th scope="row">{r.label}</th><td>{r.reads}</td><td>{r.permission}</td><td className="mono small">{r.events}</td><td>{r.bounds}</td></tr>)}</tbody>
          </table>
        </TableWrap>
      </details>

      {lead ? <ManifestImport c={c} /> : null}
    </div>
  );
}

function ManifestImport({ c }: { c: Ctx }) {
  const [text, setText] = useState('');
  const [parsed, setParsed] = useState<{ ok: true; manifest: Manifest; warnings: number } | { ok: false; errors: string[] } | null>(null);

  function check() {
    const r = parseManifest(text);
    setParsed(r.ok ? { ok: true, manifest: r.manifest, warnings: r.warnings.length } : { ok: false, errors: r.errors.slice(0, 6).map((e) => `Line ${e.line}: ${e.message}`) });
  }
  return (
    <details className="card">
      <summary><b>Add resources from a manifest</b></summary>
      <div className="stack">
        <p className="muted" style={{ margin: 0 }}>A <span className="mono">.relay.json</span> file lists what exists and what depends on what. Declared links count as confirmed. Anyone with a lead role can add one; nothing is read from GitHub for this.</p>
        <Field label="Manifest (JSON)"><textarea value={text} onChange={(e) => { setText(e.target.value); setParsed(null); }} rows={8} spellCheck={false} /></Field>
        <div className="btn-row">
          <button type="button" className="btn btn-small" onClick={check} disabled={!text.trim()}>Check it</button>
          {parsed?.ok ? <button type="button" className="btn btn-small btn-accent" disabled={c.busy} onClick={async () => { await c.act((d: { resources: number; dependencies: number }) => `Added ${d.resources} resources and ${d.dependencies} links.`, c.api.importManifest(c.snap.workspace.id, parsed.manifest), () => { setText(''); setParsed(null); }); }}>Add {parsed.manifest.resources.length} resources and {parsed.manifest.dependencies.length} links</button> : null}
        </div>
        {parsed && !parsed.ok ? <Notice tone="err" role="alert"><ul style={{ margin: 0, paddingLeft: '1.1rem' }}>{parsed.errors.map((e) => <li key={e}>{e}</li>)}</ul></Notice> : null}
        {parsed?.ok ? <Notice tone="ok" role="status">The manifest is valid{parsed.warnings ? ` (${parsed.warnings} warnings)` : ''}. Adding it creates new resources; adding the same manifest twice is refused.</Notice> : null}
      </div>
    </details>
  );
}
