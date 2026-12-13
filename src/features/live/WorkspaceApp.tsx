'use client';

import { useText } from '../preferences/Preferences.tsx';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { analyzeLive, catchUpRepositories, mergeLive, openChangeRows } from '../../live/derive.ts';
import { providerRequest } from './RepoPicker.tsx';
import { createPoller, freshnessLabel, type PollerState } from '../../live/refresh.ts';
import type { Res } from '../../live/errors.ts';
import type { Snapshot } from '../../live/types.ts';
import { Notice, Wordmark } from '../ui/primitives.tsx';
import { BackendProvider, RequireSession, SignOut, useBackend } from './backend.tsx';
import { SECTIONS, type Ctx, type Section } from './common.tsx';
import { GraphSection, ImpactSection } from './sections/GraphImpact.tsx';
import { MembersSection } from './sections/Members.tsx';
import { Overview } from './sections/Overview.tsx';
import { RecoverySection } from './sections/Recovery.tsx';
import { ReleasesSection } from './sections/Releases.tsx';
import { Repositories } from './sections/Repositories.tsx';
import { WorkboardSection } from './sections/Workboard.tsx';

const isSection = (x: string | null | undefined): x is Section => SECTIONS.some((s) => s.id === x);
/** Every Nth poll also re-reads the slower tables (resources, links, releases, gates), so another person's additions appear. */
const FULL_RELOAD_EVERY = 8;

export function WorkspaceApp({ workspaceId }: { workspaceId: string }) {
  return (
    <BackendProvider>
      <RequireSession next={`/app/${workspaceId}`}>{(user) => <Loaded key={workspaceId + user.id} workspaceId={workspaceId} user={user} />}</RequireSession>
    </BackendProvider>
  );
}

type Message = { text: string; tone: 'ok' | 'warn' | 'err' };

function Loaded({ workspaceId, user }: { workspaceId: string; user: { id: string; email: string } }) {
  const tr = useText();
  const { api, refreshSession } = useBackend();
  const [snap, setSnap] = useState<Snapshot | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [removed, setRemoved] = useState(false);
  const [section, setSection] = useState<Section>('overview');
  const [message, setMessage] = useState<Message | null>(null);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [poll, setPoll] = useState<PollerState>({ status: 'idle', failures: 0, nextInMs: null, lastOkAt: null });
  const [, setClock] = useState(0);
  const [query] = useState(() => new URLSearchParams(typeof window === 'undefined' ? '' : window.location.search));
  const snapRef = useRef<Snapshot | null>(null);
  const inFlight = useRef<Promise<boolean> | null>(null);
  const snapshotKey = useRef<string | null>(null);
  const generation = useRef(0);
  const ticks = useRef(0);
  const first = useRef(true);
  const caughtUp = useRef(new Set<string>());
  snapRef.current = snap;

  // ------------------------------------------------------------------ loading
  const clearAccess = useCallback(() => {
    generation.current += 1;
    snapRef.current = null;
    setSnap(null);
    setDrafts({});
    setMessage(null);
    setRemoved(true);
  }, []);

  const fullReload = useCallback((afterWrite = false): Promise<boolean> => {
    if (!afterWrite && inFlight.current) return inFlight.current;
    const request = ++generation.current;
    const p = (async () => {
      // Read the key first. A concurrent edit will trigger another reload on the next poll.
      const key = await api.snapshotKey(workspaceId);
      const r = await api.loadSnapshot(workspaceId, user.id);
      if (generation.current !== request) return false;
      if (!r.ok) {
        if (r.error.code === 'not-member' && snapRef.current) {
          clearAccess();
          return false;
        }
        if (r.error.code === '28000') void refreshSession();
        if (snapRef.current) setMessage({ text: r.error.message, tone: 'err' });
        else setProblem(r.error.message);
        return false;
      }
      snapshotKey.current = key.ok ? key.data : null;
      setProblem(null);
      snapRef.current = r.data;
      setSnap(r.data);
      return true;
    })().finally(() => { if (inFlight.current === p) inFlight.current = null; });
    inFlight.current = p;
    return p;
  }, [api, workspaceId, user.id, refreshSession, clearAccess]);

  useEffect(() => { void fullReload(); }, [fullReload]);

  // One bounded catch-up per repository on entry. Manual sync remains available.
  useEffect(() => {
    if (!snap || caughtUp.current.size >= 3) return;
    const ids = catchUpRepositories(snap, new Date())
      .filter(id => !caughtUp.current.has(id)).slice(0, 3 - caughtUp.current.size);
    if (!ids.length) return;
    ids.forEach(id => caughtUp.current.add(id));
    void (async () => {
      let refreshed = false;
      for (const repositoryId of ids) {
        try {
          const gitlab = snap.repositories.find(r => r.provider === 'gitlab' && r.id === repositoryId);
          if (gitlab) {
            await providerRequest('gitlab', { action:'sync',workspace:snap.workspace.id,id:Number(gitlab.provider_repo_id) });
            refreshed = true;
            continue;
          }
          const queued = await api.requestSync(repositoryId);
          if (!queued.ok) continue;
          const response = await fetch('/api/sync', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ repositoryId }),
          });
          if (response.ok) refreshed = true;
        } catch { /* A queued job survives; manual sync can retry. */ }
      }
      if (refreshed) await fullReload(true);
    })();
  }, [snap, api, fullReload]);

  // The first screen: the section named in the address (the GitHub return uses ?tab=), else the overview.
  useEffect(() => {
    const fromHash = window.location.hash.slice(1);
    const wanted = isSection(fromHash) ? fromHash : isSection(query.get('tab')) ? (query.get('tab') as Section) : null;
    if (wanted) setSection(wanted);
    if (window.location.search) window.history.replaceState(null, '', `${window.location.pathname}${wanted ? `#${wanted}` : ''}`);
    const onHash = () => { const h = window.location.hash.slice(1); if (isSection(h)) setSection(h); };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, [query]);

  // ------------------------------------------------------------------ background refresh
  useEffect(() => {
    if (!snap) return;
    const poller = createPoller({
      load: async () => {
        const s = snapRef.current;
        if (!s) return false;
        if (inFlight.current) return inFlight.current;
        const request = generation.current;
        ticks.current += 1;
        if (ticks.current % FULL_RELOAD_EVERY === 0) return fullReload();
        const [key, r] = await Promise.all([
          api.snapshotKey(workspaceId),
          api.loadLive(workspaceId, s.releases.map((x) => x.id)),
        ]);
        if (request !== generation.current) return true;
        if (!r.ok) {
          if (r.error.code === '28000') void refreshSession();
          return false;
        }
        const me = r.data.members.find(m => m.user_id === s.meId);
        if (!me) { clearAccess(); return true; }
        const visible = new Map(r.data.repositories.map(repo => [repo.id, repo.status]));
        const accessChanged = me.role !== s.me.role || me.scope_all !== s.me.scope_all ||
          s.repositories.some(repo => visible.get(repo.id) !== repo.status);
        if (accessChanged) {
          // Do not retain a private graph while a replacement snapshot is loading.
          setSnap(null);
          setDrafts({});
          setMessage(null);
        }
        if (accessChanged || !key.ok || key.data !== snapshotKey.current) return fullReload();
        setSnap((prev) => (prev ? mergeLive(prev, r.data) : prev));
        return true;
      },
      visible: () => document.visibilityState === 'visible',
      now: () => Date.now(),
      schedule: (fn, ms) => window.setTimeout(fn, ms),
      cancel: (h) => window.clearTimeout(h as number),
      onState: setPoll,
    });
    poller.start();
    const onVisible = () => poller.visibilityChanged();
    document.addEventListener('visibilitychange', onVisible);
    const label = window.setInterval(() => setClock((n) => n + 1), 5000);
    return () => { poller.stop(); document.removeEventListener('visibilitychange', onVisible); window.clearInterval(label); };
    // The poller is created once the first snapshot is in; later snapshots are read through the ref.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [snap === null, api, workspaceId]);

  // Leaving with an unsaved note asks first. Nothing is stored anywhere else.
  useEffect(() => {
    if (!Object.values(drafts).some((v) => v.trim())) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [drafts]);

  // ------------------------------------------------------------------ derived
  const now = useMemo(() => new Date(), [snap?.fetchedAt]); // eslint-disable-line react-hooks/exhaustive-deps
  const derived = useMemo(() => (snap ? analyzeLive(snap, openChangeRows(snap, now)) : null), [snap, now]);
  const openChanges = useMemo(() => (snap ? openChangeRows(snap, now) : []), [snap, now]);

  // ------------------------------------------------------------------ actions
  const act = useCallback(async <T,>(okText: string | ((d: T) => string), p: Promise<Res<T>>, onWritten?: (data: T) => void): Promise<Res<T>> => {
    setBusy(true);
    const r = await p;
    setBusy(false);
    if (r.ok) {
      onWritten?.(r.data);
      setMessage({ text: typeof okText === 'function' ? okText(r.data) : okText, tone: 'ok' });
      await fullReload(true);
    } else {
      setMessage({ text: r.error.message, tone: r.error.code === '40001' ? 'warn' : 'err' });
      // A stale write means someone else changed it: show what is there now, as the message says.
      if (['40001', '42501', '23505'].includes(r.error.code ?? '')) await fullReload(true);
      if (r.error.code === '28000') void refreshSession();
    }
    return r;
  }, [fullReload, refreshSession]);

  const go = useCallback((s: Section) => {
    setSection(s);
    window.history.replaceState(null, '', `${window.location.pathname}#${s}`);
  }, []);
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    document.getElementById('section-heading')?.focus({ preventScroll: false });
  }, [section]);

  // ------------------------------------------------------------------ render
  if (removed) {
    return <div className="shell"><main id="main" tabIndex={-1} className="stack"><h1>{tr("You are no longer in this workspace")}</h1><p>{tr("Someone removed you, or the workspace was deleted. What you wrote stays with the workspace.")}</p><a className="btn btn-accent" href="/app">{tr("Back to your workspaces")}</a></main></div>;
  }
  if (!snap || !derived) {
    return (
      <div className="shell">
        <header className="site-header"><Wordmark /></header>
        <main id="main" tabIndex={-1} className="stack">
          {problem ? (
            <>
              <h1>{tr("This workspace could not be opened")}</h1>
              <Notice tone="err" role="alert">{problem}</Notice>
              <div className="btn-row"><button type="button" className="btn btn-accent" onClick={() => void fullReload()}>{tr("Try again")}</button><a className="btn btn-quiet" href="/app">{tr("All workspaces")}</a></div>
            </>
          ) : <p role="status" className="muted">{tr("Loading the workspace…")}</p>}
        </main>
      </div>
    );
  }

  const ctx: Ctx = {
    snap, api, now, analysis: derived.analysis, model: derived.model, openChanges, act, refresh: async () => { await fullReload(); }, go, busy, query,
    drafts,
    setDraft: (key, value) => setDrafts((d) => (d[key] === value ? d : { ...d, [key]: value })),
    clearDraft: (key) => setDrafts((d) => { if (!(key in d)) return d; const n = { ...d }; delete n[key]; return n; }),
  };
  const a = derived.analysis;
  const failing = poll.failures > 0;
  const approvedPlans = new Set(snap.plans.filter(p => p.status === 'approved').map(p => p.id));
  const activeTasks = snap.tasks.filter(t => approvedPlans.has(t.plan_id) && (t.status === 'todo' || t.status === 'doing'));

  return (
    <div>
      <header className="statusbar">
        <div className="shell statusbar-inner">
          <Wordmark href="/" />
          <span className="metric"><b>{snap.workspace.name}</b> <span className="muted small">{tr("you are")} {snap.me.display_name}, {snap.me.role}</span></span>
          <span className="metric" data-testid="status-review">{tr("Needs review")} <b>{a.outcome === 'incomplete' ? '?' : a.counts.affected}</b></span>
          <span className="metric" data-testid="freshness">{freshnessLabel(Date.now(), snap.fetchedAt)}</span>
          <span style={{ marginLeft: 'auto' }} className="row">
            <button type="button" className="btn btn-small btn-quiet" disabled={busy} onClick={() => void fullReload()}>{tr("Refresh")}</button>
            <a className="btn btn-small btn-quiet" href={`/app/settings?workspace=${workspaceId}`}>{tr("Settings")}</a>
            <a className="btn btn-small btn-quiet" href="/app">{tr("All workspaces")}</a>
            <SignOut />
          </span>
        </div>
      </header>

      <div className="shell">
        <div role="status" aria-live="polite" className="sr-only" data-testid="announce">{message?.tone === 'ok' ? message.text : ''}</div>
        {message && message.tone !== 'ok' ? (
          <div className={`notice ${message.tone === 'err' ? 'err' : 'warn'}`} role={message.tone === 'err' ? 'alert' : 'status'} style={{ marginTop: '0.75rem' }}>
            {message.text} <button type="button" className="rowbtn" onClick={() => setMessage(null)}>{tr("Dismiss")}</button>
          </div>
        ) : null}
        {failing ? (
          <div className="notice warn" role="status" style={{ marginTop: '0.75rem' }}>
            Could not refresh just now, so this screen may be out of date ({freshnessLabel(Date.now(), snap.fetchedAt).toLowerCase()}). Relay will try again{poll.nextInMs ? ` in ${Math.round(poll.nextInMs / 1000)} seconds` : ' when the tab is visible'}.{' '}
            <button type="button" className="rowbtn" onClick={() => void fullReload()}>{tr("Refresh now")}</button>
          </div>
        ) : null}
        {snap.truncated.length ? <div className="notice warn" role="status" style={{ marginTop: '0.75rem' }}>Relay loaded only part of {snap.truncated.join(', ')}. What is missing is unknown, not absent.</div> : null}

        <h1 className="sr-only">{tr("Relay workspace")} {snap.workspace.name}</h1>
        <div className="app">
          <nav className="sidenav" aria-label={tr("Sections")}>
            {SECTIONS.map((s) => (
              <button key={s.id} type="button" {...(section === s.id ? { 'aria-current': 'page' as const } : {})} onClick={() => go(s.id)}>
                <span>{tr(s.label)}</span>
                {s.id === 'impact' && a.counts.affected ? <span className="count">{a.counts.affected}</span> : null}
                {s.id === 'workboard' && activeTasks.length > 0 ? <span className="count">{activeTasks.length}</span> : null}
              </button>
            ))}
          </nav>
          <main id="main" tabIndex={-1} style={{ minWidth: 0 }}>
            {section === 'overview' ? <Overview c={ctx} /> : null}
            {section === 'repositories' ? <Repositories c={ctx} /> : null}
            {section === 'graph' ? <GraphSection c={ctx} /> : null}
            {section === 'impact' ? <ImpactSection c={ctx} /> : null}
            {section === 'recovery' ? <RecoverySection c={ctx} /> : null}
            {section === 'workboard' ? <WorkboardSection c={ctx} /> : null}
            {section === 'releases' ? <ReleasesSection c={ctx} /> : null}
            {section === 'members' ? <MembersSection c={ctx} /> : null}
          </main>
        </div>
      </div>
    </div>
  );
}

