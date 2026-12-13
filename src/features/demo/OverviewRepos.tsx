'use client';

import { useState } from 'react';
import { Progress, StatePill, TableWrap } from '../ui/primitives.tsx';
import type { DemoModel } from '../../demo/model.ts';
import { SAMPLE_EVENTS, RELEASE_NAME, BASELINE_REVISION, REPO, BRAND_REPO, REF } from '../../demo/parcelroom.ts';
import type { SectionProps } from './types.ts';

function Summary({ title, model, id }: { title: string; model: DemoModel; id: string }) {
  const r = model.readiness;
  return (
    <section className="card" aria-labelledby={id}>
      <h3 id={id}>{title}</h3>
      <div className="stack">
        <div className="row">
          <StatePill state={r.status} />
          <span className="mono small">{model.revision}</span>
        </div>
        <p className="muted" style={{ margin: 0 }}>{r.headline}.</p>
        <dl className="kv small">
          <dt>Board</dt>
          <dd>{r.counts.boardDone} of {r.counts.boardTotal} tasks done</dd>
          <dt>Required checks</dt>
          <dd><Progress done={r.counts.gatesCurrent} total={r.counts.gatesTotal} label="Required checks current" /> {r.counts.gatesCurrent} of {r.counts.gatesTotal} current</dd>
          <dt>Needs review</dt>
          <dd>{model.analysis.outcome === 'incomplete' ? 'Unknown (analysis incomplete)' : `${model.analysis.counts.affected} resources`}</dd>
        </dl>
      </div>
    </section>
  );
}

export function OverviewSection({ state, model, baseline, dispatch, go }: SectionProps) {
  const [view, setView] = useState<'now' | 'before' | 'both'>('both');
  const changed = state.changes.length > 0;
  const migration = SAMPLE_EVENTS.migration;
  const applied = state.changes.some((c) => c.id === migration.change.id);
  const brandApplied = state.changes.some((c) => c.id === SAMPLE_EVENTS.brand.change.id);
  const reverted = model.analysis.revertedChanges.length > 0;
  return (
    <div className="stack">
      <div>
        <h1 id="section-heading" tabIndex={-1}>{RELEASE_NAME}</h1>
        <p className="lead muted" style={{ fontSize: '1.1rem' }}>What changed after we marked it done? Completion doesn&apos;t mean consistency.</p>
      </div>

      {changed ? (
        <>
          <fieldset className="card card-tight" style={{ border: '1px solid var(--line)' }}>
            <legend className="small muted" style={{ padding: '0 0.4rem' }}>Compare</legend>
            <div className="btn-row" role="radiogroup" aria-label="Before and after">
              {([['before', 'Before the change'], ['now', 'Now'], ['both', 'Side by side']] as const).map(([id, label]) => (
                <button key={id} type="button" role="radio" aria-checked={view === id} className={`btn btn-small ${view === id ? 'btn-primary' : 'btn-quiet'}`} onClick={() => setView(id)}>
                  {label}
                </button>
              ))}
            </div>
          </fieldset>

          <div className={view === 'both' ? 'grid grid-2' : ''}>
            {view !== 'now' ? <Summary id="sum-before" title={`Before: baseline ${BASELINE_REVISION}`} model={baseline} /> : null}
            {view !== 'before' ? <Summary id="sum-now" title={`Now: ${model.revision}`} model={model} /> : null}
          </div>
        </>
      ) : <Summary id="sum-now" title={`Current release · ${model.revision}`} model={model} />}

      <section className="card" aria-labelledby="change-heading">
        <h2 id="change-heading">What changed</h2>
        <div id="overview-result" tabIndex={-1}>
          {state.changes.length === 0 ? (
            <div className="stack">
              <p>Nothing has changed since the baseline. Every task is done and every required check is current for {BASELINE_REVISION}.</p>
              <p className="muted">Press the button to apply a sample migration, as if a teammate merged it after the board was finished.</p>
              <div className="btn-row">
                <button type="button" className="btn btn-accent" onClick={() => dispatch({ type: 'apply-event', event: 'migration' }, { focus: 'overview-result' })}>
                  {migration.button}
                </button>
                <button type="button" className="btn btn-quiet" onClick={() => dispatch({ type: 'apply-event', event: 'brand' }, { focus: 'overview-result' })}>
                  Change the brand assets instead
                </button>
              </div>
            </div>
          ) : (
            <div className="stack">
              <ul className="plain">
                {state.changes.map((c) => (
                  <li key={c.id}>
                    <b>{c.reverts ? 'Revert: ' : ''}{c.summary}</b> <span className="mono small faint">{c.head}</span>
                    {c.diff ? <pre className="diff" aria-label={`Change to ${c.repo ?? 'repository'}`}>{c.diff.join('\n')}</pre> : null}
                  </li>
                ))}
              </ul>
              <div className="notice" role="status">
                <b>The board still says {model.readiness.counts.boardDone} of {model.readiness.counts.boardTotal} done.</b>{' '}
                {model.analysis.outcome === 'affected' || model.analysis.outcome === 'incomplete'
                  ? `Relay says ${model.readiness.counts.gatesCurrent} of ${model.readiness.counts.gatesTotal} required checks are current for ${model.revision}, and ${model.analysis.summary}`
                  : model.analysis.summary}
              </div>
              {brandApplied && !applied ? (
                <p className="muted">This change is in a repository that is not part of the release candidate, and nothing in the mapped graph depends on it, so readiness is unchanged. That is the intended result, not a gap: if something does depend on the brand assets, add the link and Relay will include it.</p>
              ) : null}
              {reverted ? <p className="muted">Every change was reverted, yet the revision is new, so the checks still have to run again.</p> : null}
              <div className="btn-row">
                {model.analysis.outcome === 'affected' ? (
                  <button type="button" className="btn btn-primary" onClick={() => go('graph')}>Trace the impact</button>
                ) : null}
                {!applied ? (
                  <button type="button" className="btn btn-accent" onClick={() => dispatch({ type: 'apply-event', event: 'migration' }, { focus: 'overview-result' })}>{migration.button}</button>
                ) : null}
              </div>
            </div>
          )}
        </div>
      </section>

      <section className="card" aria-labelledby="timeline-heading">
        <h2 id="timeline-heading">Timeline</h2>
        <ol className="timeline">
          {model.timeline.map((t, i) => (
            <li key={`${t.at}-${i}`} data-kind={t.kind}>
              <time dateTime={t.at}>{t.at.replace('T', ' ').replace('Z', ' UTC')}</time>
              {t.text}
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}

export function ReposSection({ go }: SectionProps) {
  const rows = [
    { name: REPO, ref: REF, note: 'Release candidate source. Orders, checkout, tests and docs.' },
    { name: BRAND_REPO, ref: 'main', note: 'Brand assets. Not part of the release candidate, and nothing depends on it yet.' },
  ];
  return (
    <div className="stack">
      <h1 id="section-heading" tabIndex={-1}>Repositories</h1>
      <p className="muted">These two repositories are part of the fictional Parcelroom sample. Nothing here was read from GitHub.</p>
      <TableWrap label="Sample repositories (scrolls sideways)">
        <table>
          <caption className="sr-only">Sample repositories</caption>
          <thead><tr><th scope="col">Repository</th><th scope="col">Ref</th><th scope="col">Source state</th><th scope="col">Notes</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.name}>
                <th scope="row" className="mono" style={{ textTransform: 'none', letterSpacing: 0, fontSize: '0.9rem', background: 'transparent', color: 'var(--ink)' }}>{r.name}</th>
                <td className="mono">{r.ref}</td>
                <td><StatePill state="reviewed" label="Sample data" /></td>
                <td>{r.note}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableWrap>
      <section className="card">
        <h2>Connecting a real repository</h2>
        <p>A connected repository shows one of these states, always with the time it was last read: <b>Current</b>, <b>Syncing</b>, <b>Limited</b>, <b>Permission required</b>, <b>Unsupported</b>, <b>Disconnected</b> or <b>Stale</b>. Relay only reads. It never changes a repository.</p>
        <div className="btn-row">
          <a className="btn btn-primary" href="/connect">Connect a repository</a>
          <a className="btn btn-quiet" href="/import">Try a manifest without signing in</a>
          <button type="button" className="btn btn-quiet" onClick={() => go('overview')}>Back to the overview</button>
        </div>
      </section>
    </div>
  );
}
