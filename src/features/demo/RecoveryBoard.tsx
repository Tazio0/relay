'use client';

import { useState } from 'react';
import { effort, formatMinutes, whoCanHelp } from '../../domain/recovery.ts';
import { nameOf } from '../../demo/model.ts';
import { BOARD, DEPENDENCIES, GUIDE_STEPS, PEOPLE, POLICY, RESOURCES, SAMPLE_EVENTS, FIX_FOR_STRATEGY } from '../../demo/parcelroom.ts';
import { StatePill, TableWrap } from '../ui/primitives.tsx';
import type { SectionProps } from './types.ts';

const resourceLabel = (id: string | null) => RESOURCES.find((r) => r.id === id)?.label ?? 'None';

function EstimateInput({ value, label, onCommit }: { value: number | null; label: string; onCommit: (v: number | null) => string | null }) {
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const shown = draft ?? (value === null ? '' : String(value));
  const id = `est-${label.replace(/[^a-z0-9]+/gi, '-')}`;
  return (
    <span>
      <label className="sr-only" htmlFor={id}>{`Estimate in minutes: ${label}`}</label>
      <input
        id={id}
        type="number"
        inputMode="numeric"
        min={0}
        max={10000}
        step={1}
        placeholder="Unknown"
        value={shown}
        style={{ width: '6.5rem' }}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-err` : undefined}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => {
          if (draft === null) return;
          const text = draft.trim();
          const next = text === '' ? null : Number(text);
          const msg = onCommit(next !== null && !Number.isFinite(next) ? Number.NaN : next);
          setError(msg);
          if (!msg) setDraft(null);
        }}
      />
      {error ? <span id={`${id}-err`} className="small" role="alert" style={{ color: 'var(--red)', display: 'block' }}>{error}</span> : null}
    </span>
  );
}

export function RecoverySection({ state, model, dispatch, go }: SectionProps) {
  const alts = model.alternatives;
  const rec = model.recommendation;
  const effective = state.chosenStrategy ?? rec.recommended;
  const plan = state.plan && state.plan.status === 'approved' ? state.plan : null;
  const planTasks = plan ? state.tasks.filter((t) => t.planId === plan.id) : [];
  const fixId = plan ? FIX_FOR_STRATEGY[plan.strategyId] : undefined;
  const fixLoaded = !!state.appliedFix;
  const [commentFor, setCommentFor] = useState<string | null>(null);
  const [commentText, setCommentText] = useState('');
  const nothing = alts.length === 0 && !plan;

  return (
    <div className="stack">
      <h1 id="section-heading" tabIndex={-1}>Recovery</h1>
      {nothing ? (
        <div className="notice" role="status">
          {model.analysis.outcome === 'none-found' || model.analysis.outcome === 'no-changes'
            ? `${model.analysis.summary} There is nothing to recover. `
            : 'No change has been applied yet. '}
          Apply the sample migration on the overview to see recovery options.
          <div className="btn-row" style={{ marginTop: '0.5rem' }}><button type="button" className="btn btn-primary btn-small" onClick={() => go('overview')}>Go to the overview</button></div>
        </div>
      ) : null}

      {alts.length > 0 ? (
        <>
          <p className="muted">Pick the constraints that apply. Relay recommends the cheapest option that satisfies them, and you can still choose another one.</p>
          <fieldset className="card card-tight" style={{ border: '1px solid var(--line)' }}>
            <legend className="small muted" style={{ padding: '0 0.4rem' }}>What must stay true</legend>
            <label className="check"><input type="checkbox" checked={state.constraints.keepMigration} onChange={(e) => dispatch({ type: 'set-constraints', patch: { keepMigration: e.target.checked } })} /> Keep the migration</label>
            <label className="check"><input type="checkbox" checked={state.constraints.keepContract} onChange={(e) => dispatch({ type: 'set-constraints', patch: { keepContract: e.target.checked } })} /> Keep the public contract</label>
          </fieldset>
          <div className="notice" role="status">
            <b>{rec.recommended ? `Recommended: ${alts.find((a) => a.id === rec.recommended)?.title}.` : 'No single recommendation.'}</b> {rec.explanation}
            {rec.excluded.length ? <ul className="tight small">{rec.excluded.map((x) => <li key={x.id}>Not eligible with these constraints: {alts.find((a) => a.id === x.id)?.title} ({x.because}).</li>)}</ul> : null}
          </div>

          <div className="stack">
            {alts.map((a) => {
              const e = effort(a.tasks);
              const isRec = rec.recommended === a.id;
              const isChosen = effective === a.id;
              const excluded = rec.excluded.some((x) => x.id === a.id);
              return (
                <section key={a.id} className={`strategy ${isRec ? 'recommended' : ''} ${isChosen ? 'chosen' : ''}`} aria-labelledby={`s-${a.id}`} data-strategy={a.id}>
                  <div className="row between">
                    <h2 id={`s-${a.id}`} style={{ margin: 0 }}>{a.title}</h2>
                    <div className="row">
                      {isRec ? <span className="tag">Recommended</span> : null}
                      {isChosen ? <span className="tag">Your choice</span> : null}
                      {excluded ? <span className="tag">Not eligible with your constraints</span> : null}
                    </div>
                  </div>
                  <p>{a.summary}</p>
                  <p className="muted">{a.tradeoff}</p>
                  <p><b>Effort:</b> {formatMinutes(e)}</p>
                  <TableWrap label="Strategy tasks (scrolls sideways)">
                    <table>
                      <caption className="sr-only">{`Tasks for ${a.title}`}</caption>
                      <thead><tr><th scope="col">Task</th><th scope="col">Owner</th><th scope="col">Minutes</th></tr></thead>
                      <tbody>
                        {a.tasks.map((t) => (
                          <tr key={t.key}>
                            <td>{t.title}<span className="faint small"> · {resourceLabel(t.resourceId)}</span></td>
                            <td>{nameOf(t.ownerId)}</td>
                            <td>
                              <EstimateInput
                                value={t.minutes}
                                label={`${a.title} ${t.title}`}
                                onCommit={(v) => {
                                  if (v !== null && Number.isNaN(v)) return 'Enter whole minutes.';
                                  const r = dispatch({ type: 'set-estimate', strategy: a.id, taskKey: t.key, minutes: v });
                                  return r.ok ? null : r.message;
                                }}
                              />
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </TableWrap>
                  <details>
                    <summary>Assumptions, safety and what still needs proof</summary>
                    <div className="stack">
                      {a.assumptions.length ? <div><b>Assumptions (not verified)</b><ul className="tight">{a.assumptions.map((x) => <li key={x}>{x}</li>)}</ul></div> : null}
                      {a.prerequisites.length ? <div><b>Before you start</b><ul className="tight">{a.prerequisites.map((x) => <li key={x}>{x}</li>)}</ul></div> : null}
                      <p><b>Rollback:</b> {a.reversibility === 'unknown' ? 'Reversibility is unknown. Relay does not assume a rollback is safe; someone must confirm it.' : a.reversibility === 'irreversible' ? 'Not reversible.' : a.reversibility === 'reversible' ? 'Reversible.' : 'Nothing is rolled back.'}</p>
                      <p><b>Still needs fresh proof afterwards:</b> {a.gatesNeedingProof.map((g) => POLICY.gates.find((x) => x.id === g)?.name ?? g).join(', ')}. No plan waives a check.</p>
                    </div>
                  </details>
                  <div className="btn-row" style={{ marginTop: '0.5rem' }}>
                    <button type="button" className={`btn btn-small ${isChosen ? 'btn-primary' : ''}`} aria-pressed={isChosen} onClick={() => dispatch({ type: 'choose-strategy', strategy: a.id })}>
                      {isChosen ? 'Chosen' : 'Choose this strategy'}
                    </button>
                  </div>
                </section>
              );
            })}
          </div>
          <div className="btn-row">
            <button type="button" className="btn btn-accent" disabled={!effective || (!!plan && plan.strategyId === effective && !model.planStale)} onClick={() => dispatch({ type: 'approve-plan' }, { focus: 'plan-heading' })}>
              {plan && plan.strategyId === effective && !model.planStale ? 'Plan approved' : `Approve plan${effective ? `: ${alts.find((a) => a.id === effective)?.title}` : ''}`}
            </button>
          </div>
        </>
      ) : null}

      {plan ? (
        <section className="card" aria-labelledby="plan-heading">
          <h2 id="plan-heading" tabIndex={-1}>Approved plan v{plan.version}: {plan.title}</h2>
          {model.planStale ? (
            <div className="notice warn" role="alert">
              A newer change arrived after this plan was approved, so it may no longer fit. Review the options above, then approve again. The old plan stays in the history.
            </div>
          ) : null}
          <p className="muted small">Approved by {nameOf(plan.approvedBy)} at {plan.approvedAt.replace('T', ' ').replace('Z', ' UTC')}. Finishing the tasks does not make the release ready: only fresh evidence does.</p>
          <TableWrap label="Plan tasks (scrolls sideways)">
            <table>
              <caption className="sr-only">Plan tasks</caption>
              <thead><tr><th scope="col">Task</th><th scope="col">Owner</th><th scope="col">Minutes</th><th scope="col">Status</th><th scope="col">Actions</th></tr></thead>
              <tbody>
                {planTasks.map((t) => {
                  const helpers = t.resourceId ? whoCanHelp(t.resourceId, RESOURCES, DEPENDENCIES, PEOPLE) : null;
                  const waiting = t.after.filter((k) => planTasks.find((x) => x.key === k)?.status !== 'done');
                  return (
                    <tr key={t.id} data-task={t.key}>
                      <td>
                        {t.title}
                        {waiting.length && t.status !== 'done' && t.status !== 'cancelled' ? <div className="small faint">Waiting for: {waiting.join(', ')}</div> : null}
                        {helpers && helpers.helpers.length && t.status !== 'done' ? <div className="small faint">Could help: {helpers.helpers.slice(0, 2).map((h) => `${nameOf(h.personId)} (${h.reason.toLowerCase()})`).join('; ')}</div> : null}
                        {t.comments.map((c) => <div key={c.id} className="small"><b>{nameOf(c.by)}:</b> {c.text}</div>)}
                        {t.helpRequested ? <div className="small"><StatePill state="open" label="Help requested" /></div> : null}
                      </td>
                      <td>{nameOf(t.ownerId)}</td>
                      <td>{t.minutes === null ? 'Unknown' : t.minutes}</td>
                      <td><StatePill state={t.status} /></td>
                      <td>
                        <div className="btn-row">
                          {t.status === 'todo' ? <button type="button" className="btn btn-small btn-quiet" aria-label={`Start: ${t.title}`} onClick={() => dispatch({ type: 'task', taskId: t.id, op: 'start', expectedVersion: t.version })}>Start</button> : null}
                          {t.status === 'todo' || t.status === 'doing' ? <button type="button" className="btn btn-small" aria-label={`Mark done: ${t.title}`} onClick={() => dispatch({ type: 'task', taskId: t.id, op: 'complete', expectedVersion: t.version })}>Mark done</button> : null}
                          {t.status === 'done' ? <button type="button" className="btn btn-small btn-quiet" aria-label={`Reopen: ${t.title}`} onClick={() => dispatch({ type: 'task', taskId: t.id, op: 'reopen', expectedVersion: t.version })}>Reopen</button> : null}
                          {t.status !== 'cancelled' && t.status !== 'done' ? <button type="button" className="btn btn-small btn-quiet" aria-pressed={!!t.helpRequested} aria-label={`Ask for help: ${t.title}`} onClick={() => dispatch({ type: 'task', taskId: t.id, op: 'help' })}>{t.helpRequested ? 'Help asked' : 'Ask for help'}</button> : null}
                          {t.status !== 'cancelled' ? <button type="button" className="btn btn-small btn-quiet" aria-expanded={commentFor === t.id} aria-label={`Comment on: ${t.title}`} onClick={() => { setCommentFor(commentFor === t.id ? null : t.id); setCommentText(''); }}>Comment</button> : null}
                        </div>
                        {commentFor === t.id ? (
                          <form
                            style={{ marginTop: '0.4rem' }}
                            onSubmit={(e) => {
                              e.preventDefault();
                              const r = dispatch({ type: 'task', taskId: t.id, op: 'comment', text: commentText });
                              if (r.ok) { setCommentFor(null); setCommentText(''); }
                            }}
                          >
                            <label className="small" htmlFor={`c-${t.key}`}>Comment</label>
                            <input id={`c-${t.key}`} type="text" value={commentText} maxLength={1000} onChange={(e) => setCommentText(e.target.value)} style={{ width: '100%' }} />
                            <button type="submit" className="btn btn-small" style={{ marginTop: '0.3rem' }}>Add comment</button>
                          </form>
                        ) : null}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </TableWrap>
          <div className="stack" style={{ marginTop: '1rem' }}>
            <h3>Fix</h3>
            {!fixLoaded ? (
              <>
                <p className="muted">In a connected workspace Relay only observes fixes made in your repository; it never changes it. In this sample you load a made-up fix yourself, which creates a new revision.</p>
                <div className="btn-row">
                  <button type="button" className="btn btn-primary" disabled={!fixId} onClick={() => dispatch({ type: 'load-fix' }, { go: 'releases', focus: 'section-heading' })}>
                    Load sample fix
                  </button>
                  <button type="button" className="btn btn-quiet" onClick={() => dispatch({ type: 'undo-plan' })}>Undo plan</button>
                </div>
                {fixId ? <p className="small faint">{SAMPLE_EVENTS[fixId].description}</p> : null}
              </>
            ) : (
              <>
                <p><b>Sample fix loaded.</b> {SAMPLE_EVENTS[state.appliedFix!].fixSummary}</p>
                {state.followUp.length ? <div><b>Follow-up work</b> (does not gate the release):<ul className="tight">{state.followUp.map((f) => <li key={f}>{f}</li>)}</ul></div> : null}
                <div className="btn-row">
                  <button type="button" className="btn btn-primary" onClick={() => go('releases')}>Prove it on the release</button>
                  <button type="button" className="btn btn-quiet" onClick={() => dispatch({ type: 'undo-plan' })}>Undo plan</button>
                </div>
              </>
            )}
          </div>
          <details style={{ marginTop: '0.75rem' }}>
            <summary>Plan history ({plan.history.length})</summary>
            <ul className="tight">{plan.history.map((h, i) => <li key={i}>{h.at.replace('T', ' ').replace('Z', ' UTC')}: {h.event} ({nameOf(h.by)})</li>)}</ul>
            {state.planHistory.length ? <p className="small muted">{state.planHistory.length} earlier plan{state.planHistory.length === 1 ? '' : 's'} kept: {state.planHistory.map((p) => `v${p.version} ${p.title} (${p.status})`).join('; ')}.</p> : null}
          </details>
        </section>
      ) : state.plan && state.plan.status === 'undone' ? (
        <div className="notice" role="status">The plan was undone. Its history is kept: {state.plan.history.map((h) => h.event).join(' → ')}.</div>
      ) : null}
    </div>
  );
}

export function WorkboardSection({ state, model, go }: SectionProps) {
  const a = model.analysis;
  const plan = state.plan && state.plan.status === 'approved' ? state.plan : null;
  const tasks = plan ? state.tasks.filter((t) => t.planId === plan.id && t.status !== 'cancelled') : [];
  const relay = (resourceId: string): { state: string; label: string } => {
    if (a.roots.includes(resourceId)) return { state: 'changed', label: 'Changed' };
    const hit = a.affected.find((x) => x.id === resourceId);
    if (hit) return { state: hit.confidence === 'confirmed' ? 'open' : 'inferred', label: hit.confidence === 'confirmed' ? 'Needs review' : 'Needs review (inferred)' };
    return { state: 'current', label: 'No change upstream' };
  };
  return (
    <div className="stack">
      <h1 id="section-heading" tabIndex={-1}>Workboard</h1>
      <p role="status"><b>The board says {model.readiness.counts.boardDone} of {model.readiness.counts.boardTotal} done.</b> Relay says {model.readiness.counts.gatesCurrent} of {model.readiness.counts.gatesTotal} required checks are current for {model.revision}. Completion doesn&apos;t mean consistency.</p>
      <TableWrap label="Release board (scrolls sideways)">
        <table>
          <caption className="sr-only">Release board</caption>
          <thead><tr><th scope="col">Task</th><th scope="col">Linked resource</th><th scope="col">Owner</th><th scope="col">Board</th><th scope="col">Relay</th></tr></thead>
          <tbody>
            {BOARD.map((b) => {
              const r = relay(b.resourceId);
              return (
                <tr key={b.id}>
                  <th scope="row" style={{ textTransform: 'none', letterSpacing: 0, fontSize: '0.95rem', background: 'transparent', color: 'var(--ink)' }}>{b.title}</th>
                  <td>{resourceLabel(b.resourceId)}</td>
                  <td>{nameOf(b.ownerId)}</td>
                  <td><StatePill state={b.done ? 'done' : 'todo'} /></td>
                  <td><StatePill state={r.state} label={r.label} /></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </TableWrap>
      <section className="card" aria-labelledby="recovery-tasks">
        <h2 id="recovery-tasks">Recovery tasks</h2>
        {tasks.length === 0 ? <p className="muted">No approved plan yet. <button type="button" className="rowbtn" onClick={() => go('recovery')}>Open recovery</button></p> : (
          <>
            <p className="muted small">{model.planProgress ? `${model.planProgress.done} of ${model.planProgress.total} done.` : ''} Manage them in <button type="button" className="rowbtn" onClick={() => go('recovery')}>Recovery</button>.</p>
            <ul className="plain">{tasks.map((t) => <li key={t.id}><StatePill state={t.status} /> {t.title} <span className="faint small">({nameOf(t.ownerId)})</span></li>)}</ul>
          </>
        )}
      </section>
      <p className="faint small">Guide steps: {GUIDE_STEPS.join(' → ')}.</p>
    </div>
  );
}
