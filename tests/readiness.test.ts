import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compareAttempts, evaluateGates, evaluateReadiness, orderGates, validatePolicy } from '../src/domain/readiness.ts';
import type { ReadinessInput } from '../src/domain/readiness.ts';
import type { Candidate, Evidence, Finding, Gate, Outcome, Policy } from '../src/domain/types.ts';

const REPO = 'acme/app';
const cand = (revision = 'r1'): Candidate => ({ release: 'v1', revisions: [{ repo: REPO, ref: 'main', revision }] });
const gate = (id: string, kind: Gate['kind'] = 'check', after: string[] = []): Gate => ({ id, name: id.toUpperCase(), kind, check: `chk-${id}`, after, description: id });
const policy = (gates: Gate[], version = 1): Policy => ({ version, name: 'p', gates });
let n = 0;
function ev(check: string, outcome: Outcome, over: Partial<Evidence> = {}): Evidence {
  n++;
  return {
    id: `e${n}`,
    check: `chk-${check}`,
    source: 'ci',
    repo: REPO,
    ref: 'main',
    revision: 'r1',
    policyVersion: 1,
    runId: `run-${n}`,
    attempt: 1,
    startedAt: `2026-12-12T10:${String(n % 60).padStart(2, '0')}:00Z`,
    observedAt: `2026-12-12T10:${String(n % 60).padStart(2, '0')}:30Z`,
    outcome,
    ...over,
  };
}
const base = (over: Partial<ReadinessInput> = {}): ReadinessInput => ({
  policy: policy([gate('a'), gate('b')]),
  candidate: cand(),
  evidence: [],
  work: [{ id: 'w1', title: 'Task', done: true }],
  analysis: null,
  findings: [],
  ...over,
});
const finding = (over: Partial<Finding> = {}): Finding => ({ id: 'f1', kind: 'blocking', source: 'recorded', title: 'Open item', detail: 'detail', gating: 'Gates.', status: 'open', ...over });

test('unconfigured: no policy, empty policy, invalid policy, no candidate', () => {
  assert.equal(evaluateReadiness(base({ policy: null })).status, 'unconfigured');
  assert.equal(evaluateReadiness(base({ policy: policy([]) })).status, 'unconfigured');
  assert.equal(evaluateReadiness(base({ candidate: null })).status, 'unconfigured');
  assert.equal(evaluateReadiness(base({ candidate: { release: 'v1', revisions: [] } })).status, 'unconfigured');
  const cyclic = evaluateReadiness(base({ policy: policy([gate('a', 'check', ['b']), gate('b', 'check', ['a'])]) }));
  assert.equal(cyclic.status, 'unconfigured');
  assert.match(cyclic.reasons[0]!.text, /cycle/);
  const dupe = validatePolicy(policy([gate('a'), gate('a')]));
  assert.ok(dupe.some((p) => /Duplicate gate/.test(p)));
  assert.ok(validatePolicy(policy([gate('a', 'check', ['zzz'])])).some((p) => /unknown gate/.test(p)));
  assert.ok(validatePolicy(policy([gate('a', 'check', ['a'])])).some((p) => /itself/.test(p)));
  assert.throws(() => evaluateGates(policy([gate('a', 'check', ['b']), gate('b', 'check', ['a'])]), cand(), []), /cycle/);
});

test('gate order puts prerequisites first and is deterministic', () => {
  const r = orderGates([gate('c', 'manual', ['a', 'b']), gate('b'), gate('a')]);
  assert.ok(r.ok);
  if (r.ok) assert.deepEqual(r.order.map((g) => g.id), ['a', 'b', 'c']);
});

test('no evidence: missing; all current: ready; the headline names the revision', () => {
  assert.equal(evaluateReadiness(base()).status, 'needs-verification');
  assert.match(evaluateReadiness(base()).headline, /0 of 2 required checks are current for r1/);
  const r = evaluateReadiness(base({ evidence: [ev('a', 'success'), ev('b', 'success')] }));
  assert.equal(r.status, 'ready');
  assert.equal(r.headline, 'Ready for r1');
  assert.deepEqual(r.reasons, []);
});

test('the latest attempt is chosen by when it started, not when it arrived', () => {
  const early = ev('a', 'failure', { startedAt: '2026-12-12T09:00:00Z', observedAt: '2026-12-12T11:59:00Z' });
  const late = ev('a', 'success', { startedAt: '2026-12-12T09:30:00Z', observedAt: '2026-12-12T09:31:00Z' });
  const states = evaluateGates(policy([gate('a')]), cand(), [early, late]);
  assert.equal(states[0]!.state, 'current');
  assert.deepEqual(states[0]!.ignored.map((i) => i.reason), ['superseded']);
  // flipped: the failure started later, so it wins even if it arrived first
  const states2 = evaluateGates(policy([gate('a')]), cand(), [
    ev('a', 'success', { startedAt: '2026-12-12T09:00:00Z', observedAt: '2026-12-12T12:00:00Z' }),
    ev('a', 'failure', { startedAt: '2026-12-12T09:30:00Z', observedAt: '2026-12-12T09:31:00Z' }),
  ]);
  assert.equal(states2[0]!.state, 'failed');
});

test('same start time: higher attempt wins, then run id, then evidence id', () => {
  const t = '2026-12-12T09:00:00Z';
  const a1 = ev('a', 'failure', { startedAt: t, runId: 'run-x', attempt: 1 });
  const a2 = ev('a', 'success', { startedAt: t, runId: 'run-x', attempt: 2 });
  assert.ok(compareAttempts(a1, a2) < 0);
  assert.equal(evaluateGates(policy([gate('a')]), cand(), [a2, a1])[0]!.state, 'current');
  const r1 = ev('a', 'failure', { startedAt: t, runId: 'run-a', attempt: 1 });
  const r2 = ev('a', 'success', { startedAt: t, runId: 'run-b', attempt: 1 });
  assert.equal(evaluateGates(policy([gate('a')]), cand(), [r1, r2])[0]!.state, 'current');
  assert.equal(evaluateGates(policy([gate('a')]), cand(), [r2, r1])[0]!.state, 'current');
});

test('evidence only counts for the exact repo, ref, revision and policy version', () => {
  const p = policy([gate('a')]);
  const cases: [Partial<Evidence>, string][] = [
    [{ revision: 'r0' }, 'other-revision'],
    [{ ref: 'dev' }, 'other-ref'],
    [{ repo: 'acme/other' }, 'other-repo'],
    [{ policyVersion: 0 }, 'other-policy'],
  ];
  for (const [over, reason] of cases) {
    const g = evaluateGates(p, cand(), [ev('a', 'success', over)])[0]!;
    assert.equal(g.state, 'stale', reason);
    assert.equal(g.ignored[0]!.reason, reason);
  }
  assert.equal(evaluateGates(p, cand(), [ev('a', 'success')])[0]!.state, 'current');
  // a passing run for a different check name never satisfies this gate
  assert.equal(evaluateGates(p, cand(), [ev('zzz', 'success')])[0]!.state, 'missing');
});

test('pending, cancelled, skipped and unknown outcomes never satisfy a gate', () => {
  const p = policy([gate('a')]);
  const expected: Record<string, string> = { pending: 'pending', cancelled: 'not-satisfied', skipped: 'not-satisfied', unknown: 'not-satisfied', failure: 'failed', success: 'current' };
  for (const [outcome, state] of Object.entries(expected)) {
    assert.equal(evaluateGates(p, cand(), [ev('a', outcome as Outcome)])[0]!.state, state, outcome);
  }
  const r = evaluateReadiness(base({ policy: p, evidence: [ev('a', 'pending')] }));
  assert.equal(r.status, 'needs-verification');
});

test('a manual gate waits for its prerequisites and only counts if it reviewed the current evidence', () => {
  const p = policy([gate('a'), gate('b'), gate('s', 'manual', ['a', 'b'])]);
  const ea = ev('a', 'success');
  const eb = ev('b', 'success');
  const waiting = evaluateGates(p, cand(), [ea]);
  assert.equal(waiting[2]!.state, 'waiting');
  assert.match(waiting[2]!.reason, /Waiting for B/);
  const signed = ev('s', 'success', { source: 'human', reviewer: 'alice', basedOn: { a: ea.id, b: eb.id } });
  const ok = evaluateGates(p, cand(), [ea, eb, signed]);
  assert.deepEqual(ok.map((g) => g.state), ['current', 'current', 'current']);
  // it reviewed nothing in particular: does not count
  const blind = ev('s', 'success', { source: 'human', reviewer: 'alice' });
  assert.equal(evaluateGates(p, cand(), [ea, eb, blind])[2]!.state, 'stale');
  // prerequisites re-run after the sign-off: the sign-off reviewed evidence that was replaced
  const ea2 = ev('a', 'success', { startedAt: '2026-12-12T23:00:00Z' });
  const replaced = evaluateGates(p, cand(), [ea, eb, signed, ea2]);
  assert.equal(replaced[2]!.state, 'stale');
  assert.match(replaced[2]!.reason, /Sign off again/);
  // a sign-off with the right basedOn but recorded when prerequisites are failing does not count
  const failing = evaluateGates(p, cand(), [ea, eb, signed, ev('b', 'failure', { startedAt: '2026-12-12T23:30:00Z' })]);
  assert.equal(failing[1]!.state, 'failed');
  assert.equal(failing[2]!.state, 'stale');
});

test('a new revision invalidates every manual approval', () => {
  const p = policy([gate('a'), gate('s', 'manual', ['a'])]);
  const ea = ev('a', 'success');
  const so = ev('s', 'success', { source: 'human', basedOn: { a: ea.id } });
  assert.deepEqual(evaluateGates(p, cand('r1'), [ea, so]).map((g) => g.state), ['current', 'current']);
  const moved = evaluateGates(p, cand('r2'), [ea, so]);
  // the check is stale; the sign-off waits for it, and the old sign-off is listed as not counted
  assert.deepEqual(moved.map((g) => g.state), ['stale', 'waiting']);
  assert.equal(moved[1]!.ignored[0]!.reason, 'other-revision');
});

test('precedence: blocked, then incomplete, then needs verification, then ready, with every reason kept', () => {
  const pass = [ev('a', 'success'), ev('b', 'success')];
  const open = [{ id: 'w1', title: 'Write docs', done: false }];
  const blocked = evaluateReadiness(base({ evidence: [...pass, ev('a', 'failure', { startedAt: '2026-12-12T23:00:00Z' })], work: open }));
  assert.equal(blocked.status, 'blocked');
  assert.ok(blocked.reasons.some((r) => r.code === 'work-incomplete'), 'secondary reason is kept');
  assert.equal(blocked.reasons[0]!.severity, 'blocker');
  const incomplete = evaluateReadiness(base({ evidence: pass, work: open }));
  assert.equal(incomplete.status, 'incomplete');
  assert.match(incomplete.headline, /1 planned task still open/);
  const openPlan = evaluateReadiness(base({ evidence: pass, openPlanTasks: 2 }));
  assert.equal(openPlan.status, 'incomplete');
  assert.match(openPlan.headline, /2 recovery tasks still open/);
  const needs = evaluateReadiness(base({ evidence: [pass[0]!] }));
  assert.equal(needs.status, 'needs-verification');
  assert.equal(needs.counts.gatesCurrent, 1);
  assert.equal(evaluateReadiness(base({ evidence: pass })).status, 'ready');
});

test('blocking findings block; advisory findings never do', () => {
  const pass = [ev('a', 'success'), ev('b', 'success')];
  const blocked = evaluateReadiness(base({ evidence: pass, findings: [finding()] }));
  assert.equal(blocked.status, 'blocked');
  assert.match(blocked.headline, /1 open blocking finding/);
  const advisory = evaluateReadiness(base({ evidence: pass, findings: [finding({ kind: 'advisory' })] }));
  assert.equal(advisory.status, 'ready');
  assert.equal(advisory.counts.advisoryFindings, 1);
  assert.ok(advisory.reasons.every((r) => r.severity === 'info'));
  const reviewed = evaluateReadiness(base({ evidence: pass, findings: [finding({ status: 'reviewed' })] }));
  assert.equal(reviewed.status, 'ready');
});

test('an unfinished analysis can never be Ready, even with every gate current', () => {
  const pass = [ev('a', 'success'), ev('b', 'success')];
  const counts = { affected: 3, confirmed: 3, inferred: 0, direct: 1, transitive: 2 };
  const r = evaluateReadiness(base({ evidence: pass, analysis: { complete: false, outcome: 'incomplete', counts, summary: 'x' } }));
  assert.equal(r.status, 'needs-verification');
  assert.match(r.headline, /impact analysis is incomplete/);
  assert.ok(r.reasons.some((x) => x.code === 'analysis-incomplete'));
  const stale = evaluateReadiness(base({ evidence: pass, planStale: true }));
  assert.equal(stale.status, 'needs-verification');
  assert.match(stale.headline, /recovery plan needs review/);
});

test('there is no way to reach Ready without current evidence for every gate (exhaustive over small cases)', () => {
  const p = policy([gate('a'), gate('b'), gate('s', 'manual', ['a', 'b'])]);
  const outcomes: (Outcome | null)[] = [null, 'success', 'failure', 'pending'];
  for (const oa of outcomes) {
    for (const ob of outcomes) {
      for (const os of outcomes) {
        const evidence: Evidence[] = [];
        const ea = oa ? ev('a', oa) : null;
        const eb = ob ? ev('b', ob) : null;
        if (ea) evidence.push(ea);
        if (eb) evidence.push(eb);
        if (os) evidence.push(ev('s', os, { source: 'human', basedOn: { a: ea?.id ?? 'x', b: eb?.id ?? 'x' } }));
        const r = evaluateReadiness(base({ policy: p, evidence }));
        const allGreen = oa === 'success' && ob === 'success' && os === 'success';
        assert.equal(r.status === 'ready', allGreen, `${oa}/${ob}/${os} -> ${r.status}`);
      }
    }
  }
});

test('a recorded change makes old passes stale on the same revision', () => {
  const before = '2026-12-12T10:00:00Z';
  const change = '2026-12-12T11:00:00Z';
  const after = '2026-12-12T12:00:00Z';
  const old = [ev('a', 'success', { startedAt: before }), ev('b', 'success', { startedAt: before })];
  const stale = evaluateReadiness(base({ evidence: old, evidenceAfter: change }));
  assert.equal(stale.status, 'needs-verification');
  assert.equal(stale.counts.gatesCurrent, 0);
  assert.deepEqual(stale.gates.map(g => g.state), ['stale', 'stale']);
  assert.equal(stale.counts.evidenceIgnored, 2);
  assert.ok(stale.reasons.some((r) => r.code === 'change-unverified'));
  const one = [...old, ev('a', 'success', { startedAt: after })];
  const partial = evaluateReadiness(base({ evidence: one, evidenceAfter: change }));
  assert.equal(partial.status, 'needs-verification');
  assert.equal(partial.counts.gatesCurrent, 1);
  assert.equal(evaluateReadiness(base({ evidence: one, evidenceAfter: 'invalid' })).counts.gatesCurrent, 0);
  assert.equal(evaluateReadiness(base({ evidence: [ev('a', 'failure', { startedAt: before })], evidenceAfter: change })).status, 'blocked');
  const fresh = [...one, ev('b', 'success', { startedAt: after })];
  assert.equal(evaluateReadiness(base({ evidence: fresh, evidenceAfter: change })).status, 'ready');
  assert.equal(evaluateReadiness(base({ evidence: fresh, incompleteInputs: true })).status, 'needs-verification');
  assert.equal(evaluateReadiness(base({ evidence: fresh, evidenceAfter: after })).status, 'needs-verification');
});

test('uncovered changes prevent readiness even with current checks; coverage does not waive fresh proof', () => {
  const evidence = [ev('a', 'success'), ev('b', 'success')];
  const input = base({ evidence, uncoveredChangeCount: 2 });
  const open = evaluateReadiness(input);
  assert.equal(open.status, 'needs-verification');
  assert.ok(open.reasons.some(r => r.code === 'change-coverage-open'));
  assert.equal(evaluateReadiness({ ...input, uncoveredChangeCount: 0 }).status, 'ready');
  assert.equal(evaluateReadiness({ ...input, uncoveredChangeCount: 0, evidenceAfter: '2026-12-12T11:00:00Z' }).status, 'needs-verification');
});
