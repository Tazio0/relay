// Everything the demo screens show is derived here from DemoState. The UI never recomputes
// readiness, impact or recommendations itself.

import { analyze, netRoots } from '../../../src/domain/analysis.ts';
import type { Analysis } from '../../../src/domain/analysis.ts';
import { deriveFindings } from '../../../src/domain/findings.ts';
import { foldDecisions } from '../../../src/domain/graph.ts';
import { releaseHandoff } from '../../../src/domain/handoff.ts';
import { evaluateReadiness } from '../../../src/domain/readiness.ts';
import { buildAlternatives, effort, recommend } from '../../../src/domain/recovery.ts';
import type { Recommendation } from '../../../src/domain/recovery.ts';
import type { Alternative, Candidate, DomainDependency, Finding, Readiness } from '../../../src/domain/types.ts';
import { BASELINE_REVISION, BOARD, DEPENDENCIES, ESTIMATES, FACTS, PEOPLE, POLICY, PROJECT_NAME, RELEASE_NAME, RESOURCES, SAMPLE_LABEL } from './parcelroom.ts';
import { candidateFor, initialState } from './state.ts';
import type { DemoState } from './state.ts';

export type TimelineEntry = { at: string; kind: 'baseline' | 'change' | 'decision' | 'plan' | 'task' | 'evidence' | 'review'; text: string };

export type DemoModel = {
  candidate: Candidate;
  revision: string;
  dependencies: DomainDependency[];
  analysis: Analysis;
  readiness: Readiness;
  findings: Finding[];
  alternatives: Alternative[];
  recommendation: Recommendation;
  openPlanTasks: number;
  planStale: boolean;
  planProgress: { done: number; total: number } | null;
  timeline: TimelineEntry[];
  handoff: string;
};

export const nameOf = (id: string | null): string => (id ? (PEOPLE.find((p) => p.id === id)?.name ?? id) : 'Unassigned');
export const labelOf = (id: string): string => RESOURCES.find((r) => r.id === id)?.label ?? id;

export function deriveModel(state: DemoState, opts: { clock?: () => number } = {}): DemoModel {
  const { dependencies } = foldDecisions(DEPENDENCIES, state.decisions);
  const analysis = analyze({ resources: RESOURCES, dependencies, changes: state.changes, ...(opts.clock ? { clock: opts.clock } : {}) });
  const candidate = candidateFor(state.changes);
  const revision = candidate.revisions[0]!.revision;
  const findings = deriveFindings(analysis, RESOURCES, POLICY, state.findingReviews);
  const activePlan = state.plan && state.plan.status === 'approved' ? state.plan : null;
  const planTasks = activePlan ? state.tasks.filter((t) => t.planId === activePlan.id && t.status !== 'cancelled') : [];
  const openPlanTasks = planTasks.filter((t) => t.status !== 'done').length;
  const planStale = !!activePlan && activePlan.analysisKey !== analysis.key;
  const readiness = evaluateReadiness({
    policy: POLICY,
    candidate,
    evidence: state.evidence,
    work: BOARD.map((b) => ({ id: b.id, title: b.title, done: b.done })),
    openPlanTasks,
    analysis,
    findings,
    planStale,
    nameOf,
  });
  const alternatives = buildAlternatives({
    analysis,
    changes: netRoots(state.changes).active,
    resources: RESOURCES,
    gates: POLICY.gates,
    facts: FACTS,
    estimateOverrides: { ...ESTIMATES, ...state.estimates },
  });
  const recommendation = recommend(alternatives, state.constraints);

  const timeline: TimelineEntry[] = [{ at: '2026-12-09T10:05:00Z', kind: 'baseline', text: `Baseline: ${RELEASE_NAME} signed off on ${BASELINE_REVISION} (sample)` }];
  for (const c of state.changes) timeline.push({ at: c.observedAt, kind: 'change', text: `${c.reverts ? 'Revert' : 'Change'}: ${c.summary} (${c.head})` });
  for (const d of state.decisions) timeline.push({ at: d.at, kind: 'decision', text: `${nameOf(d.by)} ${d.action === 'restore' ? 'undid the decision on' : `${d.action}ed`} the link ${d.edgeId.split(':')[0]!.replaceAll('>', ' → ')}` });
  for (const p of [...state.planHistory, ...(state.plan ? [state.plan] : [])]) {
    for (const h of p.history) timeline.push({ at: h.at, kind: 'plan', text: h.event });
  }
  for (const t of state.tasks) {
    if (t.doneAt) timeline.push({ at: t.doneAt, kind: 'task', text: `Task done: ${t.title}` });
  }
  for (const e of state.evidence) {
    if (e.id.endsWith('-baseline')) continue;
    const who = e.reviewer ? ` by ${nameOf(e.reviewer)}` : '';
    timeline.push({ at: e.startedAt, kind: 'evidence', text: `${e.check} ${e.outcome === 'success' ? 'passed' : e.outcome === 'failure' ? 'failed' : e.outcome} on ${e.revision}${who} (attempt ${e.attempt})` });
  }
  for (const r of state.findingReviews) timeline.push({ at: r.at, kind: 'review', text: `${nameOf(r.by)} reviewed ${r.findingId.replace('advisory:', '')}` });
  timeline.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));

  const handoff = releaseHandoff({
    projectLabel: `${PROJECT_NAME} ${RELEASE_NAME.replace(`${PROJECT_NAME} `, '')}`,
    workspaceLabel: SAMPLE_LABEL,
    candidate,
    baselineRevision: BASELINE_REVISION,
    changes: netRoots(state.changes).active.length || state.changes.length ? state.changes : [],
    analysis,
    readiness,
    findings,
    plan: state.plan,
    tasks: state.tasks,
    followUp: state.followUp,
    nameOf,
    note: 'Generated by Relay from the sample workspace. All names, revisions and runs are fictional; nothing external was read.',
  });

  return {
    candidate,
    revision,
    dependencies,
    analysis,
    readiness,
    findings,
    alternatives,
    recommendation,
    openPlanTasks,
    planStale,
    planProgress: activePlan ? { done: planTasks.length - openPlanTasks, total: planTasks.length } : null,
    timeline,
    handoff,
  };
}

/** The same model for the untouched baseline: the "before" side of the before/after control. */
export function baselineModel(): DemoModel {
  return deriveModel(initialState());
}

/**
 * A hypothetical: "if this resource changed, what would need checking?" It reads the same graph
 * but returns only an analysis. It cannot create evidence, change readiness or alter state.
 */
export function simulate(state: DemoState, rootId: string): Analysis & { hypothetical: true } {
  const { dependencies } = foldDecisions(DEPENDENCIES, state.decisions);
  const a = analyze({
    resources: RESOURCES,
    dependencies,
    changes: [
      { id: 'hypothetical', origin: 'simulation', summary: `If ${labelOf(rootId)} changed`, type: 'unknown', resources: [rootId], head: 'hypothetical', observedAt: '1970-01-01T00:00:00Z', coverage: 'complete' },
    ],
  });
  return { ...a, hypothetical: true };
}

export function planEffort(model: DemoModel, state: DemoState) {
  const tasks = state.plan && state.plan.status === 'approved' ? state.tasks.filter((t) => t.planId === state.plan!.id && t.status !== 'cancelled') : [];
  return effort(tasks);
}
