'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { applyAction, currentAnalysis, initialState } from '../../demo/state.ts';
import type { Action, DemoState } from '../../demo/state.ts';
import { baselineModel, deriveModel } from '../../demo/model.ts';
import { browserStorage, clearProgress, initialUi, loadProgress, saveProgress } from '../../demo/storage.ts';
import type { StorageLike, UiProgress } from '../../demo/storage.ts';
import { RELEASE_NAME, SAMPLE_LABEL } from '../../demo/parcelroom.ts';
import { Progress, StatePill, Wordmark } from '../ui/primitives.tsx';
import { Guide } from './Guide.tsx';
import { OverviewSection, ReposSection } from './OverviewRepos.tsx';
import { RecoverySection, WorkboardSection } from './RecoveryBoard.tsx';
import { ReleaseSection } from './Release.tsx';
import { ImpactSection, TraceSection } from './TraceImpact.tsx';
import { SECTIONS } from './types.ts';
import type { Dispatch, DispatchOptions, Section } from './types.ts';

const now = () => new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');

function describe(action: Action, state: DemoState): string {
  const m = deriveModel(state);
  switch (action.type) {
    case 'apply-event':
      return action.event === 'migration' ? `Applied the sample migration. ${m.analysis.summary}` : `Changed the brand assets. ${m.analysis.summary}`;
    case 'decide-edge':
      return `Relationship ${action.action === 'restore' ? 'decision undone' : `${action.action}ed`}. ${m.analysis.summary}`;
    case 'set-constraints':
    case 'choose-strategy':
    case 'set-estimate':
      return m.recommendation.explanation;
    case 'approve-plan':
      return `Plan approved with ${state.tasks.filter((t) => t.planId === state.plan?.id).length} tasks.`;
    case 'undo-plan':
      return 'Plan undone. Its history is kept.';
    case 'task':
      return `Task updated. ${m.readiness.headline}.`;
    case 'load-fix':
      return `Sample fix loaded as a new revision, ${m.revision}. ${m.readiness.headline}.`;
    case 'record-run':
    case 'sign-off':
      return `${m.readiness.headline}.`;
    case 'review-finding':
      return 'Marked as reviewed.';
    case 'reset':
      return 'The sample was reset to the start.';
  }
}

export function DemoApp() {
  const [state, setState] = useState<DemoState>(() => initialState());
  const [ui, setUi] = useState<UiProgress>(() => initialUi());
  const [section, setSection] = useState<Section>('overview');
  const [message, setMessage] = useState<{ tone: 'ok' | 'err' | 'warn'; text: string } | null>(null);
  const [saved, setSaved] = useState<{ persisted: boolean; reason?: string } | null>(null);
  const [mounted, setMounted] = useState(false);
  const [elapsedMs, setElapsedMs] = useState<number | null>(null);
  const stateRef = useRef(state);
  const storageRef = useRef<StorageLike | null>(null);
  const focusRef = useRef<string | null>(null);

  // Restore saved progress after the first render, so the server HTML and the first client render agree.
  useEffect(() => {
    const storage = browserStorage();
    storageRef.current = storage;
    const loaded = loadProgress(storage);
    stateRef.current = loaded.state;
    setState(loaded.state);
    setUi(loaded.ui);
    if (loaded.source === 'discarded' && loaded.reason) setMessage({ tone: 'warn', text: loaded.reason });
    const hash = window.location.hash.replace('#', '') as Section;
    if (SECTIONS.some((s) => s.id === hash)) setSection(hash);
    setMounted(true);
  }, []);

  useEffect(() => {
    if (!mounted) return;
    setSaved(saveProgress(storageRef.current, state, ui, now()));
  }, [state, ui, mounted]);

  useEffect(() => {
    if (!mounted) return;
    const t0 = performance.now();
    currentAnalysis(state);
    setElapsedMs(Math.max(0, Math.round((performance.now() - t0) * 10) / 10));
  }, [state, mounted]);

  // Other tabs: a reset or a change elsewhere is picked up rather than silently overwritten.
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.storageArea !== storageRef.current || e.key === null) return;
      const loaded = loadProgress(storageRef.current);
      stateRef.current = loaded.state;
      setState(loaded.state);
      setUi(loaded.ui);
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const model = useMemo(() => deriveModel(state), [state]);
  const baseline = useMemo(() => baselineModel(), []);

  const go = useCallback((next: Section, focusId?: string) => {
    setSection(next);
    focusRef.current = focusId ?? 'section-heading';
    try {
      window.history.replaceState(null, '', `#${next}`);
    } catch {
      /* ignore */
    }
  }, []);

  const dispatch: Dispatch = useCallback(
    (action, options?: DispatchOptions) => {
      const out = applyAction(stateRef.current, action, { now });
      if (!out.result.ok) {
        setMessage({ tone: 'err', text: out.result.message });
        return out.result;
      }
      stateRef.current = out.state;
      setState(out.state);
      if (action.type === 'reset') {
        clearProgress(storageRef.current);
        setUi(initialUi());
      }
      setMessage({ tone: 'ok', text: out.result.note ?? describe(action, out.state) });
      if (options?.go) go(options.go, options.focus);
      else if (options?.focus) focusRef.current = options.focus;
      return out.result;
    },
    [go],
  );

  useEffect(() => {
    const id = focusRef.current;
    if (!id) return;
    focusRef.current = null;
    requestAnimationFrame(() => document.getElementById(id)?.focus({ preventScroll: false }));
  });

  const props = { state, model, baseline, dispatch, go };
  const r = model.readiness;

  return (
    <div data-ready={mounted ? 'true' : 'false'}>
      <header className="statusbar">
        <div className="shell statusbar-inner">
          <Wordmark href="/" />
          <span className="sample-badge">{SAMPLE_LABEL}</span>
          <span className="metric"><b>{RELEASE_NAME}</b> <span className="mono" title="Sample revision hash">{model.revision}</span></span>
          <span data-testid="status-pill"><StatePill state={r.status} /></span>
          <span className="metric" data-testid="status-board">Board <b>{r.counts.boardDone}/{r.counts.boardTotal}</b></span>
          <span className="metric" data-testid="status-checks">Checks <Progress done={r.counts.gatesCurrent} total={r.counts.gatesTotal} label="Required checks current" /> <b>{r.counts.gatesCurrent}/{r.counts.gatesTotal}</b></span>
          <span className="metric" data-testid="status-review">Needs review <b>{model.analysis.outcome === 'incomplete' ? '?' : model.analysis.counts.affected}</b></span>
          <span style={{ marginLeft: 'auto' }} className="row">
            {ui.guideDismissed ? <button type="button" className="btn btn-small btn-quiet" onClick={() => setUi({ ...ui, guideDismissed: false })}>Show the guide</button> : null}
            <button type="button" className="btn btn-small btn-quiet" onClick={() => dispatch({ type: 'reset' }, { go: 'overview', focus: 'section-heading' })}>Reset</button>
          </span>
        </div>
      </header>

      <div className="shell">
        <div role="status" aria-live="polite" className="sr-only" data-testid="announce">{message?.text ?? ''}</div>
        {message && message.tone !== 'ok' ? (
          <div className={`notice ${message.tone === 'err' ? 'err' : 'warn'}`} role={message.tone === 'err' ? 'alert' : 'status'} style={{ marginTop: '0.75rem' }}>
            {message.text} <button type="button" className="rowbtn" onClick={() => setMessage(null)}>Dismiss</button>
          </div>
        ) : null}
        {mounted && saved && !saved.persisted ? <div className="notice warn" role="status" style={{ marginTop: '0.75rem' }}>{saved.reason}</div> : null}

        <div className="app">
          <nav className="sidenav" aria-label="Sections">
            {SECTIONS.map((s) => (
              <button key={s.id} type="button" {...(section === s.id ? { 'aria-current': 'page' as const } : {})} onClick={() => go(s.id)}>
                <span>{s.label}</span>
                {s.id === 'impact' && model.analysis.counts.affected ? <span className="count">{model.analysis.counts.affected}</span> : null}
                {s.id === 'releases' ? <span className="count">{r.counts.gatesCurrent}/{r.counts.gatesTotal}</span> : null}
              </button>
            ))}
          </nav>

          <main id="main" tabIndex={-1} style={{ minWidth: 0 }}>
            {!ui.guideDismissed ? <Guide state={state} model={model} section={section} dispatch={dispatch} go={go} onSkip={() => setUi({ ...ui, guideDismissed: true })} /> : null}
            {section === 'overview' ? <OverviewSection {...props} /> : null}
            {section === 'repositories' ? <ReposSection {...props} /> : null}
            {section === 'graph' ? <TraceSection {...props} /> : null}
            {section === 'impact' ? <ImpactSection {...props} elapsedMs={elapsedMs} /> : null}
            {section === 'recovery' ? <RecoverySection {...props} /> : null}
            {section === 'workboard' ? <WorkboardSection {...props} /> : null}
            {section === 'releases' ? <ReleaseSection {...props} /> : null}
          </main>
        </div>
      </div>
    </div>
  );
}
