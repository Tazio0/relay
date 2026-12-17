'use client';

import { useText } from '../../preferences/Preferences.tsx';
import { useEffect, useState, type FormEvent } from 'react';
import { LIMITS, parseManifest, type Manifest } from '../../../domain/manifest.ts';
import { COVERAGE_TABLE, STATE_WORDS } from '../../../domain/coverage.ts';
import { parseRepositoryInput } from '../../../domain/repository.ts';
import { effectiveSources } from '../../../live/derive.ts';
import { CONNECT_ERRORS } from '../../../live/connectMessages.ts';
import { Notice, TableWrap } from '../../ui/primitives.tsx';
import { BranchBadge, BranchInspector } from '../BranchInspector.tsx';
import { RepoPicker, providerRequest } from '../RepoPicker.tsx';
import { Field, when, type Ctx } from '../common.tsx';

type Sync = { ran: number; results: { status: string; reason?: string }[] };

export function Repositories({ c, startImport }: { c: Ctx; startImport?: boolean }) {
  const tr = useText();
  const { snap } = c;
  const lead = snap.me.role === 'owner' || snap.me.role === 'lead';
  const [canConnect, setCanConnect] = useState<boolean | null>(null);
  const [github, setGithub] = useState<'checking' | 'available' | 'missing' | 'failed'>('checking');
  const [attempt, setAttempt] = useState(0);
  const [syncing, setSyncing] = useState<string | null>(null);
  const [syncNotice, setSyncNotice] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [repo, setRepo] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [inspect,setInspect] = useState<string|null>(c.query.get('inspect'));
  const [open, setOpen] = useState<string | null>(null);
  const [confirmPurge, setConfirmPurge] = useState<string | null>(null);
  const rows = effectiveSources(snap, c.now);

  useEffect(() => {
    let live = true;
    void c.api.canConnect(snap.workspace.id).then((r) => { if (live) setCanConnect(r.ok ? r.data : false); });
    return () => { live = false; };
  }, [c.api, snap.workspace.id, snap.me.role, snap.me.can_connect_repos]);

  useEffect(() => {
    let live = true;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);
    void fetch('/api/health', { cache: 'no-store', signal: controller.signal })
      .then(async response => {
        const status = response.ok ? await response.json() as { github?: boolean } : null;
        if (live) setGithub(typeof status?.github === 'boolean' ? status.github ? 'available' : 'missing' : 'failed');
      })
      .catch(() => { if (live) setGithub('failed'); })
      .finally(() => clearTimeout(timeout));
    return () => { live = false; clearTimeout(timeout); controller.abort(); };
  }, [attempt]);

  const code = c.query.get('error');
  const returned = c.query.get('connected') ? 'The repository is connected. Relay checks the default branch and starts the first sync automatically.'
    : c.query.get('installed') ? 'The GitHub App is installed, but no repository was chosen yet. Enter the repository below to connect it.'
    : c.query.get('confirmed') ? tr('GitHub access checked. Only authorized repositories are shown.') : null;

  async function start(purpose: 'connect' | 'confirm', e?: FormEvent) {
    e?.preventDefault();
    setProblem(null);
    let body: Record<string, string | boolean> = { workspaceId: snap.workspace.id, purpose, includePicker: purpose === 'confirm' };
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

  async function confirmAccess() {
    if (confirming) return;
    setProblem(null);
    setConfirming(true);
    try {
      const result = await providerRequest('github', { action: 'renew', workspace: snap.workspace.id });
      if (!result.confirmed) throw new Error('read-failed');
      window.location.assign('/app/' + snap.workspace.id + '?tab=repositories&confirmed=1');
    } catch (error) {
      const reason = error instanceof Error ? error.message : '';
      if (reason === 'authorize') await start('confirm');
      else if (reason === 'no-repository-access') {
        await c.refresh();
        setProblem(tr(CONNECT_ERRORS[reason]!));
      } else setProblem(tr('Could not check the GitHub connection.'));
    } finally {
      setConfirming(false);
    }
  }

  async function syncNow(repoId: string) {
    setSyncing(repoId);
    setProblem(null);
    setSyncNotice(null);
    try {
      const gitlab = snap.repositories.find(r => r.id === repoId && r.provider === 'gitlab');
      if (gitlab) {
        try {
          await providerRequest('gitlab', {action:'sync', workspace:snap.workspace.id, id:Number(gitlab.provider_repo_id)});
          await c.refresh();
          setSyncNotice('GitLab sync complete. Open Sources for coverage.');
        } catch {
          setProblem('Could not read the project. Select GitLab above and confirm your access, then retry.');
        }
        return;
      }
      const queued = await c.act('Sync requested.', c.api.requestSync(repoId));
      if (!queued.ok) return;
      const res = await fetch('/api/sync', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ repositoryId: repoId }) });
      if (!res.ok) {
        setProblem(res.status === 503
          ? 'Sync queued. This deployment needs the GitHub App and backend configured before it can run.'
          : 'Relay queued the sync but could not confirm it ran. Refresh to check the source status.');
        return;
      }
      const { results } = (await res.json()) as Sync;
      const outcome = results.find(r => r.status !== 'done');
      if (outcome) {
        setProblem(outcome.status === 'retry' ? 'GitHub could not be read. A retry is queued.' :
          'Sync did not complete. Check your repository access and the source details below.');
      } else {
        setSyncNotice(results.length ? 'Sync finished. Check the source details for any gaps.' : 'No sync ran on this request. A job may already be running or waiting to retry.');
      }
      await c.refresh();
    } catch {
      setProblem('Relay could not confirm the sync. Refresh to check the source status.');
    } finally {
      setSyncing(null);
    }
  }

  const renewal = <div className="stack">
    <p className="muted small" style={{ margin: 0 }}>{tr('Confirming lets Relay check your access and use the repository picker and branch inspector for up to one hour. Your workspace permissions still apply.')}</p>
    <div className="btn-row"><button type="button" className={snap.expiredAccess ? 'btn btn-accent' : 'btn btn-small btn-quiet'} disabled={confirming} onClick={() => void confirmAccess()}>{confirming ? tr("Working…") : tr("Confirm my own access on GitHub")}</button></div>
  </div>;

  return (
    <div className="stack">
      <h2 id="section-heading" tabIndex={-1}>{tr("Repositories")}</h2>
      {snap.expiredAccess && <Notice tone="warn" role="status">
        <strong>{tr('Your repository access check expired.')}</strong>{' '}
        {tr('Private details are hidden. Confirm access with your provider to see them again.')}
      </Notice>}
      {snap.expiredAccess && github === 'available' && <div className="card">{renewal}</div>}
      {canConnect !== null && <RepoPicker query={c.query} workspace={snap.workspace.id} canConnect={canConnect} />}
      {c.query.get('scan')==='retry'&&<Notice tone="warn" role="status">The repository connected, but the first scan could not finish. Open Inspect to run diagnostics again.</Notice>}
      {c.query.get('added') === 'gitlab' && <Notice tone="ok" role="status">GitLab project connected. Open Sources for the latest revision.</Notice>}
      {c.query.get('added') === 'github' && <Notice tone="ok" role="status">GitHub repository connected. Open the inspector to see diagnostics.</Notice>}
      {c.query.get('verified') === 'gitlab' && <Notice tone="ok" role="status">{tr("GitLab access confirmed for one hour.")}</Notice>}
      {syncNotice || (returned && !problem && !syncing) ? <Notice tone="ok" role="status">{syncNotice ?? returned}</Notice> : null}
      {code ? <Notice tone="err" role="alert">{tr(CONNECT_ERRORS[code] ?? 'The connection did not finish. Nothing was connected.')}</Notice> : null}
      {problem ? <Notice tone="err" role="alert">{problem}</Notice> : null}

      {github === 'checking' ? <p role="status">{tr("Checking the GitHub connection…")}</p> : github === 'failed' ? (
        <Notice tone="warn" role="status">{tr("Could not check the GitHub connection.")}{' '}
          <button type="button" className="btn btn-small" onClick={() => { setGithub('checking'); setAttempt(n => n + 1); }}>{tr("Try again")}</button>
        </Notice>
      ) : github === 'missing' ? (
        <Notice tone="warn" role="status">{tr("GitHub is not configured on this server.")} {lead
          ? tr('You can still import your own .relay.json file below.')
          : 'Ask a workspace lead to import a manifest or contact the server administrator.'}</Notice>
      ) : (
        <div className="card stack">
          <h3 style={{ margin: 0 }}>{tr("Connect a repository")}</h3>
          <p className="muted" style={{ margin: 0 }}>Relay reads your repository through a read-only GitHub App that you install on the repositories you choose. It never writes to a repository and never asks for a personal access token.</p>
          {canConnect ? (
            <form onSubmit={(e) => void start('connect', e)} className="row" style={{ alignItems: 'end', flexWrap: 'wrap' }}>
              <Field label={tr("Repository")} hint={tr("owner/name or a github.com address")}><input type="text" value={repo} onChange={(e) => setRepo(e.target.value)} autoComplete="off" spellCheck={false} style={{ minWidth: '18rem' }} /></Field>
              <button type="submit" className="btn btn-accent" disabled={!repo.trim()}>{tr("Continue on GitHub")}</button>
            </form>
          ) : <p className="muted small" style={{ margin: 0 }}>{canConnect === null ? 'Checking what you may do…' : 'Only an owner, or a lead the owner has allowed, can connect a repository.'}</p>}
          {!snap.expiredAccess && renewal}
        </div>
      )}

      <div className="card stack">
        <h3 style={{ margin: 0 }}>{tr("Connected repositories")}</h3>
        {rows.length === 0 ? <p className="muted">{snap.expiredAccess ? tr('Confirm access to view private repositories.') : tr("None yet.")}</p> : (
          <TableWrap label={tr("Connected repositories")}>
            <table>
              <thead><tr><th scope="col">{tr("Repository")}</th><th scope="col">{tr("Visibility")}</th><th scope="col">{tr("Sources")}</th><th scope="col">{tr("Last read")}</th><th scope="col">{tr("Actions")}</th></tr></thead>
              <tbody>
                {rows.map(({ repo: r, summary, sources }) => (
                  <tr key={r.id} id={'repo-'+r.id} tabIndex={-1}>
                    <th scope="row"><a className="mono" rel="noreferrer" href={`https://${r.provider === 'gitlab' ? 'gitlab' : 'github'}.com/${r.full_name}`}>{r.full_name}</a><br/>{r.status==='active' && <BranchBadge monitor={snap.monitors?.find(m=>m.repository_id===r.id)} now={c.now}/>} <small className="muted">{r.provider === 'gitlab' ? 'GitLab' : 'GitHub'}</small></th>
                    <td>{r.visibility}</td>
                    <td><span data-testid={`source-summary-${r.full_name}`}>{STATE_WORDS[summary].shape} {STATE_WORDS[summary].label}</span></td>
                    <td>{when(r.last_sync_at)}</td>
                    <td>
                      <div className="row" style={{ flexWrap: 'wrap', gap: '0.4rem' }}>
                        {r.status==='active' && <button type="button" className="btn btn-small" aria-expanded={c.selectedId===r.id&&inspect===r.id} onClick={()=>{if(c.selectedId!==r.id)c.browse(r.id);setInspect(inspect===r.id&&c.selectedId===r.id?null:r.id)}}>{c.selectedId===r.id&&inspect===r.id?'Close inspector':'Inspect'}</button>}
                        <button type="button" className="btn btn-small btn-quiet" aria-expanded={open === r.id} onClick={() => setOpen(open === r.id ? null : r.id)}>{open === r.id ? 'Hide sources' : `Sources (${sources.length})`}</button>
                        {lead && r.status === 'active' ? <button type="button" className="btn btn-small" disabled={c.busy || !!syncing} onClick={() => void syncNow(r.id)}>{syncing === r.id ? 'Syncing…' : tr('Sync now')}</button> : null}
                        {canConnect && r.status !== 'disconnected' ? <button type="button" className="btn btn-small btn-quiet" onClick={() => setConfirmPurge(r.id)}>{tr("Disconnect")}</button> : null}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        )}
        {snap.repositories.filter(r=>r.id===inspect && r.id===c.selectedId && r.status==='active').map(r=>
          <BranchInspector key={r.id+JSON.stringify(snap.monitors?.filter(m=>m.repository_id===r.id).map(m=>[m.branch,m.policy]))} c={c} repo={r} manage={!!canConnect}/>)}
        {confirmPurge ? (
          <div className="notice warn" role="alertdialog" aria-labelledby="purge-h">
            <b id="purge-h">{tr("Disconnect")} {snap.repositories.find((r) => r.id === confirmPurge)?.full_name}?</b>
            <p style={{ margin: '0.4rem 0' }}>Relay stops reading it, cancels queued work, and stops showing what it read earlier. You can also delete everything Relay stored for it; that cannot be undone.</p>
            <div className="btn-row">
              <button type="button" className="btn btn-small" onClick={async () => { const id = confirmPurge; setConfirmPurge(null); await c.act('Disconnected. Nothing more is read from it.', c.api.disconnectRepository(id, false)); }}>{tr("Disconnect and keep what was read")}</button>
              <button type="button" className="btn btn-small btn-primary" onClick={async () => { const id = confirmPurge; setConfirmPurge(null); await c.act('Disconnected, and everything stored for it was deleted.', c.api.disconnectRepository(id, true)); }}>{tr("Disconnect and delete what was read")}</button>
              <button type="button" className="btn btn-small btn-quiet" onClick={() => setConfirmPurge(null)}>{tr("Cancel")}</button>
            </div>
          </div>
        ) : null}
        {rows.filter((r) => r.repo.id === open).map(({ repo: r, sources }) => (
          <div key={r.id} className="stack" role="region" aria-label={`Sources for ${r.full_name}`}>
            <h4 style={{ margin: 0 }}>{tr("Sources for")} <span className="mono">{r.full_name}</span></h4>
            <p className="muted small">{r.provider === 'gitlab' ? 'GitLab uses the default branch and your current read access. Pipeline summaries do not approve release checks.' : 'Sync reads the default branch and up to four additional branches chosen in Releases. The candidate stays pinned until a lead changes it.'}</p>
            {canConnect && r.provider !== 'gitlab' && r.status === 'active' ? <ProjectLinks c={c} repoId={r.id} installationId={r.installation_id} owner={r.full_name.split('/')[0] ?? ''} /> : null}
            {sources.length === 0 ? <p className="muted">{tr("Not read yet.")} {lead ? 'Press Sync now.' : 'A lead can press Sync now.'}</p> : (
              <TableWrap label={`Sources for ${r.full_name}`}>
                <table>
                  <thead><tr><th scope="col">{tr("Source")}</th><th scope="col">{tr("State")}</th><th scope="col">{tr("Last read")}</th><th scope="col">{tr("What is monitored, what is left out, what to do")}</th></tr></thead>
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
        <summary><b>{tr("What Relay reads, and what it does not")}</b></summary>
        <p className="muted">Relay holds the current state of what you connect plus the updates it receives after connecting. It does not claim to hold a repository&apos;s full history, and each source below says where it stops.</p>
        <TableWrap label={tr("What each source reads")}>
          <table>
            <thead><tr><th scope="col">{tr("Source")}</th><th scope="col">{tr("Reads")}</th><th scope="col">{tr("Permission")}</th><th scope="col">{tr("Events")}</th><th scope="col">{tr("Bounds")}</th></tr></thead>
            <tbody>{COVERAGE_TABLE.map((r) => <tr key={r.kind}><th scope="row">{r.label}</th><td>{r.reads}</td><td>{r.permission}</td><td className="mono small">{r.events}</td><td>{r.bounds}</td></tr>)}</tbody>
          </table>
        </TableWrap>
      </details>

      {lead ? <ManifestImport c={c} startImport={startImport} /> : null}
    </div>
  );
}

function ManifestImport({ c, startImport }: { c: Ctx; startImport?: boolean }) {
  const tr = useText();
  const [text, setText] = useState('');
  const [target, setTarget] = useState('');
  const repos = c.snap.repositories.filter(r => r.status === 'active' || r.status === 'paused');
  const targetMissing = target !== '' && !repos.some(r => r.id === target);
  const [parsed, setParsed] = useState<{ ok: true; manifest: Manifest; warnings: number } | { ok: false; errors: string[] } | null>(null);

  const [reading, setReading] = useState(false);
  async function readFile(file: File) {
    setParsed(null);
    setText('');
    if (file.size > LIMITS.bytes) {
      setParsed({ ok: false, errors: ['Choose a manifest of 256 KiB or less.'] });
      return;
    }
    setReading(true);
    try { setText(await file.text()); }
    catch { setParsed({ ok: false, errors: ['Could not read this file. Choose it again or paste the JSON below.'] }); }
    finally { setReading(false); }
  }

  function check() {
    const r = parseManifest(text);
    setParsed(r.ok ? { ok: true, manifest: r.manifest, warnings: r.warnings.length } : { ok: false, errors: r.errors.slice(0, 6).map((e) => `Line ${e.line}: ${e.message}`) });
  }
  return (
    <details className="card" open={startImport || undefined}>
      <summary id="import-summary"><b>{tr("Add resources from a manifest")}</b></summary>
      <div className="stack">
        <p className="muted" style={{ margin: 0 }}>A <span className="mono">.relay.json</span> file lists what exists and what depends on what. Declared links count as confirmed. Anyone with a lead role can add one; nothing is read from GitHub for this.</p>
        <Field label={tr("Apply this manifest to")}>
          <select value={target} onChange={e => setTarget(e.target.value)}>
            <option value="">{tr("Shared workspace resources")}</option>
            {repos.map(r => <option key={r.id} value={r.id}>{r.full_name}</option>)}
          </select>
        </Field>
        <p className="small muted" role="status">{targetMissing ? 'Repository access changed. Choose another target.' : target
          ? 'New changes in this repository will match the file paths in the manifest.'
          : 'Everyone in this workspace can see shared resources. Choose a repository to match its changes automatically.'}</p>
        <Field label={tr("Choose a manifest file")} hint="Up to 256 KiB. Review the JSON below before adding it.">
          <input type="file" accept=".json,application/json" disabled={reading || c.busy} onChange={e => {
            const file = e.currentTarget.files?.[0];
            e.currentTarget.value = '';
            if (file) void readFile(file);
          }} />
        </Field>
        <Field label={tr("Manifest (JSON)")}><textarea disabled={reading || c.busy} value={text} onChange={(e) => { setText(e.target.value); setParsed(null); }} rows={8} spellCheck={false} /></Field>
        <div className="btn-row">
          <button type="button" className="btn btn-small" onClick={check} disabled={!text.trim()}>{tr("Check it")}</button>
          {parsed?.ok ? <button type="button" className="btn btn-small btn-accent" disabled={c.busy || targetMissing} onClick={async () => { await c.act((d: { resources: number; dependencies: number }) => `Added ${d.resources} resources and ${d.dependencies} links.`, c.api.importManifest(c.snap.workspace.id, parsed.manifest, target || null), () => { setText(''); setParsed(null); }); }}>{tr("Add")} {parsed.manifest.resources.length} resources and {parsed.manifest.dependencies.length} {tr("links")}</button> : null}
        </div>
        {parsed && !parsed.ok ? <Notice tone="err" role="alert"><ul style={{ margin: 0, paddingLeft: '1.1rem' }}>{parsed.errors.map((e) => <li key={e}>{e}</li>)}</ul></Notice> : null}
        {parsed?.ok ? <Notice tone="ok" role="status">{tr("The manifest is valid")}{parsed.warnings ? ` (${parsed.warnings} warnings)` : ''}. Adding it creates new resources; adding the same manifest twice is refused.</Notice> : null}
      </div>
    </details>
  );
}


function ProjectLinks({ c, repoId, installationId, owner }: { c: Ctx; repoId: string; installationId: string; owner: string }) {
  const tr = useText();
  const [links, setLinks] = useState<number[] | null>(null);
  const [number, setNumber] = useState('');
  const [failed, setFailed] = useState(false);
  const [revision, setRevision] = useState(0);
  const workspace = c.snap.workspace.id;
  useEffect(() => {
    let active = true;
    void c.api.linkedProjects(workspace, installationId).then(r => {
      if (active) { setLinks(r.ok ? r.data : null); setFailed(!r.ok); }
    });
    return () => { active = false; };
  }, [c.api, workspace, installationId, revision]);

  const change = async (n: number, link: boolean) => {
    const r = await c.act(link ? 'Project linked. Press Sync now to read it.' : 'Project unlinked. Existing activity stays in the workspace.',
      c.api.setProjectLink(repoId, n, link));
    if (r.ok) { setNumber(''); setRevision(v => v + 1); }
  };
  return (
    <div className="stack">
      <h4>{tr("GitHub Projects")}</h4>
      <p className="small muted">Link up to three boards for the {owner} organisation on this installation. Each sync keeps only items for the connected repository. The GitHub App needs permission to read organisation projects.</p>
      {failed ? <Notice tone="err" role="alert">Could not load linked projects.</Notice> : null}
      {links?.map(n => <div key={n} className="row"><span>{owner} #{n}</span>
        <button className="btn btn-small" type="button" disabled={c.busy} onClick={() => void change(n, false)}>Unlink project #{n}</button>
      </div>)}
      {links && links.length < 3 ? (
        <form className="row" onSubmit={e => { e.preventDefault(); void change(Number(number), true); }}>
          <Field label={tr("Project number")}><input type="number" min="1" max="2147483647" value={number} onChange={e => setNumber(e.target.value)} required /></Field>
          <button type="submit" className="btn btn-small" disabled={c.busy || !number || links.includes(Number(number))}>{tr("Link project")}</button>
        </form>
      ) : null}
    </div>
  );
}
