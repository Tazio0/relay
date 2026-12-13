'use client';

import { GUIDE_STEPS } from '../../demo/parcelroom.ts';
import type { DemoModel } from '../../demo/model.ts';
import type { DemoState } from '../../demo/state.ts';
import type { Dispatch, Section } from './types.ts';

/** Which step of the story the visitor is on. Derived from state, so it can never drift. */
export function guideStage(state: DemoState, model: DemoModel, section: Section): number {
  const affected = model.analysis.outcome === 'affected' || model.analysis.outcome === 'incomplete';
  const plan = state.plan && state.plan.status === 'approved';
  if (model.readiness.status === 'ready' && state.appliedFix) return 6;
  if (state.appliedFix) return 5;
  if (plan) return 4;
  if (!affected) return state.changes.length === 0 || model.analysis.outcome === 'none-found' ? 0 : 1;
  if (section === 'recovery') return 3;
  if (section === 'graph' || section === 'impact') return 2;
  return 1;
}

type Step = { title: string; body: string; action?: { label: string; run: (d: Dispatch, go: (s: Section) => void) => void } };

function stepFor(stage: number, state: DemoState, model: DemoModel): Step {
  const r = model.readiness;
  switch (stage) {
    case 0:
      return {
        title: 'Before: everything is done and proven',
        body: `Parcelroom v1.0 has ${r.counts.boardTotal} finished tasks and ${r.counts.gatesCurrent} of ${r.counts.gatesTotal} required checks current for ${model.revision}. Now a teammate merges a migration.`,
        action: { label: 'Apply sample migration', run: (d) => void d({ type: 'apply-event', event: 'migration' }, { go: 'overview', focus: 'overview-result' }) },
      };
    case 1:
      return {
        title: 'Change: the board did not notice',
        body: `The board still says ${r.counts.boardDone} of ${r.counts.boardTotal} done, but ${r.counts.gatesCurrent} of ${r.counts.gatesTotal} checks are current for ${model.revision}. Relay found ${model.analysis.counts.affected} resources to review. The previous checks ran before the change. Run them again to find out what still works.`,
        action: { label: 'Trace the impact', run: (_d, go) => go('graph') },
      };
    case 2:
      return {
        title: 'Trace: follow the lines',
        body: 'Click Release v1.0 to light up its path. Click API documentation to see why its evidence is weaker. Click Brand assets to see why it is left out.',
        action: { label: 'Decide what to do', run: (_d, go) => go('recovery') },
      };
    case 3:
      return {
        title: 'Decide: three ways to recover',
        body: 'Relay recommends the cheapest option that keeps your constraints. Untick a constraint to see the recommendation change, edit an estimate, or choose differently.',
        action: { label: 'Approve the recommended plan', run: (d) => void d({ type: 'approve-plan' }, { focus: 'plan-heading' }) },
      };
    case 4:
      return {
        title: 'Act: tasks have owners',
        body: 'Try completing every task: readiness does not move, because finished work is not evidence. Then load the sample fix, which creates a new revision.',
        action: { label: 'Load sample fix', run: (d) => void d({ type: 'load-fix' }, { go: 'releases', focus: 'section-heading' }) },
      };
    case 5: {
      const g = r.gates;
      const next = g.find((x) => x.gateId === 'contract-suite')!.state !== 'current' ? 'contract-suite' : g.find((x) => x.gateId === 'checkout-smoke')!.state !== 'current' ? 'checkout-smoke' : 'lead-signoff';
      const open = state.tasks.filter((t) => t.planId === state.plan?.id && t.status !== 'cancelled' && t.status !== 'done').length;
      return {
        title: 'Prove: the old green run does not count',
        body: `Each check counts only for ${model.revision}. Record the checks, then the release lead signs off.${open ? ` ${open} recovery task${open === 1 ? '' : 's'} also still open.` : ''}`,
        action:
          next === 'lead-signoff'
            ? { label: 'Sign off as Alice', run: (d) => void d({ type: 'sign-off', decision: 'approve' }) }
            : { label: next === 'contract-suite' ? 'Record passing contract suite' : 'Record passing smoke check', run: (d) => void d({ type: 'record-run', gate: next, outcome: 'success' }) },
      };
    }
    default:
      return {
        title: 'After: ready for this revision',
        body: `Every required check is current for ${model.revision}. Copy the handoff, inspect the evidence, or reset to run it again.`,
      };
  }
}

export function Guide({ state, model, section, dispatch, go, onSkip }: { state: DemoState; model: DemoModel; section: Section; dispatch: Dispatch; go: (s: Section) => void; onSkip: () => void }) {
  const stage = guideStage(state, model, section);
  const step = stepFor(stage, state, model);
  return (
    <aside className="guide" aria-labelledby="guide-title" data-stage={stage}>
      <ol className="guide-steps" aria-label="Guided path">
        {GUIDE_STEPS.map((s, i) => (
          <li key={s} className={i < stage ? 'done' : ''} {...(i === stage ? { 'aria-current': 'step' as const } : {})}>{s}</li>
        ))}
      </ol>
      <h2 id="guide-title" style={{ fontSize: '1.05rem' }}>{step.title}</h2>
      <p style={{ marginBottom: '0.6rem' }}>{step.body}</p>
      <div className="btn-row">
        {step.action ? <button type="button" className="btn btn-accent btn-small" onClick={() => step.action!.run(dispatch, go)}>{step.action.label}</button> : null}
        <button type="button" className="btn btn-quiet btn-small" onClick={onSkip}>Skip the guide</button>
      </div>
    </aside>
  );
}
