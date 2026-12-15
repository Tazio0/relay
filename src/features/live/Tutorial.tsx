'use client';

import { useText } from '../preferences/Preferences.tsx';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { LiveApi } from '../../live/api.ts';
import { Icon, type IconName } from '../ui/Icon.tsx';
import { Notice, Wordmark } from '../ui/primitives.tsx';

const chapterIcons: readonly IconName[] = ['space', 'repo', 'branch', 'grid', 'shield'];

const chapters = [
  {
    title: 'Start with a workspace',
    label: 'Workspace',
    body: 'A workspace keeps your team’s repositories, releases and decisions together. You can belong to more than one.',
    steps: [
      'If someone sent you a join link, open it or paste it under Join with a link.',
      'Starting a team? Choose Create a workspace, name it and enter the name your teammates will see.',
      'As the owner, open Members to create a join link and choose what each person can access.',
    ],
  },
  {
    title: 'Connect the work you want to follow',
    label: 'Repositories',
    body: 'Open Repositories in your workspace. Owners and authorised leads can connect repositories.',
    steps: [
      'Choose GitHub or GitLab, allow read access and select a repository. Pick an existing workspace or create one.',
      'Run Sync now. Open Sources to check what Relay could read and which permissions are missing.',
      'To describe dependencies yourself, use Add resources from a manifest. Choose the repository whose file paths it describes.',
    ],
  },
  {
    title: 'Find what needs another look',
    label: 'Impact',
    body: 'Start in Impact after a push, or record a change yourself. A resource on this list needs review. It may still work correctly.',
    steps: [
      'Select a resource in Dependency graph to trace the path back to the change.',
      'Check the evidence for each link. A dashed line means the relationship was inferred.',
      'An empty graph needs input. Ask a lead to add resources or connect the relevant repository.',
    ],
  },
  {
    title: 'Agree on the next steps',
    label: 'Recovery',
    body: 'In Recovery, choose a release, compare options and propose a plan. The team decides which approach to use.',
    steps: [
      'Owners and leads can approve a plan and assign tasks.',
      'Use Workboard to update your tasks and keep the discussion next to the work.',
      'Viewers can follow progress and read evidence without changing the workspace.',
    ],
  },
  {
    title: 'Verify the release',
    label: 'Releases',
    body: 'Open Releases to check the branch, commit and required checks together. Completing a task does not automatically approve a release.',
    steps: [
      'A lead sets the candidate and adds each required workflow or manual check.',
      'Inspect missing or stale results. A pass on an earlier revision cannot prove the current one.',
      'Use the bell to choose which repositories to watch. Press ? in a workspace for shortcuts.',
      'Review the latest change and required sign-offs before you ship. Find this tutorial again in Settings.',
    ],
  },
] as const;

type Outcome = 'completed' | 'skipped';

export function Tutorial({ onExit, replay = false }: { onExit: (outcome: Outcome) => Promise<boolean>; replay?: boolean }) {
  const tr = useText();
  const [step, setStep] = useState(0);
  const [visited, setVisited] = useState(() => new Set([0]));
  function goTo(next: number) {
    setVisited(previous => new Set([...previous, next]));
    setStep(next);
  }
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const chapter = chapters[step]!;
  const last = step === chapters.length - 1;
  useEffect(() => { heading.current?.focus(); }, [step]);
  async function leave(outcome: Outcome) {
    if (busy) return;
    setBusy(true);
    try { setFailed(!(await onExit(outcome))); } catch { setFailed(true); }
    finally { setBusy(false); }
  }
  return (
    <div className="shell">
      <header className="site-header"><Wordmark /><span className="muted small">{tr("Getting started")}</span></header>
      <main id="main" tabIndex={-1} className="walkthrough">
        <div className="row between">
          <span className="eyebrow">{replay ? tr('Relay tutorial') : tr('Welcome to Relay')}</span>
          <button type="button" className="btn btn-small btn-quiet" disabled={busy} onClick={() => void leave('skipped')}>{replay ? tr('Close tutorial') : tr('Skip tutorial')}</button>
        </div>
        <ol className="chapters" aria-label={tr("Tutorial progress")}>
          {chapters.map((ch, i) => (
            <li key={tr(ch.label)} aria-current={step === i ? 'step' : undefined} className={visited.has(i) ? 'visited' : ''}>
              <button type="button" disabled={busy} onClick={() => goTo(i)} aria-label={`${tr("Step")} ${i + 1}, ${tr(ch.label)}`}>
                <span className="chapter-number"><Icon name={chapterIcons[i]!} size={18}/><span className="mono">0{i + 1}</span></span><span>{tr(ch.label)}</span>
              </button>
            </li>
          ))}
        </ol>
        <section className="tutorial-content" aria-labelledby="tutorial-heading">
          <p className="muted small tutorial-step">{tr("Step")} {step + 1} {tr("of")} {chapters.length}</p>
          <h1 ref={heading} tabIndex={-1} id="tutorial-heading">{tr(chapter.title)}</h1>
          <p className="intro">{tr(chapter.body)}</p>
          <ol className="instructions">{chapter.steps.map(line => <li key={line}>{tr(line)}</li>)}</ol>
        </section>
        {failed ? <Notice tone="err" role="alert">{tr("We couldn’t save your choice. Check your connection and try again.")}</Notice> : null}
        <div className="row between tutorial-actions">
          {step > 0 ? <button className="btn btn-quiet" type="button" disabled={busy} onClick={() => goTo(step - 1)}><Icon name="back"/>{tr("Back")}</button> : <span className="small muted">{tr("Replay anytime in Settings.")}</span>}
          <button className="btn btn-accent" type="button" disabled={busy} onClick={() => last ? void leave('completed') : goTo(step + 1)}>
            {last ? (replay ? tr('Back to Settings') : tr('Finish tutorial')) : tr('Next')}<Icon name={last ? 'tick' : 'arrow'}/>
          </button>
        </div>
      </main>
    </div>
  );
}

export function FirstVisit({ api, userId, children }: { api: LiveApi; userId: string; children: ReactNode }) {
  const tr = useText();
  const [state, setState] = useState<'checking' | 'new' | 'ready' | 'error'>('checking');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    void api.tutorialSeen(userId).then(result => {
      if (active) setState(!result.ok ? 'error' : result.data ? 'ready' : 'new');
    });
    return () => { active = false; };
  }, [api, userId, attempt]);

  if (state === 'ready') return <>{children}</>;
  if (state === 'new') return <Tutorial onExit={async outcome => {
    const saved = await api.finishTutorial(outcome);
    if (saved.ok) setState('ready');
    return saved.ok;
  }} />;
  return (
    <main className="shell walkthrough" id="main" tabIndex={-1}>
      {state === 'checking' ? <p role="status">{tr("Opening Relay…")}</p> : (
        <div className="stack">
          <h1>{tr("We couldn’t load your preferences")}</h1>
          <p role="alert">{tr("Try again or continue and open the tutorial from Settings.")}</p>
          <div className="btn-row">
            <button className="btn btn-primary" onClick={() => { setState('checking'); setAttempt(a => a + 1); }}>{tr("Retry")}</button>
            <button className="btn" onClick={() => setState('ready')}>{tr("Continue")}</button>
          </div>
        </div>
      )}
    </main>
  );
}
