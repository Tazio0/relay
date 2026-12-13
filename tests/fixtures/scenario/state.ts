// The demo is a pure state machine: applyAction(state, action, ctx) -> { state, result }.
// Time comes from ctx.now(); ids come from state.seq. Nothing here touches the DOM, a
// network or storage, so every rule is testable and a reset is just initialState().

import { analyze, netRoots } from '../../../src/domain/analysis.ts';
import type { FindingReview } from '../../../src/domain/findings.ts';
import { deriveFindings } from '../../../src/domain/findings.ts';
import { foldDecisions } from '../../../src/domain/graph.ts';
import { compareAttempts, evaluateGates } from '../../../src/domain/readiness.ts';
import { buildAlternatives, findTaskCycle, recommend } from '../../../src/domain/recovery.ts';
import type {
  Alternative,
  Candidate,
  Change,
  Constraints,
  EdgeDecision,
  Evidence,
  Outcome,
  Plan,
  StrategyId,
  Task,
} from '../../../src/domain/types.ts';
import { compareText, epoch, fingerprint } from '../../../src/domain/util.ts';
import {
  ACTING_PERSON,
  BASELINE_CANDIDATE,
  BASELINE_EVIDENCE,
  BOARD,
  DEPENDENCIES,
  ESTIMATES,
  FACTS,
  FIX_FOR_STRATEGY,
  PEOPLE,
  POLICY,
  REPO,
  REF,
  RESOURCES,
  SAMPLE_EVENTS,
} from './parcelroom.ts';
import type { SampleEventId } from './parcelroom.ts';

export const STATE_VERSION = 1;

export type DemoState = {
  v: typeof STATE_VERSION;
  seq: number;
  changes: Change[];
  decisions: EdgeDecision[];
  evidence: Evidence[];
  findingReviews: FindingReview[];
  constraints: Constraints;
  chosenStrategy: StrategyId | null;
  estimates: Record<string, number | null>;
  plan: Plan | null;
  planHistory: Plan[];
  tasks: Task[];
  appliedFix: SampleEventId | null;
  followUp: string[];
};

export type Action =
  | { type: 'apply-event'; event: 'migration' | 'brand' }
  | { type: 'decide-edge'; edgeId: string; action: 'confirm' | 'reject' | 'retire' | 'restore'; by?: string; reason?: string }
  | { type: 'set-constraints'; patch: Partial<Constraints> }
  | { type: 'choose-strategy'; strategy: StrategyId }
  | { type: 'set-estimate'; strategy: StrategyId; taskKey: string; minutes: number | null }
  | { type: 'approve-plan'; by?: string }
  | { type: 'undo-plan'; by?: string }
  | { type: 'task'; taskId: string; op: 'claim' | 'start' | 'complete' | 'reopen' | 'comment' | 'help'; by?: string; text?: string; expectedVersion?: number }
  | { type: 'load-fix' }
  | { type: 'record-run'; gate: 'contract-suite' | 'checkout-smoke'; outcome: 'success' | 'failure'; rerun?: boolean }
  | { type: 'sign-off'; decision: 'approve' | 'decline'; by?: string }
  | { type: 'review-finding'; findingId: string; by?: string; note?: string }
  | { type: 'reset' };

export type Ctx = { now: () => string };

export type ActionResult = { ok: true; note?: string; idempotent?: boolean } | { ok: false; code: string; message: string };

export function initialState(): DemoState {
  return {
    v: STATE_VERSION,
    seq: 0,
    changes: [],
    decisions: [],
    evidence: BASELINE_EVIDENCE.map((e) => ({ ...e })),
    findingReviews: [],
    constraints: { keepMigration: true, keepContract: true, maxMinutes: null },
    chosenStrategy: null,
    estimates: {},
    plan: null,
    planHistory: [],
    tasks: [],
    appliedFix: null,
    followUp: [],
  };
}

const fail = (code: string, message: string): ActionResult => ({ ok: false, code, message });
const same = (state: DemoState, note?: string): { state: DemoState; result: ActionResult } => ({ state, result: { ok: true, idempotent: true, ...(note ? { note } : {}) } });

/** The candidate is the baseline with each repo/ref moved to the head of its latest change. */
export function candidateFor(changes: readonly Change[]): Candidate {
  const ordered = [...changes].sort((a, b) => epoch(a.observedAt) - epoch(b.observedAt) || compareText(a.id, b.id));
  return {
    release: BASELINE_CANDIDATE.release,
    revisions: BASELINE_CANDIDATE.revisions.map((tuple) => {
      let revision = tuple.revision;
      for (const c of ordered) if (c.repo === tuple.repo && c.ref === tuple.ref) revision = c.head;
      return { ...tuple, revision };
    }),
  };
}

export function currentAnalysis(state: DemoState) {
  const { dependencies } = foldDecisions(DEPENDENCIES, state.decisions);
  return analyze({ resources: RESOURCES, dependencies, changes: state.changes });
}

export function currentAlternatives(state: DemoState): Alternative[] {
  const analysis = currentAnalysis(state);
  return buildAlternatives({
    analysis,
    changes: netRoots(state.changes).active,
    resources: RESOURCES,
    gates: POLICY.gates,
    facts: FACTS,
    estimateOverrides: { ...ESTIMATES, ...state.estimates },
  });
}

export function currentRecommendation(state: DemoState) {
  return recommend(currentAlternatives(state), state.constraints);
}

function planIdentity(analysisKey: string, alt: Alternative): string {
  return fingerprint({
    analysisKey,
    id: alt.id,
    tasks: alt.tasks.map((t) => [t.key, t.resourceId, t.ownerId, t.minutes, [...t.after].sort()]),
  });
}

function isPerson(id: string): boolean {
  return PEOPLE.some((p) => p.id === id);
}

export function applyAction(state: DemoState, action: Action, ctx: Ctx): { state: DemoState; result: ActionResult } {
  if (action.type === 'reset') return { state: initialState(), result: { ok: true } };
  const now = ctx.now();
  const next: DemoState = structuredClone(state);
  next.seq = state.seq + 1;
  const reject = (code: string, message: string) => ({ state, result: fail(code, message) });

  switch (action.type) {
    case 'apply-event': {
      const event = SAMPLE_EVENTS[action.event];
      if (state.changes.some((c) => c.id === event.change.id)) return same(state, `${event.button} was already applied.`);
      next.changes.push({ ...event.change, observedAt: now });
      return { state: next, result: { ok: true } };
    }

    case 'decide-edge': {
      const edge = DEPENDENCIES.find((e) => e.id === action.edgeId);
      if (!edge) return reject('unknown-edge', 'That relationship does not exist in this workspace.');
      const by = action.by ?? ACTING_PERSON;
      if (!isPerson(by)) return reject('unknown-person', 'Unknown person.');
      const folded = foldDecisions(DEPENDENCIES, state.decisions).dependencies.find((e) => e.id === action.edgeId)!;
      const wanted = { confirm: 'confirmed', reject: 'rejected', retire: 'retired', restore: 'unreviewed' } as const;
      if (folded.review.status === wanted[action.action]) return same(state, 'No change: the relationship already has that status.');
      next.decisions.push({ edgeId: action.edgeId, action: action.action, by, at: now, ...(action.reason ? { reason: action.reason } : {}) });
      return { state: next, result: { ok: true } };
    }

    case 'set-constraints': {
      const c = { ...state.constraints, ...action.patch };
      if (c.maxMinutes !== null && (!Number.isFinite(c.maxMinutes) || c.maxMinutes < 0)) return reject('invalid-constraint', 'The time limit must be zero or more minutes, or empty.');
      next.constraints = c;
      next.chosenStrategy = null;
      return { state: next, result: { ok: true } };
    }

    case 'choose-strategy': {
      const alts = currentAlternatives(state);
      if (!alts.some((a) => a.id === action.strategy)) return reject('unknown-strategy', 'That strategy is not offered for the current changes.');
      next.chosenStrategy = action.strategy;
      return { state: next, result: { ok: true } };
    }

    case 'set-estimate': {
      const alt = currentAlternatives(state).find((a) => a.id === action.strategy);
      if (!alt || !alt.tasks.some((t) => t.key === action.taskKey)) return reject('unknown-task', 'That task is not part of the strategy.');
      if (action.minutes !== null && (!Number.isInteger(action.minutes) || action.minutes < 0 || action.minutes > 10000)) {
        return reject('invalid-estimate', 'An estimate is a whole number of minutes from 0 to 10000, or left empty for unknown.');
      }
      next.estimates[`${action.strategy}:${action.taskKey}`] = action.minutes;
      return { state: next, result: { ok: true } };
    }

    case 'approve-plan': {
      const by = action.by ?? ACTING_PERSON;
      if (!isPerson(by)) return reject('unknown-person', 'Unknown person.');
      const analysis = currentAnalysis(state);
      const alts = currentAlternatives(state);
      if (alts.length === 0) return reject('nothing-to-plan', 'There is nothing to plan: no resource needs review.');
      const rec = recommend(alts, state.constraints);
      const id = state.chosenStrategy ?? rec.recommended;
      if (!id) return reject('no-strategy', 'Pick a strategy first.');
      const alt = alts.find((a) => a.id === id);
      if (!alt) return reject('unknown-strategy', 'That strategy is not offered for the current changes.');
      const cycle = findTaskCycle(alt.tasks);
      if (cycle) return reject('task-cycle', `Plan tasks depend on each other in a loop: ${cycle.join(' → ')}.`);
      const identity = planIdentity(analysis.key, alt);
      if (state.plan && state.plan.status === 'approved' && state.plan.id === `plan:${identity}`) return same(state, 'This plan is already approved.');
      const version = (state.plan?.version ?? 0) + 1;
      if (state.plan && state.plan.status === 'approved') {
        next.planHistory.push({ ...state.plan, status: 'superseded', history: [...state.plan.history, { at: now, by, event: `Superseded by plan v${version}` }] });
        for (const t of next.tasks) if (t.planId === state.plan.id && t.status !== 'done') t.status = 'cancelled';
      } else if (state.plan) {
        next.planHistory.push(state.plan);
      }
      const planId = `plan:${identity}`;
      const choice = rec.recommended && rec.recommended !== id ? ` (recommended: ${rec.recommended})` : '';
      next.plan = {
        id: planId,
        version,
        analysisKey: analysis.key,
        strategyId: id,
        title: alt.title,
        assumptions: alt.assumptions,
        status: 'approved',
        approvedBy: by,
        approvedAt: now,
        history: [{ at: now, by, event: `Approved plan v${version}: ${alt.title}${choice}` }],
      };
      next.tasks = [
        ...next.tasks.filter((t) => t.planId !== planId),
        ...alt.tasks.map<Task>((t) => ({
          id: `${planId}/${t.key}`,
          planId,
          key: t.key,
          title: t.title,
          resourceId: t.resourceId,
          ownerId: t.ownerId,
          minutes: t.minutes,
          after: t.after,
          status: 'todo',
          comments: [],
          version: 1,
        })),
      ];
      next.appliedFix = null;
      next.followUp = [];
      return { state: next, result: { ok: true } };
    }

    case 'undo-plan': {
      if (!state.plan || state.plan.status !== 'approved') return reject('no-plan', 'There is no approved plan to undo.');
      const by = action.by ?? ACTING_PERSON;
      const planId = state.plan.id;
      next.plan = { ...state.plan, status: 'undone', history: [...state.plan.history, { at: now, by, event: 'Plan undone. History is kept.' }] };
      for (const t of next.tasks) if (t.planId === planId && t.status !== 'done') t.status = 'cancelled';
      return { state: next, result: { ok: true } };
    }

    case 'task': {
      const task = next.tasks.find((t) => t.id === action.taskId);
      const before = state.tasks.find((t) => t.id === action.taskId);
      if (!task || !before) return reject('unknown-task', 'That task does not exist.');
      if (state.plan?.id !== task.planId || state.plan.status !== 'approved') return reject('plan-not-active', 'This task belongs to a plan that is no longer approved.');
      if (action.expectedVersion !== undefined && action.expectedVersion !== before.version) {
        return reject('conflict', 'Someone changed this task since you opened it. Reload and try again.');
      }
      const by = action.by ?? task.ownerId ?? ACTING_PERSON;
      if (!isPerson(by)) return reject('unknown-person', 'Unknown person.');
      if (task.status === 'cancelled') return reject('task-cancelled', 'This task was cancelled with its plan.');
      const blockers = task.after.filter((k) => next.tasks.find((t) => t.planId === task.planId && t.key === k)?.status !== 'done');
      switch (action.op) {
        case 'claim':
          task.claimedBy = by;
          if (!task.ownerId) task.ownerId = by;
          break;
        case 'start':
        case 'complete':
          if (blockers.length) return reject('blocked-by-task', `Finish first: ${blockers.join(', ')}.`);
          if (task.status === 'done' && action.op === 'complete') return same(state, 'Already done.');
          task.status = action.op === 'start' ? 'doing' : 'done';
          if (action.op === 'complete') task.doneAt = now;
          break;
        case 'reopen':
          if (task.status !== 'done') return reject('not-done', 'Only a finished task can be reopened.');
          task.status = 'todo';
          delete task.doneAt;
          break;
        case 'help':
          task.helpRequested = !task.helpRequested;
          break;
        case 'comment': {
          const text = (action.text ?? '').trim();
          if (!text) return reject('empty-comment', 'Write something first.');
          if (text.length > 1000) return reject('comment-too-long', 'Comments are limited to 1000 characters.');
          task.comments.push({ id: `c${next.seq}`, by, at: now, text });
          break;
        }
      }
      task.version = before.version + 1;
      return { state: next, result: { ok: true } };
    }

    case 'load-fix': {
      const plan = state.plan;
      if (!plan || plan.status !== 'approved') return reject('no-plan', 'Approve a plan first. A fix is loaded for the plan you chose.');
      const eventId = FIX_FOR_STRATEGY[plan.strategyId];
      if (!eventId) return reject('no-sample-fix', 'There is no sample fix for this strategy.');
      const event = SAMPLE_EVENTS[eventId];
      if (state.changes.some((c) => c.id === event.change.id)) return same(state, 'The sample fix is already loaded.');
      next.changes.push({ ...event.change, observedAt: now });
      next.appliedFix = eventId;
      next.followUp = event.followUp ?? [];
      // The plan's own fix does not make the plan stale; any other later event would.
      const { dependencies } = foldDecisions(DEPENDENCIES, next.decisions);
      next.plan = { ...plan, analysisKey: analyze({ resources: RESOURCES, dependencies, changes: next.changes }).key, history: [...plan.history, { at: now, by: ACTING_PERSON, event: `Loaded sample fix: ${event.change.summary}` }] };
      return { state: next, result: { ok: true } };
    }

    case 'record-run': {
      const gate = POLICY.gates.find((g) => g.id === action.gate);
      if (!gate || gate.kind === 'manual') return reject('not-a-run-gate', 'Only automated or recorded checks can be recorded as runs. Sign-offs are recorded by a person.');
      const candidate = candidateFor(state.changes);
      const tuple = candidate.revisions.find((r) => r.repo === REPO && r.ref === REF);
      if (!tuple) return reject('no-candidate', 'There is no release candidate.');
      const mine = state.evidence.filter((e) => e.check === gate.check && e.revision === tuple.revision);
      const last = [...mine].sort(compareAttempts).at(-1);
      const rerun = action.rerun && last;
      const runId = rerun ? last.runId : `${gate.id === 'contract-suite' ? 'run' : 'smoke'}-${1100 + next.seq}`;
      const ev: Evidence = {
        id: `ev-${next.seq}`,
        check: gate.check,
        source: gate.kind === 'check' ? 'ci' : 'recorded',
        repo: tuple.repo,
        ref: tuple.ref,
        revision: tuple.revision,
        policyVersion: POLICY.version,
        runId,
        attempt: rerun ? last.attempt + 1 : 1,
        startedAt: now,
        observedAt: now,
        outcome: action.outcome as Outcome,
        note: 'Sample run recorded by the visitor.',
        ...(gate.kind === 'recorded' ? { reviewer: 'jonas' } : {}),
      };
      next.evidence.push(ev);
      return { state: next, result: { ok: true } };
    }

    case 'sign-off': {
      const gate = POLICY.gates.find((g) => g.kind === 'manual');
      if (!gate) return reject('no-manual-gate', 'The policy has no manual gate.');
      const by = action.by ?? ACTING_PERSON;
      const person = PEOPLE.find((p) => p.id === by);
      if (!person) return reject('unknown-person', 'Unknown person.');
      if (person.role !== 'Release lead') return reject('not-release-lead', `${person.name} is not the release lead, so cannot sign off.`);
      const candidate = candidateFor(state.changes);
      const states = evaluateGates(POLICY, candidate, state.evidence);
      const waiting = (gate.after ?? []).map((id) => states.find((s) => s.gateId === id)!).filter((s) => s.state !== 'current');
      if (waiting.length) return reject('prerequisites-not-current', `Sign-off needs ${waiting.map((s) => s.name).join(' and ')} to pass on this revision first.`);
      const tuple = candidate.revisions.find((r) => r.repo === REPO && r.ref === REF)!;
      const basedOn: Record<string, string> = {};
      for (const id of gate.after ?? []) basedOn[id] = states.find((s) => s.gateId === id)!.evidenceId!;
      const mine = state.evidence.filter((e) => e.check === gate.check && e.revision === tuple.revision);
      next.evidence.push({
        id: `ev-${next.seq}`,
        check: gate.check,
        source: 'human',
        repo: tuple.repo,
        ref: tuple.ref,
        revision: tuple.revision,
        policyVersion: POLICY.version,
        runId: `signoff-${mine.length + 1}`,
        attempt: 1,
        startedAt: now,
        observedAt: now,
        outcome: action.decision === 'approve' ? 'success' : 'failure',
        reviewer: by,
        basedOn,
      });
      return { state: next, result: { ok: true } };
    }

    case 'review-finding': {
      const analysis = currentAnalysis(state);
      const findings = deriveFindings(analysis, RESOURCES, POLICY, state.findingReviews);
      const f = findings.find((x) => x.id === action.findingId);
      if (!f) return reject('unknown-finding', 'That item no longer needs review.');
      if (f.status === 'reviewed') return same(state, 'Already reviewed.');
      const by = action.by ?? ACTING_PERSON;
      if (!isPerson(by)) return reject('unknown-person', 'Unknown person.');
      const note = (action.note ?? '').trim().slice(0, 500);
      next.findingReviews.push({ findingId: f.id, by, at: now, ...(note ? { note } : {}) });
      return { state: next, result: { ok: true } };
    }
  }
}

export { BOARD };
