'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { LiveApi } from '../../live/api.ts';
import { Notice, Wordmark } from '../ui/primitives.tsx';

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
    body: 'Open Repositories in your workspace. Owners and authorised leads can choose which GitHub repositories Relay reads.',
    steps: [
      'Enter the repository URL, choose Continue on GitHub and grant the app access to the selected repository.',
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
      'Review the latest change and required sign-offs before you ship. Find this tutorial again in Settings.',
    ],
  },
] as const;

type Outcome = 'completed' | 'skipped';

export function Tutorial({ onExit, replay = false }: { onExit: (outcome: Outcome) => Promise<boolean>; replay?: boolean }) {
  const [step, setStep] = useState(0);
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
      <header className="site-header"><Wordmark /><span className="muted small">Getting started</span></header>
      <main id="main" tabIndex={-1} className="walkthrough">
        <div className="row between">
          <span className="eyebrow">{replay ? 'Relay tutorial' : 'Welcome to Relay'}</span>
          <button type="button" className="btn btn-small btn-quiet" disabled={busy} onClick={() => void leave('skipped')}>{replay ? 'Close tutorial' : 'Skip tutorial'}</button>
        </div>
        <ol className="chapters" aria-label="Tutorial progress">
          {chapters.map((ch, i) => (
            <li key={ch.label} aria-current={step === i ? 'step' : undefined} className={i <= step ? 'visited' : ''}>
              <button type="button" disabled={busy} onClick={() => setStep(i)} aria-label={`Step ${i + 1}, ${ch.label}`}>
                <span className="mono">0{i + 1}</span><span>{ch.label}</span>
              </button>
            </li>
          ))}
        </ol>
        <section aria-labelledby="tutorial-heading">
          <p className="muted small">Step {step + 1} of {chapters.length}</p>
          <h1 ref={heading} tabIndex={-1} id="tutorial-heading">{chapter.title}</h1>
          <p className="intro">{chapter.body}</p>
          <ol className="instructions">{chapter.steps.map(line => <li key={line}>{line}</li>)}</ol>
        </section>
        {failed ? <Notice tone="err" role="alert">We couldn’t save your choice. Check your connection and try again.</Notice> : null}
        <div className="row between">
          {step > 0 ? <button className="btn btn-quiet" type="button" disabled={busy} onClick={() => setStep(step - 1)}>Back</button> : <span className="small muted">Replay anytime in Settings.</span>}
          <button className="btn btn-accent" type="button" disabled={busy} onClick={() => last ? void leave('completed') : setStep(step + 1)}>
            {last ? (replay ? 'Back to Settings' : 'Finish tutorial') : 'Next'}
          </button>
        </div>
      </main>
    </div>
  );
}

export function FirstVisit({ api, userId, children }: { api: LiveApi; userId: string; children: ReactNode }) {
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
      {state === 'checking' ? <p role="status">Opening Relay…</p> : (
        <div className="stack">
          <h1>We couldn’t load your preferences</h1>
          <p role="alert">Try again or continue and open the tutorial from Settings.</p>
          <div className="btn-row">
            <button className="btn btn-primary" onClick={() => { setState('checking'); setAttempt(a => a + 1); }}>Retry</button>
            <button className="btn" onClick={() => setState('ready')}>Continue</button>
          </div>
        </div>
      )}
    </main>
  );
}
