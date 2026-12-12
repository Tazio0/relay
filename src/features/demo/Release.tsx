'use client';

import { useState } from 'react';
import { nameOf } from '../../demo/model.ts';
import { BASELINE_REVISION, POLICY, RELEASE_NAME } from '../../demo/parcelroom.ts';
import { Progress, StatePill, TableWrap } from '../ui/primitives.tsx';
import type { SectionProps } from './types.ts';

const KIND_LABEL = { check: 'Automated check', recorded: 'Recorded check', manual: 'Manual sign-off' } as const;

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(ta);
      return ok;
    } catch {
      return false;
    }
  }
}

export function ReleaseSection({ state, model, baseline, dispatch }: SectionProps) {
  const [copied, setCopied] = useState<string>('');
  const r = model.readiness;
  const evidenceById = new Map(state.evidence.map((e) => [e.id, e]));
  const decisive = new Set(r.gates.map((g) => g.evidenceId).filter((x): x is string => !!x && r.gates.find((g) => g.evidenceId === x)?.state === 'current'));
  const ignoredReason = new Map(r.gates.flatMap((g) => g.ignored.map((i) => [i.evidenceId, i.detail] as const)));
  const reasonsBlocking = r.reasons.filter((x) => x.severity !== 'info');
  const reasonsInfo = r.reasons.filter((x) => x.severity === 'info');

  return (
    <div className="stack">
      <h1 id="section-heading" tabIndex={-1}>Releases</h1>

      <section className="card" aria-labelledby="readiness-heading">
        <div className="row between">
          <h2 id="readiness-heading" style={{ margin: 0 }}>{RELEASE_NAME}</h2>
          <span className="mono small">candidate {model.revision}</span>
        </div>
        <div className="row" style={{ margin: '0.6rem 0' }}>
          <span data-testid="readiness-pill"><StatePill state={r.status} /></span>
          <Progress done={r.counts.gatesCurrent} total={r.counts.gatesTotal} label="Required checks current" />
          <span className="small muted" data-testid="gate-progress">{r.counts.gatesCurrent} of {r.counts.gatesTotal} required checks current</span>
        </div>
        <p data-testid="readiness-headline"><b>{r.headline}.</b></p>
        {r.status === 'ready' ? <p className="muted">Every required check is current for this exact revision. A different revision would need its own evidence.</p> : null}
        {reasonsBlocking.length ? (
          <ul className="plain" aria-label="What is open">
            {reasonsBlocking.map((x) => <li key={x.code}><StatePill state={x.severity === 'blocker' ? 'blocked' : 'pending'} label={x.severity === 'blocker' ? 'Blocks' : 'Open'} /> {x.text}</li>)}
          </ul>
        ) : null}
        {reasonsInfo.length ? <ul className="plain small muted" style={{ marginTop: '0.5rem' }}>{reasonsInfo.map((x) => <li key={x.code}>{x.text}</li>)}</ul> : null}
      </section>

      <section aria-labelledby="gates-heading">
        <h2 id="gates-heading">Required checks</h2>
        <p className="muted">Each check counts only for the exact revision, and the latest attempt decides. A green run on an older revision does not count.</p>
        <div className="stack">
          {POLICY.gates.map((gate) => {
            const g = r.gates.find((x) => x.gateId === gate.id)!;
            const mine = state.evidence.filter((e) => e.check === gate.check && e.revision === model.revision);
            const latestFailed = g.state === 'failed';
            return (
              <article key={gate.id} className="card" data-gate={gate.id} data-state={g.state} aria-labelledby={`g-${gate.id}`}>
                <div className="row between">
                  <h3 id={`g-${gate.id}`} style={{ margin: 0 }}>{gate.name}</h3>
                  <div className="row"><span className="tag">{KIND_LABEL[gate.kind]}</span><StatePill state={g.state} /></div>
                </div>
                <p className="muted" style={{ margin: '0.3rem 0' }}>{gate.description}</p>
                <p style={{ margin: '0.3rem 0' }}>{g.reason}</p>
                {g.ignored.length ? (
                  <details>
                    <summary>Not counted ({g.ignored.length})</summary>
                    <ul className="tight">
                      {g.ignored.map((i) => {
                        const ev = evidenceById.get(i.evidenceId);
                        return <li key={i.evidenceId}>{ev ? `${ev.runId}, attempt ${ev.attempt}, ${ev.outcome === 'success' ? 'passed' : ev.outcome} on ${ev.revision}` : i.evidenceId}: {i.detail}.</li>;
                      })}
                    </ul>
                  </details>
                ) : null}
                <div className="btn-row" style={{ marginTop: '0.5rem' }}>
                  {gate.kind !== 'manual' ? (
                    <>
                      <button type="button" className="btn btn-small" aria-label={`Record passing run, ${gate.name}`} onClick={() => dispatch({ type: 'record-run', gate: gate.id as 'contract-suite' | 'checkout-smoke', outcome: 'success' })}>Record passing run</button>
                      <button type="button" className="btn btn-small btn-quiet" aria-label={`Record failing run, ${gate.name}`} onClick={() => dispatch({ type: 'record-run', gate: gate.id as 'contract-suite' | 'checkout-smoke', outcome: 'failure' })}>Record failing run</button>
                      {latestFailed && mine.length ? <button type="button" className="btn btn-small btn-primary" aria-label={`Re-run: new attempt passes, ${gate.name}`} onClick={() => dispatch({ type: 'record-run', gate: gate.id as 'contract-suite' | 'checkout-smoke', outcome: 'success', rerun: true })}>Re-run: new attempt passes</button> : null}
                    </>
                  ) : (
                    <>
                      <button type="button" className="btn btn-small btn-primary" disabled={g.state === 'waiting'} aria-describedby={g.state === 'waiting' ? `g-${gate.id}-why` : undefined} onClick={() => dispatch({ type: 'sign-off', decision: 'approve' })}>Sign off as Alice</button>
                      <button type="button" className="btn btn-small btn-quiet" disabled={g.state === 'waiting'} onClick={() => dispatch({ type: 'sign-off', decision: 'decline' })}>Decline</button>
                      {g.state === 'waiting' ? <span id={`g-${gate.id}-why`} className="small muted">Available once the two checks above pass on this revision.</span> : null}
                    </>
                  )}
                </div>
                <p className="small faint" style={{ margin: '0.4rem 0 0' }}>Recorded here as a sample. In a connected workspace Relay reads these from your CI and your team, and nothing can be marked green by hand.</p>
              </article>
            );
          })}
        </div>
      </section>

      {model.findings.length ? (
        <section aria-labelledby="adv-heading">
          <h2 id="adv-heading">Advisory items</h2>
          {model.findings.map((f) => (
            <article key={f.id} className="card" data-finding={f.id}>
              <div className="row between">
                <h3 style={{ margin: 0 }}>{f.title}</h3>
                <StatePill state={f.status === 'open' ? 'open' : 'reviewed'} />
              </div>
              <p>{f.detail}</p>
              <p className="muted">{f.gating}</p>
              {f.status === 'open' ? (
                <button type="button" className="btn btn-small" aria-label={`Mark reviewed: ${f.title}`} onClick={() => dispatch({ type: 'review-finding', findingId: f.id })}>Mark reviewed</button>
              ) : (
                <p className="small">Reviewed by {nameOf(f.reviewedBy ?? null)}.</p>
              )}
            </article>
          ))}
        </section>
      ) : null}

      <section className="card" aria-labelledby="before-after">
        <h2 id="before-after">Before and after</h2>
        <TableWrap label="Baseline compared with now (scrolls sideways)">
          <table>
            <caption className="sr-only">Baseline compared with now</caption>
            <thead><tr><th scope="col" /><th scope="col">Before ({BASELINE_REVISION})</th><th scope="col">Now ({model.revision})</th></tr></thead>
            <tbody>
              <tr><th scope="row">Status</th><td><StatePill state={baseline.readiness.status} /></td><td><StatePill state={r.status} /></td></tr>
              <tr><th scope="row">Board</th><td>{baseline.readiness.counts.boardDone} of {baseline.readiness.counts.boardTotal} done</td><td>{r.counts.boardDone} of {r.counts.boardTotal} done</td></tr>
              <tr><th scope="row">Required checks</th><td>{baseline.readiness.counts.gatesCurrent} of {baseline.readiness.counts.gatesTotal} current</td><td>{r.counts.gatesCurrent} of {r.counts.gatesTotal} current</td></tr>
              <tr><th scope="row">Needs review</th><td>{baseline.analysis.counts.affected}</td><td>{model.analysis.outcome === 'incomplete' ? 'Unknown' : model.analysis.counts.affected}</td></tr>
            </tbody>
          </table>
        </TableWrap>
      </section>

      <section className="card" aria-labelledby="handoff-heading">
        <h2 id="handoff-heading">Release handoff</h2>
        <p className="muted">Plain text you can paste into a ticket or a message. It names the exact revision and says what is not proven.</p>
        {/* The text scrolls, so keyboard users need to be able to focus it. */}
        {/* eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex */}
        <pre className="handoff" data-testid="handoff" tabIndex={0} aria-label="Release handoff text">{model.handoff}</pre>
        <div className="btn-row" style={{ marginTop: '0.5rem' }}>
          <button
            type="button"
            className="btn btn-primary"
            onClick={async () => {
              const ok = await copyText(model.handoff);
              setCopied(ok ? 'Copied the release handoff.' : 'Copying was blocked by the browser. Select the text above and copy it yourself.');
            }}
          >
            Copy release handoff
          </button>
          <span role="status" className="small">{copied}</span>
        </div>
      </section>

      <details className="card">
        <summary>Inspect the evidence ({state.evidence.length} records)</summary>
        <TableWrap label="All recorded evidence (scrolls sideways)" style={{ marginTop: '0.5rem' }}>
          <table>
            <caption className="sr-only">All recorded evidence</caption>
            <thead><tr><th scope="col">Check</th><th scope="col">Run</th><th scope="col">Revision</th><th scope="col">Result</th><th scope="col">Counts here?</th></tr></thead>
            <tbody>
              {[...state.evidence].reverse().map((e) => (
                <tr key={e.id}>
                  <td>{e.check}</td>
                  <td className="mono small">{e.runId} #{e.attempt}<div className="faint">{e.startedAt.replace('T', ' ').replace('Z', ' UTC')}</div></td>
                  <td className="mono">{e.revision}</td>
                  <td>{e.outcome}{e.reviewer ? ` (${nameOf(e.reviewer)})` : ''}</td>
                  <td>{decisive.has(e.id) ? 'Yes: it decides the gate' : `No: ${ignoredReason.get(e.id) ?? 'a later attempt or another gate decides'}`}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableWrap>
      </details>

      <div className="btn-row">
        <button type="button" className="btn btn-quiet" onClick={() => dispatch({ type: 'reset' }, { go: 'overview', focus: 'section-heading' })}>Reset the sample</button>
      </div>
    </div>
  );
}
