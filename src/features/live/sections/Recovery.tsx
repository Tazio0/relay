'use client';

import { useText } from '../../preferences/Preferences.tsx';
import { useMemo, useState } from 'react';
import { buildAlternatives, effort, formatMinutes, recommend, whoCanHelp } from '../../../domain/recovery.ts';
import type { Alternative, Constraints, StrategyId } from '../../../domain/types.ts';
import { canLead, currentPlan, memberName, people, releaseModel } from '../../../live/derive.ts';
import { StatePill } from '../../ui/primitives.tsx';
import { Field, type Ctx } from '../common.tsx';

const REVERSIBILITY: Record<Alternative['reversibility'], string> = {
  reversible: 'Can be undone',
  irreversible: 'Cannot be undone once done',
  unknown: 'Whether this can be undone is not known; a person has to confirm it',
  'not-applicable': 'Nothing to undo',
};

export function RecoverySection({ c }: { c: Ctx }) {
  const tr = useText();
  const { snap, analysis, model } = c;
  const lead = canLead(snap.me.role);
  const canPropose = snap.me.role !== 'viewer';
  const releases = snap.releases;
  const [releaseId, setReleaseId] = useState<string>(releases[0]?.id ?? '');
  const [constraints, setConstraints] = useState<Constraints>({ keepMigration: false, keepContract: false, maxMinutes: null });
  const [maxText, setMaxText] = useState('');
  const [chosen, setChosen] = useState<StrategyId | null>(null);
  const [est, setEst] = useState<Record<string, number | null>>({});
  const rel = releases.find((r) => r.id === releaseId) ?? releases[0] ?? null;
  const rm = rel ? releaseModel(snap, rel.id, analysis) : null;
  const restricted = rm?.restricted === true;
  const plan = rel ? currentPlan(snap, rel.id) : null;
  const recoveryAnalysis = rm && !rm.restricted ? rm.analysis ?? analysis : analysis;
  const recoveryChanges = rm && !rm.restricted ? rm.changes : model.changes;

  const alternatives = useMemo(
    () => buildAlternatives({
      analysis: recoveryAnalysis, changes: recoveryChanges, resources: model.resources,
      gates: rm && !rm.restricted && rm.policy ? rm.policy.gates : [],
      estimateOverrides: est,
    }),
    [recoveryAnalysis, recoveryChanges, model, rm, est],
  );
  const rec = useMemo(() => recommend(alternatives, constraints), [alternatives, constraints]);
  const effective = chosen && alternatives.some((a) => a.id === chosen) ? chosen : rec.recommended;
  const selected = alternatives.find((a) => a.id === effective) ?? null;
  const proposal = snap.plans.filter(p => p.release_id === rel?.id && p.status === 'proposed' &&
    (!plan?.approved_at || Date.parse(p.created_at) >= Date.parse(plan.approved_at)))
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))[0];
  const proposedAlt = alternatives.find(a => a.id === proposal?.strategy_id);
  const approvedAlt = alternatives.find(a => a.id === plan?.strategy_id);
  const label = (id: string | null) => (id ? model.resources.find((r) => r.id === id)?.label ?? 'a resource you cannot see' : 'None');

  if (releases.length === 0) {
    return <div className="stack"><h2 id="section-heading" tabIndex={-1}>{tr("Recovery")}</h2><p className="notice" role="status">A recovery plan belongs to a release. Create a release first, on the Releases screen.</p><button type="button" className="btn" onClick={() => c.go('releases')}>{tr("Open releases")}</button></div>;
  }

  return (
    <div className="stack">
      <h2 id="section-heading" tabIndex={-1}>{tr("Recovery")}</h2>
      <div className="row">
        <label htmlFor="rec-release" className="small">{tr("Release")}</label>
        <select id="rec-release" value={rel?.id ?? ''} onChange={(e) => { setReleaseId(e.target.value); setChosen(null); }}>
          {releases.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
        </select>
      </div>

      {restricted ? (
        <p className="notice" role="status">Some inputs to this release are hidden from you, so Relay shows no plan for it. Ask a lead who can see all of it.</p>
      ) : (
        <>
          <p role="status">{recoveryAnalysis.summary}</p>
          {plan?.status === 'approved' ? (
            <section className="card stack" aria-labelledby="plan-h" data-testid="approved-plan">
              <h3 id="plan-h" style={{ margin: 0 }}>Approved plan: {approvedAlt?.title ?? plan.strategy_id}</h3>
              <p style={{ margin: 0 }}>{tr("Approved by")} {memberName(snap, plan.approved_by)}. {rm && !rm.restricted ? `${rm.tasks.filter((t) => t.status === 'done').length} of ${rm.tasks.filter((t) => t.status !== 'cancelled').length} tasks done.` : ''}</p>
              {rm && !rm.restricted && rm.planStale ? <p className="notice warn" role="status"><StatePill state="stale" /> The impact changed after approval. Approve a new plan to replace this one.</p> : null}
              <div className="btn-row"><button type="button" className="btn btn-primary" onClick={() => c.go('workboard')}>{tr("Open the workboard")}</button></div>
            </section>
          ) : null}

          {alternatives.length === 0 ? (
            <p className="notice" role="status">{analysis.outcome === 'no-changes' ? 'Nothing has changed, so there is nothing to recover.' : analysis.outcome === 'none-found' ? 'Nothing needs recovering: no changed resource has a dependent to check in the mapped graph.' : 'There is no strategy to offer for this kind of change.'}</p>
          ) : (
            <>
              <section className="card stack" aria-labelledby="cons-h">
                <h3 id="cons-h" style={{ margin: 0 }}>{tr("What must stay true")}</h3>
                <label className="check"><input type="checkbox" checked={constraints.keepMigration} onChange={(e) => setConstraints({ ...constraints, keepMigration: e.target.checked })} /> <span>{tr("Keep the migration that already ran")}</span></label>
                <label className="check"><input type="checkbox" checked={constraints.keepContract} onChange={(e) => setConstraints({ ...constraints, keepContract: e.target.checked })} /> <span>{tr("Keep the public contract unchanged")}</span></label>
                <Field label={tr("Most person-minutes I can spend")} hint={tr("(leave empty for no limit)")}>
                  <input type="number" min={0} max={100000} inputMode="numeric" value={maxText} style={{ width: '8rem' }} onChange={(e) => {
                    setMaxText(e.target.value);
                    const n = e.target.value.trim() === '' ? null : Number(e.target.value);
                    setConstraints({ ...constraints, maxMinutes: n !== null && Number.isFinite(n) && n >= 0 ? Math.floor(n) : null });
                  }} />
                </Field>
                <p className="muted" style={{ margin: 0 }} data-testid="recommendation">{rec.explanation}</p>
              </section>

              <fieldset className="stack" style={{ border: 0, padding: 0, margin: 0 }}>
                <legend className="sr-only">{tr("Recovery strategies")}</legend>
                {alternatives.map((a) => {
                  const out = rec.excluded.find((x) => x.id === a.id);
                  const e = effort(a.tasks);
                  return (
                    <label key={a.id} className="card strategy" data-selected={effective === a.id} style={{ display: 'block' }}>
                      <div className="row">
                        <input type="radio" name="strategy" checked={effective === a.id} disabled={!!out} onChange={() => setChosen(a.id)} />
                        <b>{a.title}</b>
                        {rec.recommended === a.id ? <span className="tag">{tr("Recommended")}</span> : null}
                        {out ? <span className="tag">Not allowed: {out.because}</span> : null}
                        <span className="muted small">{formatMinutes(e)}</span>
                      </div>
                      <p style={{ margin: '0.3rem 0' }}>{a.summary}</p>
                      <p className="muted small" style={{ margin: 0 }}>Trade-off: {a.tradeoff}</p>
                      <p className="muted small" style={{ margin: 0 }}>{REVERSIBILITY[a.reversibility]}.</p>
                    </label>
                  );
                })}
              </fieldset>

              {selected ? (
                <section className="card stack" aria-labelledby="sel-h">
                  <h3 id="sel-h" style={{ margin: 0 }}>{selected.title}</h3>
                  {selected.prerequisites.length ? <><b className="small">{tr("Must be true first")}</b><ul className="tight" style={{ margin: 0 }}>{selected.prerequisites.map((p) => <li key={p}>{p}</li>)}</ul></> : null}
                  {selected.assumptions.length ? <><b className="small">{tr("Assumed, not checked")}</b><ul className="tight" style={{ margin: 0 }}>{selected.assumptions.map((p) => <li key={p}>{p}</li>)}</ul></> : null}
                  <b className="small">Tasks ({selected.tasks.length})</b>
                  <ol className="tight" style={{ margin: 0 }}>
                    {selected.tasks.map((t) => {
                      const h = t.resourceId ? whoCanHelp(t.resourceId, model.resources, model.dependencies, people(snap)) : null;
                      const key = `${selected.id}:${t.key}`;
                      const id = `est-${selected.id}-${t.key}`.replace(/[^a-z0-9-]+/gi, '-');
                      return (
                        <li key={t.key}>
                          {t.title} <span className="muted small">on {label(t.resourceId)}; {t.ownerId ? `owner ${memberName(snap, t.ownerId)}` : 'no owner yet'}.</span>
                          {h && h.helpers.length ? <span className="muted small"> {tr("Could help:")} {h.helpers.slice(0, 2).map((x) => memberName(snap, x.personId)).join(', ')}.</span> : null}
                          {lead && (!plan || plan.status !== 'approved' || plan.strategy_id !== selected.id) ? (
                            <span> <label className="sr-only" htmlFor={id}>Estimate in minutes: {t.title}</label>
                              <input id={id} type="number" min={0} max={10000} step={1} inputMode="numeric" placeholder="Unknown" style={{ width: '6.5rem' }}
                                value={est[key] ?? ''} onChange={(e) => { const n = e.target.value.trim() === '' ? null : Number(e.target.value); setEst({ ...est, [key]: n !== null && Number.isFinite(n) && n >= 0 ? Math.floor(n) : null }); }} />
                            </span>
                          ) : t.minutes !== null ? <span className="muted small"> {t.minutes} min</span> : <span className="muted small"> {tr("estimate unknown")}</span>}
                        </li>
                      );
                    })}
                  </ol>
                  <p className="muted small" style={{ margin: 0 }}>Every gate still needs fresh proof on the new revision: no plan waives a check.</p>

                  <div className="btn-row">
                    {canPropose && rel ? (
                      <button type="button" className="btn btn-primary" disabled={c.busy} onClick={() => void c.act('Plan proposed. A lead can approve it.', c.api.createPlan(snap.workspace.id, rel.id, selected.id, recoveryAnalysis.key, snap.meId))}>{tr("Propose this plan")}</button>
                    ) : null}
                    {!canPropose ? <span className="muted small">{tr("Viewers can read plans but not propose them.")}</span> : null}
                  </div>
                </section>
              ) : null}
            </>
          )}

          {proposal && rel ? (
            <section className="card stack" aria-labelledby="prop-h" data-testid="proposed-plan">
              <h3 id="prop-h" style={{ margin: 0 }}>Proposed: {proposedAlt?.title ?? proposal.strategy_id}</h3>
              <p style={{ margin: 0 }}>{tr("Proposed by")} {memberName(snap, proposal.created_by)}. It becomes work only when a lead approves it.</p>
              {proposal.analysis_key !== recoveryAnalysis.key ? <p className="notice warn" role="status"><StatePill state="stale" /> The impact changed since this was proposed, so it cannot be approved as written. Propose it again.</p> : null}
              {lead && proposedAlt && proposal.analysis_key === recoveryAnalysis.key ? (
                <div className="btn-row">
                  <button type="button" className="btn btn-accent" disabled={c.busy || !recoveryAnalysis.complete || proposedAlt.tasks.length > 100} onClick={() => void c.act((n: number) => `Plan approved with ${n} tasks.`, c.api.approvePlan(proposal.id, proposal.version, recoveryAnalysis.key, proposedAlt.tasks.map((t) => ({ key: t.key, title: t.title, owner: t.ownerId, resource_id: t.resourceId, minutes: t.minutes, after: t.after }))))}>{tr("Approve this plan")}</button>
                </div>
              ) : null}
              {!lead ? <p className="muted small" style={{ margin: 0 }}>{tr("Waiting for a lead to approve.")}</p> : null}
            </section>
          ) : null}
        </>
      )}
    </div>
  );
}
