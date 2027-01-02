'use client';

import { SignInHistory } from './SignInHistory.tsx';

import { Commands, useCommandPanel } from './Commands.tsx';
import { Icon } from '../ui/Icon.tsx';
import { useText } from '../preferences/Preferences.tsx';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { analyzeLive, catchUpRepositories, mergeLive, openChangeRows } from '../../live/derive.ts';
import { providerRequest } from './RepoPicker.tsx';
import { createPoller, freshnessLabel, type PollerState } from '../../live/refresh.ts';
import { fail, type Res } from '../../live/errors.ts';
import type { Snapshot } from '../../live/types.ts';
import { Notice, Wordmark } from '../ui/primitives.tsx';
import { BackendProvider, RequireSession, SignOut, useBackend } from './backend.tsx';
import { sharingScope } from '../../live/assistant.ts';
import { Assistant } from './Assistant.tsx';
import { SECTIONS, type Ctx, type Section } from './common.tsx';
import { GraphSection, ImpactSection } from './sections/GraphImpact.tsx';
import { MembersSection } from './sections/Members.tsx';
import { Overview } from './sections/Overview.tsx';
import { RecoverySection } from './sections/Recovery.tsx';
import { ReleasesSection } from './sections/Releases.tsx';
import { Repositories } from './sections/Repositories.tsx';
import { TeamChat } from './sections/TeamChat.tsx';
import { WorkboardSection } from './sections/Workboard.tsx';
import { roleLabel } from '../../domain/roles.ts';
import {
  DocumentationSection,
  IntegrationsSection,
  SecuritySection,
  SuggestionsSection,
} from './sections/SpecSections.tsx';

import { Sidebar, useSidebar, isSection, focusPages } from './Sidebar.tsx';
import { BranchPicker } from './BranchPicker.tsx';
import { BranchInspector } from './BranchInspector.tsx';
/** Every Nth poll also re-reads the slower tables (resources, links, releases, gates), so another person's additions appear. */
const FULL_RELOAD_EVERY = 8;

export function WorkspaceApp({ workspaceId }: { workspaceId: string }) {
  return (
    <BackendProvider>
      <RequireSession next={`/app/${workspaceId}`}>
        {(user) => <Loaded key={workspaceId + user.id} workspaceId={workspaceId} user={user} />}
      </RequireSession>
    </BackendProvider>
  );
}

type Message = { text: string; tone: 'ok' | 'warn' | 'err'; refreshError?: boolean };

function Loaded({ workspaceId, user }: { workspaceId: string; user: { id: string; email: string } }) {
  const tr = useText();
  const { api, refreshSession } = useBackend();
  const [snap, setSnap] = useState<Snapshot | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [removed, setRemoved] = useState(false);
  const sidebar = useSidebar(user.id, workspaceId);
  const { expanded, setDrawer } = sidebar;
  const [startImport, setStartImport] = useState(false);
  const [section, setSection] = useState<Section>('overview');
  const [message, setMessage] = useState<Message | null>(null);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [poll, setPoll] = useState<PollerState>({ status: 'idle', failures: 0, nextInMs: null, lastOkAt: null });
  const [clock, setClock] = useState(0);
  const [query] = useState(() => new URLSearchParams(typeof window === 'undefined' ? '' : window.location.search));
  const snapRef = useRef<Snapshot | null>(null);
  const inFlight = useRef<Promise<boolean> | null>(null);
  const snapshotKey = useRef<string | null>(null);
  const generation = useRef(0);
  const manualRefresh = useRef<(() => Promise<void>) | null>(null);
  const ticks = useRef(0);
  const first = useRef(true);
  const caughtUp = useRef(new Set<string>());
  snapRef.current = snap;

  // ------------------------------------------------------------------ loading
  const clearAccess = useCallback((removed = true) => {
    generation.current += 1;
    snapRef.current = null;
    setSnap(null);
    setDrafts({});
    setMessage(null);
    setRemoved(removed);
  }, []);

  const fullReload = useCallback(
    (afterWrite = false): Promise<boolean> => {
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
          if (['28000', '42501'].includes(r.error.code ?? '')) {
            clearAccess(false);
            setProblem(r.error.message);
            if (r.error.code === '28000') void refreshSession();
            return false;
          }
          if (snapRef.current) setMessage({ text: r.error.message, tone: 'err', refreshError: true });
          else setProblem(r.error.message);
          return false;
        }
        snapshotKey.current = key.ok ? key.data : null;
        setProblem(null);
        setMessage(previous => previous?.refreshError ? null : previous);
        snapRef.current = r.data;
        setSnap(r.data);
        return true;
      })().finally(() => {
        if (inFlight.current === p) inFlight.current = null;
      });
      inFlight.current = p;
      return p;
    },
    [api, workspaceId, user.id, refreshSession, clearAccess],
  );

  useEffect(() => {
    void fullReload();
  }, [fullReload]);

  // One bounded catch-up per repository on entry. Manual sync remains available.
  useEffect(() => {
    if (!snap || caughtUp.current.size >= 3 || document.hidden) return;
    const ids = catchUpRepositories(snap, new Date(), query.get('inspect'))
      .filter((id) => !caughtUp.current.has(id))
      .slice(0, 3 - caughtUp.current.size);
    if (!ids.length) return;
    ids.forEach((id) => caughtUp.current.add(id));
    void (async () => {
      let refreshed = false;
      for (const repositoryId of ids) {
        try {
          const queued = await api.requestSync(repositoryId);
          if (!queued.ok) continue;
          const response = await fetch('/api/sync', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ repositoryId }),
          });
          if (response.ok) refreshed = true;
        } catch {
          /* A queued job survives; manual sync can retry. */
        }
      }
      if (refreshed) await fullReload(true);
    })();
  }, [snap, api, fullReload, query]);

  // Poll only while visible, with a single writer per tab and a database version fence across tabs.
  useEffect(() => {
    let running = false,
      stopped = false;
    const backoff = new Map<string, number>();
    async function tick() {
      const s = snapRef.current;
      if (!s || running || stopped || document.hidden || !['owner', 'lead'].includes(s.me.role)) return;
      const due = (s.monitors ?? [])
        .filter(
          (m) =>
            (backoff.get(m.repository_id) ?? 0) < Date.now() &&
            (!m.observed_at || Date.now() - Date.parse(m.observed_at) >= 120_000),
        )
        .sort((a, b) => (a.observed_at ?? '').localeCompare(b.observed_at ?? ''))
        .slice(0, 3);
      if (!due.length) return;
      running = true;
      try {
        for (const m of due) {
          const repo = s.repositories.find((r) => r.id === m.repository_id && r.status === 'active');
          if (!repo || stopped) continue;
          try {
            await providerRequest(repo.provider ?? 'github', {
              action: 'refresh',
              workspace: workspaceId,
              repository: repo.id,
              version: m.version,
            });
            backoff.delete(repo.id);
          } catch {
            backoff.set(repo.id, Date.now() + 120_000);
          }
        }
        if (!stopped) await fullReload(true);
      } finally {
        running = false;
      }
    }
    const id = setInterval(() => void tick(), 30_000);
    return () => {
      stopped = true;
      clearInterval(id);
    };
  }, [workspaceId, fullReload]);

  const [selection, select] = useState({ id: query.get('inspect') || '', branch: '' });
  const initial = useRef(false);
  useEffect(() => {
    if (!sidebar.ready || initial.current) return;
    initial.current = true;
    const hash = location.hash.slice(1),
      tab = query.get('tab');
    const wanted = isSection(hash) ? hash : isSection(tab) ? tab : sidebar.layout.start;
    setSection(wanted);
    history.replaceState(history.state, '', location.pathname + '#' + wanted);
  }, [sidebar.ready, sidebar.layout.start, query]);
  useEffect(() => {
    const back = () => {
      const hash = location.hash.slice(1);
      if (isSection(hash)) {
        setSection(hash);
        setStartImport(false);
        setDrawer(false);
      }
    };
    window.addEventListener('hashchange', back);
    return () => window.removeEventListener('hashchange', back);
  }, [setDrawer]);
  // ------------------------------------------------------------------ background refresh
  useEffect(() => {
    if (!snap) return;
    const poller = createPoller({
      load: async (manual) => {
        const s = snapRef.current;
        if (!s) return false;
        if (inFlight.current) return inFlight.current;
        if (manual) return fullReload();
        const request = generation.current;
        ticks.current += 1;
        if (ticks.current % FULL_RELOAD_EVERY === 0) return fullReload();
        const [key, r] = await Promise.all([
          api.snapshotKey(workspaceId),
          api.loadLive(
            workspaceId,
            s.releases.map((x) => x.id),
          ),
        ]);
        if (request !== generation.current) return true;
        if (!r.ok) {
          if (['28000', '42501'].includes(r.error.code ?? '')) {
            clearAccess(false);
            setProblem(r.error.message);
            if (r.error.code === '28000') void refreshSession();
            return false;
          }
          return false;
        }
        const me = r.data.members.find((m) => m.user_id === s.meId);
        if (!me) {
          clearAccess();
          return true;
        }
        const visible = new Map(r.data.repositories.map((repo) => [repo.id, repo.status]));
        const accessChanged =
          me.version !== s.me.version ||
          me.role !== s.me.role ||
          me.scope_all !== s.me.scope_all ||
          s.repositories.some((repo) => visible.get(repo.id) !== repo.status);
        if (accessChanged) {
          // Do not retain a private graph while a replacement snapshot is loading.
          snapRef.current = null;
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
    manualRefresh.current = poller.refreshNow;
    poller.start();
    const onVisible = () => poller.visibilityChanged();
    document.addEventListener('visibilitychange', onVisible);
    const label = window.setInterval(() => setClock(Date.now()), 5000);
    return () => {
      manualRefresh.current = null;
      poller.stop();
      document.removeEventListener('visibilitychange', onVisible);
      window.clearInterval(label);
    };
    // The poller is created once the first snapshot is in; later snapshots are read through the ref.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [snap === null, api, workspaceId]);

  // Leaving with an unsaved note asks first. Nothing is stored anywhere else.
  useEffect(() => {
    if (!Object.values(drafts).some((v) => v.trim())) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [drafts]);

  // ------------------------------------------------------------------ derived
  // Keep freshness moving even when polling fails. Recompute the graph only on snapshot changes.
  const now = useMemo(
    () => new Date(Math.max(clock, Date.parse(snap?.fetchedAt ?? '') || Date.now())),
    [snap?.fetchedAt, clock],
  );
  const openChanges = useMemo(() => (snap ? openChangeRows(snap, new Date(snap.fetchedAt)) : []), [snap]);
  const derived = useMemo(() => (snap ? analyzeLive(snap, openChanges) : null), [snap, openChanges]);

  // ------------------------------------------------------------------ actions
  const act = useCallback(
    async <T,>(
      okText: string | ((d: T) => string),
      p: Promise<Res<T>>,
      onWritten?: (data: T) => void,
    ): Promise<Res<T>> => {
      setBusy(true);
      try {
        const r = await p.catch(() => fail('Could not confirm the change. Refresh before trying again.'));
        if (r.ok) {
          onWritten?.(r.data);
          // Publish success with the refreshed rows. A failed reload keeps its recovery notice.
          if (await fullReload(true)) {
            setMessage({ text: typeof okText === 'function' ? okText(r.data) : okText, tone: 'ok' });
          }
        } else {
          setMessage({ text: r.error.message, tone: r.error.code === '40001' ? 'warn' : 'err' });
          if (['40001', '42501', '23505'].includes(r.error.code ?? '')) await fullReload(true);
          if (r.error.code === '28000') {
            clearAccess(false);
            setProblem(r.error.message);
            void refreshSession();
          }
        }
        return r;
      } finally {
        setBusy(false);
      }
    },
    [fullReload, refreshSession, clearAccess],
  );

  const go = useCallback(
    (s: Section) => {
      setDrawer(false);
      setStartImport(false);
      setSection(s);
      if (location.hash !== '#' + s) history.pushState(null, '', location.pathname + '#' + s);
    },
    [setDrawer],
  );
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    document
      .getElementById(section === 'repositories' && startImport ? 'import-summary' : 'section-heading')
      ?.focus();
  }, [section, startImport]);

  const controls = useCommandPanel(query);
  // ------------------------------------------------------------------ render
  if (removed) {
    return (
      <div className="shell">
        <main id="main" tabIndex={-1} className="stack">
          <h1>{tr('You are no longer in this workspace')}</h1>
          <p>
            {tr('Someone removed you, or the workspace was deleted. What you wrote stays with the workspace.')}
          </p>
          <a className="btn btn-accent" href="/app">
            {tr('Back to your workspaces')}
          </a>
        </main>
      </div>
    );
  }
  if (!snap || !derived) {
    return (
      <div className="shell">
        <header className="site-header">
          <Wordmark />
        </header>
        <main id="main" tabIndex={-1} className="stack">
          {problem ? (
            <>
              <h1>{tr('This workspace could not be opened')}</h1>
              <Notice tone="err" role="alert">
                {problem}
              </Notice>
              <div className="btn-row">
                <button type="button" className="btn btn-accent" onClick={() => void fullReload()}>
                  {tr('Try again')}
                </button>
                <a className="btn btn-quiet" href="/app">
                  {tr('All workspaces')}
                </a>
              </div>
            </>
          ) : (
            <p role="status" className="muted">
              {tr('Loading the workspace…')}
            </p>
          )}
        </main>
      </div>
    );
  }

  const repos = snap.repositories.filter((r) => r.status === 'active');
  // A stale or revoked explicit selection must never silently open another repository.
  const repo = selection.id ? repos.find((r) => r.id === selection.id) : repos[0];
  const branch =
    (selection.id === repo?.id && selection.branch) ||
    snap.monitors?.find((m) => m.repository_id === repo?.id)?.branch ||
    repo?.default_branch ||
    '';
  const scoped = focusPages[section];
  const ctx: Ctx = {
    selectedId: repo?.id,
    selectedBranch: branch,
    browse: (id, branch = '') => select({ id, branch }),
    snap,
    api,
    now,
    analysis: derived.analysis,
    model: derived.model,
    openChanges,
    act,
    refresh: async () => {
      await fullReload(true);
    },
    go,
    busy,
    query,
    drafts,
    setDraft: (key, value) => setDrafts((d) => (d[key] === value ? d : { ...d, [key]: value })),
    clearDraft: (key) =>
      setDrafts((d) => {
        if (!(key in d)) return d;
        const n = { ...d };
        delete n[key];
        return n;
      }),
  };
  const a = derived.analysis;
  const failing = poll.failures > 0;
  const initials =
    snap.me.display_name
      .trim()
      .split(/ +/)
      .slice(0, 2)
      .map((n) => n[0])
      .join('')
      .toUpperCase() || 'R';
  return (
    <div className="relay-layout">
      <header className="topbar">
        <div className="tb-l">
          <button
            id="sidebar-toggle"
            className="mini-icon"
            type="button"
            aria-label={tr('All sections')}
            aria-controls="workspace-sections"
            aria-expanded={expanded}
            onClick={sidebar.toggle}
          >
            <Icon name={expanded ? 'close' : 'grid'} />
          </button>
          <Wordmark href="/app" />
          <span className="vsep" />
          <a className="workspace-name" href="/app" title={tr('All workspaces')}>
            {snap.workspace.name}
          </a>
          {repo && (
            <div className="scope">
              <select
                aria-label={tr('Repository')}
                value={repo.id}
                onChange={(e) => {
                  ctx.browse(e.target.value);
                  if (!scoped && section !== 'workboard') go('changes');
                }}
              >
                {repos.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.full_name}
                  </option>
                ))}
              </select>
              <BranchPicker
                key={repo.id}
                workspace={workspaceId}
                repo={repo}
                branch={branch}
                choose={(name) => {
                  ctx.browse(repo.id, name);
                  if (!scoped) go('changes');
                }}
              />
            </div>
          )}
        </div>
        <div className="tb-r">
          <Commands c={ctx} controls={controls} />
          <Assistant key={sharingScope(snap)} c={ctx} />
          <a
            className="initials"
            aria-label={initials + ' · Account'}
            href={'/app/settings?workspace=' + workspaceId}
          >
            {initials}
          </a>
        </div>
      </header>
      <div className="shell-body">
        {sidebar.drawer && <button className="scrim" aria-label="Close sidebar" onClick={sidebar.toggle} />}
        <div className="sidebar-slot" hidden={!expanded}>
          <Sidebar
            sidebar={sidebar}
            section={section}
            go={go}
            workspace={workspaceId}
            shortcuts={() => controls.setPanel('shortcuts')}
          />
        </div>
        <div className="relay-page" inert={sidebar.drawer}>
          <div role="status" aria-live="polite" className="sr-only" data-testid="announce">
            {message?.tone === 'ok' ? message.text : ''}
          </div>
          {message && message.tone !== 'ok' ? (
            <div
              className={`notice ${message.tone === 'err' ? 'err' : 'warn'}`}
              role={message.tone === 'err' ? 'alert' : 'status'}
              style={{ marginTop: '0.75rem' }}
            >
              {message.text}{' '}
              <button type="button" className="rowbtn" onClick={() => setMessage(null)}>
                {tr('Dismiss')}
              </button>
            </div>
          ) : null}
          {failing ? (
            <div className="notice warn" role="status" style={{ marginTop: '0.75rem' }}>
              Could not refresh just now, so this screen may be out of date (
              {freshnessLabel(Date.now(), snap.fetchedAt).toLowerCase()}).{' '}
              {poll.status === 'loading' ? tr('Refreshing…') : poll.status === 'paused'
                ? tr('Relay will retry when this tab is visible.') : tr('Relay will retry automatically.')}{' '}
              <button type="button" className="rowbtn" disabled={busy || poll.status === 'loading'} onClick={() => void manualRefresh.current?.()}>
                {tr('Refresh now')}
              </button>
            </div>
          ) : null}
          {snap.truncated.length ? (
            <div className="notice warn" role="status" style={{ marginTop: '0.75rem' }}>
              Relay loaded only part of {snap.truncated.join(', ')}. What is missing is unknown, not absent.
            </div>
          ) : null}

          <h1 className="sr-only">
            {tr('Relay workspace')} {snap.workspace.name}
          </h1>
          <main id="main" tabIndex={-1} style={{ minWidth: 0 }}>
            <SignInHistory />
            {section === 'overview' ? (
              <Overview
                c={ctx}
                openTool={controls.setPanel}
                startImport={() => {
                  go('repositories');
                  setStartImport(true);
                }}
              />
            ) : null}
            {section === 'repositories' ? <Repositories c={ctx} startImport={startImport} /> : null}
            {section === 'graph' ? <GraphSection c={ctx} /> : null}
            {section === 'impact' ? <ImpactSection c={ctx} /> : null}
            {section === 'recovery' ? <RecoverySection c={ctx} /> : null}
            {section === 'chat' ? <TeamChat c={ctx} /> : null}
            {section === 'workboard' ? <WorkboardSection c={ctx} /> : null}
            {section === 'releases' ? <ReleasesSection c={ctx} /> : null}
            {section === 'members' ? <MembersSection c={ctx} /> : null}
            {section === 'security' ? <SecuritySection c={ctx} /> : null}
            {section === 'documentation' ? <DocumentationSection c={ctx} /> : null}
            {section === 'suggestions' ? <SuggestionsSection c={ctx} /> : null}
            {section === 'integrations' ? <IntegrationsSection c={ctx} /> : null}
            {selection.id && !repo && (
              <Notice tone="warn" role="status">
                {tr('This repository is no longer available. Check your access or choose another repository.')}
                <button className="rowbtn" type="button" onClick={() => { ctx.browse(''); go('repositories'); }}>
                  {tr('Review repository access')}
                </button>
              </Notice>
            )}
            {scoped && (
              <div className="stack">
                <h2 id="section-heading" tabIndex={-1}>
                  {tr(SECTIONS.find((s) => s.id === section)!.label)}
                </h2>
                {repo ? (
                  <>
                  {section === 'diagrams' && (
                    <div className="repo-next">
                      <p>{tr('Explore the folders on this branch. Choose a folder to see more detail.')}</p>
                      <div className="btn-row">
                        <button type="button" className="btn btn-small" onClick={() => go('repositories')}>{tr('Repository diagnostics')}</button>
                        <button type="button" className="btn btn-small" onClick={() => go('pipelines')}>{tr('View pipelines')}</button>
                        <button type="button" className="btn btn-small" onClick={() => go('members')}>{tr('Team members')}</button>
                      </div>
                    </div>
                  )}
                  {section === 'diagrams' && repo.id === query.get('inspect') && query.get('scan') === 'retry' && (
                    <Notice tone="warn" role="status">{tr('The first scan could not finish. Retry from Repository diagnostics.')}</Notice>
                  )}
                  <BranchInspector
                    key={JSON.stringify([repo.id, branch, section, repo.content_inspection])}
                    c={ctx}
                    repo={repo}
                    manage={snap.me.role === 'owner' || snap.me.can_connect_repos}
                    focusPage={scoped}
                  />
                  </>
                ) : (
                  <button className="rowbtn" onClick={() => go('repositories')}>
                    {tr('Connect a repository')}
                  </button>
                )}
              </div>
            )}
          </main>
          <footer className="workspace-footer">
            <span data-testid="status-review">
              {tr('Needs review')} {a.outcome === 'incomplete' ? '?' : a.counts.affected}
            </span>
            <span data-testid="freshness">{freshnessLabel(Date.now(), snap.fetchedAt)}</span>
            <button
              className="mini-icon"
              aria-label={tr('Refresh')}
              disabled={busy || poll.status === 'loading'}
              onClick={() => void manualRefresh.current?.()}
            >
              <Icon name="refresh" />
            </button>
            <span>
              {snap.me.display_name}, {tr(roleLabel(snap.me.role))}
            </span>
            <SignOut />
          </footer>
        </div>
      </div>
    </div>
  );
}
