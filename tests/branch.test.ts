import assert from 'node:assert/strict';
import { it } from 'node:test';
import {
  assess,
  defaultPolicy,
  isBranch,
  maxAge,
  validPolicy,
  type Monitor,
  type Observation,
} from '../src/domain/branch.ts';

const now = Date.parse('2026-12-15T00:00:00Z');
const head = 'a'.repeat(40);
const pass = { name: 'build', source: 'Check #1', app: 21, outcome: 'pass' as const };
const base: Observation = {
  head,
  protected: true,
  blockers: 0,
  gaps: [],
  checks: [pass],
  required: [{ name: 'build', app: 21 }],
  reviews: [],
};
const monitor: Monitor = {
  repository_id: 'r',
  branch: 'main',
  policy: defaultPolicy,
  evidence: base,
  version: 1,
  observed_at: new Date(now).toISOString(),
};
const verdict = (over: Partial<Observation>, policy = defaultPolicy) =>
  assess({ ...monitor, policy, evidence: { ...base, ...over } }, now).state;

it('requires configuration and evidence for this exact branch and revision', () => {
  assert.equal(assess(undefined, now).state, 'Not configured');
  assert.equal(assess(monitor, now, { ref: 'main', head_sha: head }).state, 'Ready');
  assert.equal(assess(monitor, now, { ref: 'other', head_sha: head }).state, 'Unknown');
  assert.equal(assess(monitor, now, { ref: 'main', head_sha: 'b'.repeat(40) }).state, 'Unknown');
  for (const clock of [now + maxAge, now - 31000, NaN]) assert.equal(assess(monitor, clock).state, 'Unknown');
  assert.equal(assess({ ...monitor, evidence: null }, now).state, 'Unknown');
});
it('missing evidence, unknown states and wrong app identities never pass', () => {
  for (const change of [
    { checks: [] },
    { head: 'invalid' },
    { protected: null },
    { gaps: ['limited'] },
    { blockers: null },
    { checks: [{ ...pass, outcome: 'unknown' as const }] },
    { required: [{ name: 'build', app: 22 }] },
  ])
    assert.equal(verdict(change), 'Unknown');
  assert.equal(verdict({}, { ...defaultPolicy, checks: ['build', 'missing'] }), 'Unknown');
  assert.equal(verdict({}, { ...defaultPolicy, requireReview: true }), 'Unknown');
});
it('failures, pending reviews, policy and blockers have explicit precedence', () => {
  assert.equal(verdict({ checks: [{ ...pass, outcome: 'pending' }] }), 'In progress');
  assert.equal(verdict({ reviews: [{ ...pass, outcome: 'pending' }] }), 'In progress');
  assert.equal(verdict({ blockers: 1, gaps: ['partial'] }), 'Not ready');
  assert.equal(verdict({ protected: false }, { ...defaultPolicy, requireProtection: true }), 'Not ready');
  assert.equal(verdict({ checks: [pass, { ...pass, outcome: 'fail' }] }), 'Not ready');
});
it('validates nested git refs and bounded requirements before remote access', () => {
  assert.ok(isBranch('feature/a-1'));
  for (const v of [
    '../main',
    'bad\\ref',
    'bad//name',
    'a.lock',
    'bad@{a',
    'a?x',
    'bad:ref',
    '/x',
    'bad\nref',
    '-v',
    'x% y',
    'a[ref',
  ])
    assert.ok(!isBranch(v), v);
  for (const v of [
    { checks: ['a', 'a'] },
    { checks: [''] },
    { blocker: 'Any' },
    { blocker: '' },
    { requireReview: 0 },
    { head: 'overridden' },
  ])
    assert.ok(!validPolicy({ ...defaultPolicy, ...v }));
});

it('separates optional skips from passes and never accepts an empty or required skip', () => {
  const skip = { name: 'deploy', source: 'Check #9', outcome: 'skipped' as const, app: 99 };
  const check = (checks: Observation['checks'], required: Observation['required'] = base.required) =>
    assess({ ...monitor, evidence: { ...base, checks, required } }, now);
  const optional = check([pass, skip]);
  assert.equal(optional.state, 'Ready');
  assert.match(optional.reasons.join(' '), /1 CI result.*passed.*optional.*deploy/i);
  assert.equal(check([skip], []).state, 'Unknown');
  assert.equal(check([pass, skip], [{ name: 'deploy', app: 99 }]).state, 'Unknown');
  assert.equal(verdict({ checks: [pass, skip] }, { ...defaultPolicy, checks: ['deploy'] }), 'Unknown');
  assert.equal(check([pass, skip, { ...skip, outcome: 'fail' }]).state, 'Not ready');
  assert.equal(check([pass, { ...skip, outcome: 'unknown' }]).state, 'Unknown');
  assert.equal(verdict({ checks: [pass, skip], gaps: ['partial'] }), 'Unknown');
  assert.equal(verdict({ reviews: [skip] }), 'Unknown');
});

it('names the failing revision and gives a recovery step without guessing the cause', () => {
  const result = assess({ ...monitor, evidence: { ...base, checks: [{ ...pass, outcome: 'fail' }] } }, now);
  assert.match(result.reasons.join(' '), /build.*Check #1.*aaaaaaaaaaaa.*rerun/i);
});
