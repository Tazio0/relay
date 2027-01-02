import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyAction, initialState, candidateFor } from './fixtures/scenario/state.ts';
import type { Action, DemoState } from './fixtures/scenario/state.ts';
import { baselineModel, deriveModel, simulate } from './fixtures/scenario/model.ts';
import { BASELINE_REVISION, DEPENDENCIES, rev } from './fixtures/scenario/parcelroom.ts';
import { effort } from '../src/domain/recovery.ts';
import { NO_DEPENDENT_TEXT } from '../src/domain/analysis.ts';

function session() {
  let t = Date.parse('2026-12-12T10:00:00Z');
  const ctx = { now: () => new Date((t += 60_000)).toISOString().replace(/\.\d{3}Z$/, 'Z') };
  let state = initialState();
  const run = (action: Action) => {
    const out = applyAction(state, action, ctx);
    state = out.state;
    return out.result;
  };
  return { ctx, run, get state() { return state; }, set state(s: DemoState) { state = s; } };
}
const ok = (r: { ok: boolean }) => assert.equal(r.ok, true, JSON.stringify(r));
const err = (r: { ok: boolean; code?: string }, code: string) => {
  assert.equal(r.ok, false);
  assert.equal((r as { code: string }).code, code);
};
const ids = (xs: { id: string }[]) => xs.map((x) => x.id).sort();

function deepFreeze<T>(o: T): T {
  if (o && typeof o === 'object') {
    Object.freeze(o);
    for (const v of Object.values(o)) deepFreeze(v);
  }
  return o;
}

test('1 Before: the baseline is ready, 5 of 5 done, 3 of 3 checks current', () => {
  const m = baselineModel();
  assert.equal(m.readiness.status, 'ready');
  assert.equal(m.readiness.counts.boardDone, 5);
  assert.equal(m.readiness.counts.boardTotal, 5);
  assert.equal(m.readiness.counts.gatesCurrent, 3);
  assert.equal(m.readiness.counts.gatesTotal, 3);
  assert.equal(m.revision, BASELINE_REVISION);
  assert.equal(m.analysis.outcome, 'no-changes');
});

test('2 Change: the migration leaves the board 5 of 5 but 0 of 3 checks current and 5 resources to review', () => {
  const s = session();
  ok(s.run({ type: 'apply-event', event: 'migration' }));
  const m = deriveModel(s.state);
  assert.equal(m.readiness.counts.boardDone, 5);
  assert.equal(m.readiness.counts.boardTotal, 5);
  assert.equal(m.readiness.counts.gatesCurrent, 0);
  assert.equal(m.readiness.counts.gatesTotal, 3);
  assert.equal(m.readiness.status, 'needs-verification');
  assert.match(m.readiness.headline, /0 of 3 required checks are current/);
  assert.equal(m.analysis.counts.affected, 5);
  assert.match(m.analysis.summary, /^5 resources need review/);
  assert.notEqual(m.revision, BASELINE_REVISION);
  assert.equal(m.revision, rev('migration'));
  // "needs review" is not "failed": no gate is failed
  assert.equal(m.readiness.counts.gatesFailed, 0);
  // the old green runs are listed and explicitly not counted
  assert.equal(m.readiness.counts.evidenceIgnored, 3);
  for (const g of m.readiness.gates) assert.ok(g.ignored.every((i) => i.reason === 'other-revision'), g.name);
});

test('3 Trace: five affected, four confirmed, one inferred, schema is the root, brand assets are disconnected', () => {
  const s = session();
  ok(s.run({ type: 'apply-event', event: 'migration' }));
  const a = deriveModel(s.state).analysis;
  assert.deepEqual(ids(a.affected), ['api', 'docs', 'release', 'tests', 'ui']);
  assert.equal(a.counts.confirmed, 4);
  assert.equal(a.counts.inferred, 1);
  assert.equal(a.affected.find((x) => x.id === 'docs')!.confidence, 'inferred');
  assert.deepEqual(a.affected.find((x) => x.id === 'release')!.path, ['schema', 'api', 'tests', 'release']);
  assert.deepEqual(a.affected.find((x) => x.id === 'docs')!.path, ['schema', 'api', 'docs']);
  assert.deepEqual(a.roots, ['schema']);
  assert.equal(a.excluded.find((e) => e.resourceId === 'schema')!.reason, 'changed-root');
  const brand = a.excluded.find((e) => e.resourceId === 'brand')!;
  assert.equal(brand.reason, 'disconnected');
  assert.match(brand.detail, /Dependencies are not mapped yet/);
  assert.equal(a.counts.direct, 1);
  assert.equal(a.counts.transitive, 4);
  assert.equal(a.complete, true);
  assert.ok(a.examinedEdges >= 5);
});

test('3b the docs link can be confirmed, rejected and undone; history is kept', () => {
  const s = session();
  ok(s.run({ type: 'apply-event', event: 'migration' }));
  const docsEdge = DEPENDENCIES.find((e) => e.dependent === 'docs')!.id;
  ok(s.run({ type: 'decide-edge', edgeId: docsEdge, action: 'confirm' }));
  let m = deriveModel(s.state);
  assert.equal(m.analysis.counts.confirmed, 5);
  assert.equal(m.analysis.counts.inferred, 0);
  ok(s.run({ type: 'decide-edge', edgeId: docsEdge, action: 'reject', reason: 'The docs only mention the API in a changelog.' }));
  m = deriveModel(s.state);
  assert.deepEqual(ids(m.analysis.affected), ['api', 'release', 'tests', 'ui']);
  assert.equal(m.analysis.excluded.find((e) => e.resourceId === 'docs')!.reason, 'link-rejected');
  assert.equal(m.findings.length, 0);
  ok(s.run({ type: 'decide-edge', edgeId: docsEdge, action: 'restore' }));
  m = deriveModel(s.state);
  assert.equal(m.analysis.counts.inferred, 1);
  assert.equal(s.state.decisions.length, 3);
  // repeating the same decision changes nothing
  const before = JSON.stringify(s.state);
  const again = s.run({ type: 'decide-edge', edgeId: docsEdge, action: 'restore' });
  ok(again);
  assert.equal(JSON.stringify(s.state), before);
  err(s.run({ type: 'decide-edge', edgeId: 'nope', action: 'confirm' }), 'unknown-edge');
});

test('alternative start point: if the API changed, four resources depend on it; state is untouched', () => {
  const s = session();
  ok(s.run({ type: 'apply-event', event: 'migration' }));
  const before = JSON.stringify({ s: s.state, m: deriveModel(s.state).readiness });
  const sim = simulate(s.state, 'api');
  assert.equal(sim.hypothetical, true);
  assert.deepEqual(ids(sim.affected), ['docs', 'release', 'tests', 'ui']);
  assert.equal(sim.counts.direct, 3);
  assert.equal(JSON.stringify({ s: s.state, m: deriveModel(s.state).readiness }), before);
  // a hypothetical never produces evidence
  assert.equal(s.state.evidence.length, 3);
});

test('no-impact change: brand assets give "No dependent found in the mapped scope" and leave readiness alone', () => {
  const s = session();
  ok(s.run({ type: 'apply-event', event: 'brand' }));
  const m = deriveModel(s.state);
  assert.equal(m.analysis.outcome, 'none-found');
  assert.ok(m.analysis.summary.startsWith(NO_DEPENDENT_TEXT));
  assert.equal(m.analysis.counts.affected, 0);
  assert.equal(m.readiness.status, 'ready');
  assert.equal(m.revision, BASELINE_REVISION);
  assert.equal(candidateFor(s.state.changes).revisions[0]!.revision, BASELINE_REVISION);
});

test('4 Decide: three strategies with 15, 45 and 180 person-minutes; mapping is recommended when migration and contract are kept', () => {
  const s = session();
  ok(s.run({ type: 'apply-event', event: 'migration' }));
  const m = deriveModel(s.state);
  const minutes = Object.fromEntries(m.alternatives.map((a) => [a.id, effort(a.tasks).totalMinutes]));
  assert.deepEqual(minutes, { revert: 15, mapping: 45, contract: 180 });
  assert.equal(m.recommendation.recommended, 'mapping');
  assert.deepEqual(m.recommendation.eligible, ['mapping']);
  assert.equal(m.recommendation.excluded.find((x) => x.id === 'revert')!.because, 'it does not keep the migration');
  // task order and owners
  const mapping = m.alternatives.find((a) => a.id === 'mapping')!;
  assert.deepEqual(mapping.tasks.map((t) => [t.key, t.resourceId, t.ownerId, t.minutes]), [
    ['map', 'api', 'sam', 25],
    ['regression', 'tests', 'jonas', 15],
    ['docs-note', 'docs', 'mei', 5],
  ]);
  // rollback is never asserted safe
  assert.equal(m.alternatives.find((a) => a.id === 'revert')!.reversibility, 'unknown');
  assert.ok(m.alternatives.find((a) => a.id === 'revert')!.prerequisites.length > 0);
  // all three keep the same gates: a plan never waives proof
  for (const a of m.alternatives) assert.deepEqual(a.gatesNeedingProof, ['contract-suite', 'checkout-smoke', 'lead-signoff']);
});

test('4b constraints change the recommendation, estimates are editable, unknown stays unknown', () => {
  const s = session();
  ok(s.run({ type: 'apply-event', event: 'migration' }));
  ok(s.run({ type: 'set-constraints', patch: { keepMigration: false } }));
  assert.equal(deriveModel(s.state).recommendation.recommended, 'revert');
  ok(s.run({ type: 'set-constraints', patch: { keepMigration: true, keepContract: false } }));
  assert.equal(deriveModel(s.state).recommendation.recommended, 'mapping');
  ok(s.run({ type: 'set-constraints', patch: { keepMigration: false, keepContract: false, maxMinutes: 10 } }));
  assert.equal(deriveModel(s.state).recommendation.recommended, null);
  ok(s.run({ type: 'set-constraints', patch: { maxMinutes: null } }));
  ok(s.run({ type: 'set-estimate', strategy: 'revert', taskKey: 'revert', minutes: 20 }));
  assert.equal(effort(deriveModel(s.state).alternatives.find((a) => a.id === 'revert')!.tasks).totalMinutes, 30);
  ok(s.run({ type: 'set-estimate', strategy: 'revert', taskKey: 'revert', minutes: null }));
  const e = effort(deriveModel(s.state).alternatives.find((a) => a.id === 'revert')!.tasks);
  assert.equal(e.totalMinutes, null);
  assert.equal(e.unknownTasks, 1);
  assert.equal(e.knownMinutes, 10);
  // an unknown-cost strategy is never recommended over a known cheaper one
  assert.equal(deriveModel(s.state).recommendation.recommended, 'mapping');
  err(s.run({ type: 'set-estimate', strategy: 'revert', taskKey: 'revert', minutes: -5 }), 'invalid-estimate');
  err(s.run({ type: 'set-estimate', strategy: 'revert', taskKey: 'revert', minutes: 1.5 }), 'invalid-estimate');
  err(s.run({ type: 'set-estimate', strategy: 'revert', taskKey: 'nope', minutes: 5 }), 'unknown-task');
  err(s.run({ type: 'set-constraints', patch: { maxMinutes: -1 } }), 'invalid-constraint');
});

test('the visitor can choose a different strategy than the recommended one', () => {
  const s = session();
  ok(s.run({ type: 'apply-event', event: 'migration' }));
  ok(s.run({ type: 'choose-strategy', strategy: 'contract' }));
  ok(s.run({ type: 'approve-plan' }));
  assert.equal(s.state.plan!.strategyId, 'contract');
  assert.match(s.state.plan!.history[0]!.event, /recommended: mapping/);
  assert.equal(s.state.tasks.length, 5);
  assert.deepEqual(s.state.tasks.find((t) => t.key === 'rollout')!.after.sort(), ['consumer', 'docs', 'tests']);
});

test('5 Act: approval is idempotent and tasks respect their order', () => {
  const s = session();
  err(s.run({ type: 'approve-plan' }), 'nothing-to-plan');
  ok(s.run({ type: 'apply-event', event: 'migration' }));
  ok(s.run({ type: 'approve-plan' }));
  const afterFirst = JSON.stringify(s.state);
  const second = s.run({ type: 'approve-plan' });
  assert.equal(second.ok && second.idempotent, true);
  assert.equal(JSON.stringify(s.state), afterFirst);
  const [map, regression] = s.state.tasks;
  assert.equal(map!.key, 'map');
  err(s.run({ type: 'task', taskId: regression!.id, op: 'complete' }), 'blocked-by-task');
  ok(s.run({ type: 'task', taskId: map!.id, op: 'complete', expectedVersion: 1 }));
  err(s.run({ type: 'task', taskId: map!.id, op: 'comment', text: 'late', expectedVersion: 1 }), 'conflict');
  ok(s.run({ type: 'task', taskId: map!.id, op: 'comment', text: 'Mapped in the serializer.', expectedVersion: 2 }));
  assert.equal(s.state.tasks[0]!.comments.length, 1);
  err(s.run({ type: 'task', taskId: map!.id, op: 'comment', text: '   ' }), 'empty-comment');
  ok(s.run({ type: 'task', taskId: map!.id, op: 'reopen' }));
  assert.equal(s.state.tasks[0]!.status, 'todo');
});

test('completing every task does not restore readiness', () => {
  const s = session();
  ok(s.run({ type: 'apply-event', event: 'migration' }));
  ok(s.run({ type: 'approve-plan' }));
  for (const t of [...s.state.tasks]) ok(s.run({ type: 'task', taskId: t.id, op: 'complete' }));
  const m = deriveModel(s.state);
  assert.equal(m.openPlanTasks, 0);
  assert.equal(m.readiness.status, 'needs-verification');
  assert.equal(m.readiness.counts.gatesCurrent, 0);
  assert.deepEqual(m.planProgress, { done: 3, total: 3 });
});

test('open recovery tasks make readiness Incomplete, with the checks listed as secondary reasons', () => {
  const s = session();
  ok(s.run({ type: 'apply-event', event: 'migration' }));
  ok(s.run({ type: 'approve-plan' }));
  const m = deriveModel(s.state);
  assert.equal(m.readiness.status, 'incomplete');
  assert.ok(m.readiness.reasons.some((r) => r.code === 'plan-tasks-open'));
  assert.ok(m.readiness.reasons.some((r) => r.code.startsWith('gate-missing') || r.code.startsWith('gate-stale')));
});

test('undo keeps history, cancels open tasks and refuses a second undo', () => {
  const s = session();
  ok(s.run({ type: 'apply-event', event: 'migration' }));
  ok(s.run({ type: 'approve-plan' }));
  ok(s.run({ type: 'task', taskId: s.state.tasks[0]!.id, op: 'complete' }));
  ok(s.run({ type: 'undo-plan' }));
  assert.equal(s.state.plan!.status, 'undone');
  assert.deepEqual(s.state.tasks.map((t) => t.status), ['done', 'cancelled', 'cancelled']);
  assert.equal(s.state.plan!.history.length, 2);
  err(s.run({ type: 'undo-plan' }), 'no-plan');
  err(s.run({ type: 'task', taskId: s.state.tasks[1]!.id, op: 'start' }), 'plan-not-active');
});

test('a newer event makes the approved plan stale; approving again supersedes it and keeps history', () => {
  const s = session();
  ok(s.run({ type: 'apply-event', event: 'migration' }));
  ok(s.run({ type: 'approve-plan' }));
  assert.equal(deriveModel(s.state).planStale, false);
  ok(s.run({ type: 'apply-event', event: 'brand' }));
  const stale = deriveModel(s.state);
  assert.equal(stale.planStale, true);
  assert.ok(stale.readiness.reasons.some((r) => r.code === 'plan-stale'));
  ok(s.run({ type: 'approve-plan' }));
  assert.equal(s.state.plan!.version, 2);
  assert.equal(s.state.planHistory.length, 1);
  assert.equal(s.state.planHistory[0]!.status, 'superseded');
  assert.equal(deriveModel(s.state).planStale, false);
});

test('Load sample fix needs an approved plan and applies the chosen strategy to a new revision (mapping)', () => {
  const s = session();
  ok(s.run({ type: 'apply-event', event: 'migration' }));
  err(s.run({ type: 'load-fix' }), 'no-plan');
  ok(s.run({ type: 'approve-plan' }));
  ok(s.run({ type: 'load-fix' }));
  const m = deriveModel(s.state);
  assert.equal(s.state.appliedFix, 'fix-mapping');
  assert.equal(m.revision, rev('fix-mapping'));
  assert.deepEqual(m.analysis.roots, ['api', 'schema']);
  assert.deepEqual(ids(m.analysis.affected), ['docs', 'release', 'tests', 'ui']);
  assert.equal(m.planStale, false);
  assert.ok(s.state.followUp.length > 0);
  assert.equal(m.readiness.counts.gatesCurrent, 0);
  const again = s.run({ type: 'load-fix' });
  assert.equal(again.ok && again.idempotent, true);
});

test('revert fix: no net roots, "no changes" is explicit, yet fresh proof is still required', () => {
  const s = session();
  ok(s.run({ type: 'apply-event', event: 'migration' }));
  ok(s.run({ type: 'set-constraints', patch: { keepMigration: false } }));
  ok(s.run({ type: 'approve-plan' }));
  assert.equal(s.state.plan!.strategyId, 'revert');
  ok(s.run({ type: 'load-fix' }));
  const m = deriveModel(s.state);
  assert.equal(m.analysis.outcome, 'no-changes');
  assert.match(m.analysis.summary, /Fresh proof is still required/);
  assert.equal(m.analysis.revertedChanges[0], 'chg-migration');
  assert.equal(m.revision, rev('fix-revert'));
  assert.equal(m.readiness.counts.gatesCurrent, 0);
  assert.notEqual(m.readiness.status, 'ready');
});

test('contract fix: roots widen to the consumers, so only the release is left to review', () => {
  const s = session();
  ok(s.run({ type: 'apply-event', event: 'migration' }));
  ok(s.run({ type: 'set-constraints', patch: { keepContract: false } }));
  ok(s.run({ type: 'choose-strategy', strategy: 'contract' }));
  ok(s.run({ type: 'approve-plan' }));
  ok(s.run({ type: 'load-fix' }));
  const m = deriveModel(s.state);
  assert.deepEqual(m.analysis.roots, ['api', 'docs', 'schema', 'tests', 'ui']);
  assert.deepEqual(ids(m.analysis.affected), ['release']);
});

function toFix() {
  const s = session();
  ok(s.run({ type: 'apply-event', event: 'migration' }));
  ok(s.run({ type: 'approve-plan' }));
  ok(s.run({ type: 'load-fix' }));
  return s;
}

test('6 Prove: progress goes 0, 1, 2, 3 and sign-off only works after the two checks pass', () => {
  const s = toFix();
  const done = (n: number) => assert.equal(deriveModel(s.state).readiness.counts.gatesCurrent, n);
  done(0);
  err(s.run({ type: 'sign-off', decision: 'approve' }), 'prerequisites-not-current');
  ok(s.run({ type: 'record-run', gate: 'contract-suite', outcome: 'success' }));
  done(1);
  err(s.run({ type: 'sign-off', decision: 'approve' }), 'prerequisites-not-current');
  ok(s.run({ type: 'record-run', gate: 'checkout-smoke', outcome: 'success' }));
  done(2);
  for (const t of [...s.state.tasks]) ok(s.run({ type: 'task', taskId: t.id, op: 'complete' }));
  ok(s.run({ type: 'sign-off', decision: 'approve' }));
  done(3);
  const m = deriveModel(s.state);
  assert.equal(m.readiness.status, 'ready');
  assert.match(m.readiness.headline, new RegExp(`^Ready for ${rev('fix-mapping')}`));
  // the docs suggestion is advisory: visible, never a gate
  assert.equal(m.findings.length, 1);
  assert.equal(m.findings[0]!.kind, 'advisory');
  assert.match(m.findings[0]!.gating, /^Does not gate/);
  assert.ok(m.readiness.reasons.every((r) => r.severity === 'info'));
});

test('a stale green run on the old revision never counts', () => {
  const s = toFix();
  const m = deriveModel(s.state);
  const contract = m.readiness.gates.find((g) => g.gateId === 'contract-suite')!;
  assert.equal(contract.state, 'stale');
  assert.equal(contract.ignored[0]!.reason, 'other-revision');
  assert.match(contract.reason, /does not count/);
});

test('a visible failed run blocks until a later attempt supersedes it', () => {
  const s = toFix();
  ok(s.run({ type: 'record-run', gate: 'contract-suite', outcome: 'failure' }));
  let m = deriveModel(s.state);
  assert.equal(m.readiness.status, 'blocked');
  assert.match(m.readiness.headline, /^Blocked: Orders contract suite failed on /);
  assert.equal(m.readiness.counts.gatesFailed, 1);
  ok(s.run({ type: 'record-run', gate: 'contract-suite', outcome: 'success', rerun: true }));
  m = deriveModel(s.state);
  const g = m.readiness.gates.find((x) => x.gateId === 'contract-suite')!;
  assert.equal(g.state, 'current');
  assert.ok(g.ignored.some((i) => i.reason === 'superseded'));
  assert.notEqual(m.readiness.status, 'blocked');
});

test('a later failure after sign-off invalidates the sign-off; re-passing requires signing off again', () => {
  const s = toFix();
  for (const t of [...s.state.tasks]) ok(s.run({ type: 'task', taskId: t.id, op: 'complete' }));
  ok(s.run({ type: 'record-run', gate: 'contract-suite', outcome: 'success' }));
  ok(s.run({ type: 'record-run', gate: 'checkout-smoke', outcome: 'success' }));
  ok(s.run({ type: 'sign-off', decision: 'approve' }));
  assert.equal(deriveModel(s.state).readiness.status, 'ready');
  // a new run fails
  ok(s.run({ type: 'record-run', gate: 'contract-suite', outcome: 'failure' }));
  let m = deriveModel(s.state);
  assert.equal(m.readiness.status, 'blocked');
  assert.equal(m.readiness.gates.find((g) => g.gateId === 'lead-signoff')!.state, 'stale');
  // a new passing run replaces the evidence the sign-off reviewed
  ok(s.run({ type: 'record-run', gate: 'contract-suite', outcome: 'success' }));
  m = deriveModel(s.state);
  assert.equal(m.readiness.status, 'needs-verification');
  const so = m.readiness.gates.find((g) => g.gateId === 'lead-signoff')!;
  assert.equal(so.state, 'stale');
  assert.match(so.reason, /Sign off again/);
  ok(s.run({ type: 'sign-off', decision: 'approve' }));
  assert.equal(deriveModel(s.state).readiness.status, 'ready');
});

test('only the release lead can sign off, and a decline blocks', () => {
  const s = toFix();
  ok(s.run({ type: 'record-run', gate: 'contract-suite', outcome: 'success' }));
  ok(s.run({ type: 'record-run', gate: 'checkout-smoke', outcome: 'success' }));
  err(s.run({ type: 'sign-off', decision: 'approve', by: 'sam' }), 'not-release-lead');
  err(s.run({ type: 'sign-off', decision: 'approve', by: 'nobody' }), 'unknown-person');
  ok(s.run({ type: 'sign-off', decision: 'decline' }));
  const m = deriveModel(s.state);
  assert.equal(m.readiness.status, 'blocked');
  assert.match(m.readiness.gates.find((g) => g.gateId === 'lead-signoff')!.reason, /declined by Alice/);
  err(s.run({ type: 'record-run', gate: 'lead-signoff' as 'contract-suite', outcome: 'success' }), 'not-a-run-gate');
});

test('reviewing the docs suggestion clears it from the open list without gating anything', () => {
  const s = toFix();
  const before = deriveModel(s.state);
  assert.equal(before.findings[0]!.status, 'open');
  ok(s.run({ type: 'review-finding', findingId: 'advisory:docs', note: 'Docs updated in the follow-up.' }));
  const after = deriveModel(s.state);
  assert.equal(after.findings[0]!.status, 'reviewed');
  assert.equal(after.findings[0]!.reviewedBy, 'alice');
  assert.equal(after.readiness.counts.gatesCurrent, before.readiness.counts.gatesCurrent);
  err(s.run({ type: 'review-finding', findingId: 'advisory:brand' }), 'unknown-finding');
});

test('7 After: the handoff names the revision, is plain text, and only says Ready when readiness does', () => {
  const s = toFix();
  const notReady = deriveModel(s.state).handoff;
  assert.match(notReady, /^Release handoff: Parcelroom v1\.0 \(Sample workspace\)/);
  assert.match(notReady, /Status: (Incomplete|Needs verification)/);
  assert.doesNotMatch(notReady, /Status: Ready/);
  assert.match(notReady, new RegExp(rev('fix-mapping')));
  assert.match(notReady, /not counted: ev-contract-baseline/);
  for (const t of [...s.state.tasks]) ok(s.run({ type: 'task', taskId: t.id, op: 'complete' }));
  ok(s.run({ type: 'record-run', gate: 'contract-suite', outcome: 'success' }));
  ok(s.run({ type: 'record-run', gate: 'checkout-smoke', outcome: 'success' }));
  ok(s.run({ type: 'sign-off', decision: 'approve' }));
  const ready = deriveModel(s.state).handoff;
  assert.match(ready, /Status: Ready\./);
  assert.match(ready, /Every required check is current for this exact revision/);
  assert.match(ready, /Follow-up after release:/);
  assert.ok(!/\u00a0|\t/.test(ready));
});

test('the timeline is ordered and covers change, plan, task, evidence and sign-off', () => {
  const s = toFix();
  ok(s.run({ type: 'record-run', gate: 'contract-suite', outcome: 'success' }));
  const kinds = deriveModel(s.state).timeline.map((t) => t.kind);
  assert.equal(kinds[0], 'baseline');
  for (const k of ['change', 'plan', 'evidence']) assert.ok(kinds.includes(k as never), k);
  const times = deriveModel(s.state).timeline.map((t) => Date.parse(t.at));
  assert.deepEqual([...times].sort((a, b) => a - b), times);
});

test('reset returns exactly the initial state, from any point', () => {
  const s = toFix();
  ok(s.run({ type: 'record-run', gate: 'contract-suite', outcome: 'failure' }));
  ok(s.run({ type: 'reset' }));
  assert.deepEqual(s.state, initialState());
  assert.equal(deriveModel(s.state).readiness.status, 'ready');
});

test('the reducer never mutates its input and the same inputs give the same output', () => {
  const s = session();
  const frozen = deepFreeze(initialState());
  const a = applyAction(frozen, { type: 'apply-event', event: 'migration' }, s.ctx);
  const b = applyAction(frozen, { type: 'apply-event', event: 'migration' }, { now: () => a.state.changes[0]!.observedAt });
  assert.deepEqual(a.state, b.state);
  const m1 = JSON.stringify(deriveModel(a.state));
  const m2 = JSON.stringify(deriveModel(structuredClone(a.state)));
  assert.equal(m1, m2);
});

test('evidence order in storage never changes readiness (shuffled copies agree)', () => {
  const s = toFix();
  ok(s.run({ type: 'record-run', gate: 'contract-suite', outcome: 'failure' }));
  ok(s.run({ type: 'record-run', gate: 'contract-suite', outcome: 'success', rerun: true }));
  ok(s.run({ type: 'record-run', gate: 'checkout-smoke', outcome: 'success' }));
  const reference = JSON.stringify(deriveModel(s.state).readiness);
  for (let i = 0; i < 20; i++) {
    const copy = structuredClone(s.state);
    copy.evidence.sort(() => (i % 2 ? 1 : -1) * (Math.sin(i * 7919) > 0 ? 1 : -1));
    copy.evidence.reverse();
    assert.equal(JSON.stringify(deriveModel(copy).readiness), reference);
  }
});
