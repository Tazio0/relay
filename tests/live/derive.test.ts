import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { defaultPolicy } from '../../src/domain/branch.ts';
import { analyzeLive, catchUpRepositories, effectiveSources, latestRelevantChange, mergeLive, openChangeRows, orderGateRows, releaseModel, relevantReleaseChanges, toDomain } from '../../src/live/derive.ts';
import type { Snapshot } from '../../src/live/types.ts';

const NOW = new Date('2026-12-12T12:00:00Z');
const hex = (c: string) => c.repeat(40);

function snapshot(over: Partial<Snapshot> = {}): Snapshot {
  const base: Snapshot = {
    workspace: { id: 'ws', name: 'W' }, meId: 'u1',
    me: { user_id: 'u1', role: 'owner', display_name: 'Alice', scope_all: true, can_connect_repos: true, version: 1 },
    members: [{ user_id: 'u1', role: 'owner', display_name: 'Alice', scope_all: true, can_connect_repos: true, version: 1 }],
    joinLinks: [], installations: [],
    repositories: [{ id: 'r1', provider_repo_id: 1, full_name: 'acme/orders', visibility: 'private', default_branch: 'main', status: 'active', content_inspection: false, last_sync_at: null, installation_id: 'i1', version: 1 }],
    sources: [], resources: [
      { id: 'a', repository_id: 'r1', stable_key: 'k-a', kind: 'migration', label: 'Schema', paths: ['db/**'], owner_user_id: 'u1', archived_at: null },
      { id: 'b', repository_id: 'r1', stable_key: 'k-b', kind: 'api', label: 'API', paths: [], owner_user_id: null, archived_at: null },
      { id: 'c', repository_id: 'r1', stable_key: 'k-c', kind: 'something-new', label: 'Mystery', paths: [], owner_user_id: null, archived_at: null },
      { id: 'd', repository_id: 'r1', stable_key: 'k-d', kind: 'docs', label: 'Old doc', paths: [], owner_user_id: null, archived_at: '2026-12-01T00:00:00Z' },
    ],
    dependencies: [
      { id: 'e1', from_resource: 'a', to_resource: 'b', kind: 'declares', confidence: 'confirmed', status: 'active', evidence: 'x', version: 1 },
      { id: 'e2', from_resource: 'b', to_resource: 'c', kind: 'references', confidence: 'inferred', status: 'proposed', evidence: 'y', version: 1 },
      { id: 'e3', from_resource: 'b', to_resource: 'd', kind: 'documents', confidence: 'inferred', status: 'active', evidence: 'z', version: 1 },
    ],
    changes: [], activity: [], releases: [], releaseRepos: [], gates: [], records: [], findings: [], signoffs: [], plans: [], tasks: [], restricted: [], truncated: [], fetchedAt: NOW.toISOString(),
  };
  return { ...base, ...over };
}
const change = (id: string, days: number, ids: string[], ref: string | null = null) => ({ id, repository_id: 'r1', fact_key: id, kind: 'pull-request', ref, head_sha: hex('a'), summary: `PR ${id}`, resource_ids: ids, occurred_at: new Date(NOW.getTime() - days * 86_400_000).toISOString() });

describe('rows → domain', () => {
  it('maps resources and links, hides archived endpoints and counts them, and falls back to "file" for an unknown kind', () => {
    const m = toDomain(snapshot());
    assert.deepEqual(m.resources.map((r) => [r.id, r.kind]), [['a', 'migration'], ['b', 'api'], ['c', 'file']]);
    assert.equal(m.dependencies.length, 2);
    assert.equal(m.hiddenLinks, 1, 'the link to the archived resource is counted, not silently dropped');
    assert.deepEqual(m.dependencies.map((d) => d.review.status), ['confirmed', 'unreviewed']);
    assert.equal(m.resources[0]?.scope, 'acme/orders');
  });

  it('keeps only recent changes, newest first, and reports a change that touched nothing as unmapped rather than dropping it', () => {
    const s = snapshot({ changes: [change('old', 40, ['a']), change('mid', 10, ['a']), change('new', 1, ['b']), change('none', 2, ['zzz'])] });
    assert.deepEqual(openChangeRows(s, NOW).map((c) => c.id), ['new', 'none', 'mid']);
    const { analysis, model } = analyzeLive(s, openChangeRows(s, NOW));
    const none = model.changes.find((c) => c.id === 'none')!;
    assert.deepEqual(none.unmapped, ['PR none']);
    assert.equal(none.coverage, 'limited');
    assert.ok(analysis.unmapped.includes('PR none'));
    assert.equal(analysis.outcome, 'affected');
    assert.deepEqual(analysis.affected.map((a) => a.label), ['Mystery'], 'API is itself changed, so it is reported as changed, not affected');
  });

  it('infers the kind of change from what it touched, which selects the recovery strategies', () => {
    const s = snapshot({ changes: [change('m', 1, ['a'])] });
    assert.equal(toDomain(s).changes[0]?.type, 'schema');
    const s2 = snapshot({ changes: [change('x', 1, ['b'])] });
    assert.equal(toDomain(s2).changes[0]?.type, 'api');
  });

  it('turns a row-limited read into an incomplete analysis, never a clean one', () => {
    const s = snapshot({ changes: [change('x', 1, ['a'])], truncated: ['resources'] });
    const { analysis } = analyzeLive(s, s.changes);
    assert.equal(analysis.complete, false);
    assert.equal(analysis.outcome, 'incomplete');
    assert.match(analysis.summary, /unknown, not unaffected/);
  });
});

describe('sources', () => {
  const src = (kind: string, state: string, hoursAgo: number | null) => ({ repository_id: 'r1', kind, state, last_success_at: hoursAgo === null ? null : new Date(NOW.getTime() - hoursAgo * 3_600_000).toISOString(), scope_note: null, omissions: [], next_action: null, updated_at: NOW.toISOString() });
  it('shows a current source that has not been read for a day as stale, and the worst state as the summary', () => {
    const s = snapshot({ sources: [src('git', 'current', 30), src('issues', 'current', 1), src('wiki', 'limited', 1), src('checks', 'permission-required', 1)] });
    const [r] = effectiveSources(s, NOW);
    assert.deepEqual(r?.sources.map((x) => [x.kind, x.state]), [['git', 'stale'], ['issues', 'current'], ['wiki', 'limited'], ['checks', 'permission-required']]);
    assert.equal(r?.summary, 'permission-required');
  });
  it('overrides every source of a disconnected or access-removed repository, and never says current without a first sync', () => {
    const base = snapshot({ sources: [src('git', 'current', 1), src('issues', 'syncing', 1)] });
    const dis = effectiveSources({ ...base, repositories: [{ ...base.repositories[0]!, status: 'disconnected' }] }, NOW)[0]!;
    assert.deepEqual(dis.sources.map((x) => x.state), ['disconnected', 'disconnected']);
    const removed = effectiveSources({ ...base, repositories: [{ ...base.repositories[0]!, status: 'access-removed' }] }, NOW)[0]!;
    assert.deepEqual(removed.sources.map((x) => x.state), ['permission-required', 'permission-required']);
    assert.equal(effectiveSources(snapshot({ sources: [src('git', 'current', null)] }), NOW)[0]?.sources[0]?.state, 'stale');
  });
});

describe('releases', () => {
  const rel = { id: 'rel', name: 'v1', policy_version: 1, status: 'active', version: 1 };
  it('returns only "restricted" when an input is hidden, with nothing else that could leak', () => {
    const m = releaseModel(snapshot({ releases: [rel], restricted: ['rel'] }), 'rel', null);
    assert.deepEqual(m && Object.keys(m).sort(), ['release', 'restricted']);
  });
  it('will not let a passed release bypass a monitored branch with old or different evidence',()=>{
    const at = NOW.toISOString();
    const s = snapshot({
      releases:[rel],
      releaseRepos:[{release_id:'rel',repository_id:'r1',ref:'main',head_sha:hex('a')}],
      gates:[{id:'g',key:'build',release_id:'rel',name:'Build',kind:'check',required:true,check_identity:{name:'build'},depends_on:[],policy_version:1}],
      records:[{id:'v',release_id:'rel',gate_id:'g',repository_id:'r1',revision:hex('a'),policy_version:1,run_id:'1',
        attempt:1,outcome:'success',started_at:at,completed_at:at,source_url:null,recorded_by:null,created_at:at,provider_ref:'main'}],
      monitors:[{repository_id:'r1',branch:'main',policy:defaultPolicy,observed_at:at,version:1,
        evidence:{head:hex('a'),protected:true,required:[],checks:[{name:'build',outcome:'pass',source:'Run #1'}],reviews:[],blockers:0,gaps:[]}}],
    });
    const state = (time=NOW.getTime())=>{
      const model=releaseModel(s,'rel',null,time);
      assert.ok(model && !model.restricted);
      return model.readiness.status;
    };
    assert.equal(state(),'ready');
    assert.equal(state(NOW.getTime()+300000),'blocked');
    s.monitors![0]!.branch='other';
    assert.equal(state(),'blocked');
    s.monitors![0]!.branch='main';
    s.monitors![0]!.evidence=null;
    assert.equal(state(),'blocked');
  });
  it('is unconfigured with no gates and with no candidate revision, and unknown releases give null', () => {
    const m = releaseModel(snapshot({ releases: [rel] }), 'rel', null);
    assert.ok(m && !m.restricted);
    assert.equal(m.readiness.status, 'unconfigured');
    assert.equal(releaseModel(snapshot(), 'nope', null), null);
  });
  it('merges a poll into the snapshot without touching the graph and keeps this person\'s own membership current', () => {
    const s = snapshot();
    const merged = mergeLive(s, { members: [{ ...s.me, role: 'viewer', version: 2 }], repositories: s.repositories, sources: [], changes: [change('n', 1, ['a'])], activity: [], records: [], findings: [], signoffs: [], plans: [], tasks: [], restricted: [], truncated: [], fetchedAt: 'later' });
    assert.equal(merged.me.role, 'viewer');
    assert.equal(merged.resources, s.resources);
    assert.equal(merged.changes.length, 1);
    assert.equal(merged.fetchedAt, 'later');
  });
});

describe('the same answer for everyone, whatever order rows arrive in', () => {
  const reversed = <T,>(a: readonly T[]) => [...a].reverse();

  it('derives the same analysis key, roots and affected list from shuffled rows, so a plan approved by one person is not stale for another', () => {
    const s = snapshot({ changes: [change('c1', 1, ['a']), change('c2', 2, ['b'])] });
    const r = snapshot({ changes: reversed(s.changes), resources: reversed(s.resources), dependencies: reversed(s.dependencies) });
    const one = analyzeLive(s, openChangeRows(s, NOW)).analysis;
    const two = analyzeLive(r, openChangeRows(r, NOW)).analysis;
    assert.equal(one.key, two.key);
    assert.deepEqual(one.roots, two.roots);
    assert.deepEqual(one.affected.map((a) => a.id), two.affected.map((a) => a.id));
  });

  it('orders gates prerequisites first and then by key, and survives a cycle', () => {
    const g = (key: string, depends_on: string[] = []) => ({ key, depends_on });
    const rows = [g('sign-off', ['contract', 'smoke']), g('smoke', ['contract']), g('contract'), g('a-lint')];
    assert.deepEqual(orderGateRows(rows).map((x) => x.key), ['a-lint', 'contract', 'smoke', 'sign-off']);
    assert.deepEqual(orderGateRows(reversed(rows)).map((x) => x.key), ['a-lint', 'contract', 'smoke', 'sign-off']);
    assert.deepEqual(orderGateRows([g('b', ['a']), g('a', ['b'])]).map((x) => x.key), ['a', 'b'], 'a cycle falls back to key order');
    assert.deepEqual(orderGateRows([g('x', ['not-a-gate'])]).map((x) => x.key), ['x'], 'a dependency on a missing gate does not hold a gate back');
  });
});


describe('release change coverage', () => {
  const releaseRepos = [{ release_id: 'rel', repository_id: 'r1', ref: 'main', head_sha: hex('a') }];
  it('retains older relevant events outside the Impact window and ignores CI activity', () => {
    const older = change('old', 30, ['a']);
    const check = { ...change('check', 0, []), kind: 'check' };
    const s = snapshot({ releaseRepos, changes: [older, check] });
    assert.deepEqual(openChangeRows(s, NOW), []);
    assert.equal(latestRelevantChange(s, 'rel'), older.occurred_at);
  });
  it('keeps a real change in the Impact window through a burst of CI activity', () => {
    const push = { ...change('push', 1, ['a']), kind: 'ref-update' };
    const checks = Array.from({ length: 60 }, (_, i) => ({ ...change(String(i), 0, []), kind: 'check' }));
    assert.deepEqual(openChangeRows({ changes: [...checks, push] }, NOW), [push]);
  });
  it('includes upstream dependencies and shared manual changes, but excludes unrelated mapped repositories', () => {
    const s = snapshot({ releaseRepos });
    s.resources.push({ ...s.resources[0]!, id: 'up', repository_id: 'r2' }, { ...s.resources[0]!, id: 'other', repository_id: 'r3' });
    s.dependencies.push({ ...s.dependencies[0]!, id: 'up-edge', from_resource: 'up', to_resource: 'a' });
    s.changes = [{ ...change('up', 2, ['up']), repository_id: 'r2' }, { ...change('other', 1, ['other']), repository_id: 'r3' }];
    assert.equal(latestRelevantChange(s, 'rel'), s.changes[0]!.occurred_at);
    const manual = { ...change('manual', 0, ['a']), repository_id: null, kind: 'manual' };
    s.changes.push(manual);
    assert.equal(latestRelevantChange(s, 'rel'), manual.occurred_at);
  });
  it('scopes known branch and tag events to the candidate ref while retaining unknown refs', () => {
    const main = change('main', 1, ['a'], 'refs/heads/main');
    const other = change('other', 2, ['a'], 'refs/heads/feature');
    const unknown = change('unknown', 3, ['a']);
    const s = snapshot({ releaseRepos, changes: [main, other, unknown] });
    assert.deepEqual(relevantReleaseChanges(s, 'rel').map((c) => c.id), ['main', 'unknown']);

    s.releaseRepos[0]!.ref = 'refs/tags/v1.0';
    const tag = change('tag', 0, ['a'], 'refs/tags/v1.0');
    s.changes = [main, other, unknown, tag];
    assert.deepEqual(relevantReleaseChanges(s, 'rel').map((c) => c.id), ['tag', 'unknown']);
  });
  it('preserves static truncation warnings across polling', () => {
    const s = snapshot({ truncated: ['resources', 'change_events'] });
    const refreshed = { ...s, truncated: ['signoffs'] };
    assert.deepEqual(mergeLive(s, refreshed).truncated, ['resources', 'signoffs']);
  });
});

describe('bounded catch-up', () => {
  it('selects stale active repositories for permitted roles only', () => {
    const s = snapshot();
    assert.deepEqual(catchUpRepositories(s, NOW), ['r1']);
    assert.deepEqual(catchUpRepositories({ ...s, me: { ...s.me, role: 'viewer' } }, NOW), []);
    assert.deepEqual(catchUpRepositories({ ...s, repositories: s.repositories.map(r => ({ ...r, status: 'disconnected' })) }, NOW), []);
    assert.deepEqual(catchUpRepositories({ ...s, repositories: Array.from({ length: 5 }, (_, i) => ({ ...s.repositories[0]!, id: 'r' + i })) }, NOW), ['r0', 'r1', 'r2']);
  });
});

describe('recovery plan event identity', () => {
  it('distinguishes new events on the same roots, regardless of row order', () => {
    const s = snapshot();
    const first = change('first', 2, ['a']);
    const second = change('second', 1, ['a']);
    assert.notEqual(analyzeLive(s,[first]).analysis.key, analyzeLive(s,[first,second]).analysis.key);
    assert.equal(analyzeLive(s,[first,second]).analysis.key, analyzeLive(s,[second,first]).analysis.key);
  });
  it('keeps an unresolved post-baseline change until an attributed review covers it', () => {
    const c = change('event', 1, ['a']);
    const s = snapshot({ releases: [{ id: 'rel', name: 'v1', policy_version: 1, status: 'active', version: 1, created_at: '2026-12-01T00:00:00Z' }],
      releaseRepos: [{release_id:'rel',repository_id:'r1',ref:'main',head_sha:hex('a')}], changes:[c] });
    const before = releaseModel(s,'rel',null);
    assert.ok(before && !before.restricted);
    assert.deepEqual(before.unreviewedChanges.map(c=>c.id), ['event']);
    const after = releaseModel({...s, changeReviews:[{id:'review',release_id:'rel',change_id:'event',reviewed_by:'u1',reason:'Reviewed',created_at:NOW.toISOString()}]},'rel',null);
    assert.ok(after && !after.restricted);
    assert.deepEqual(after.unreviewedChanges, []);
  });
  it('uses only candidate-ref changes for plan freshness and release analysis', () => {
    const shipped = change('shipped', 1, ['a'], 'refs/heads/main');
    const notShipped = change('other-branch', 2, ['b'], 'refs/heads/feature');
    const s = snapshot({
      releases: [{ id: 'rel', name: 'v1', policy_version: 1, status: 'active', version: 1, created_at: '2026-12-01T00:00:00Z' }],
      releaseRepos: [{ release_id: 'rel', repository_id: 'r1', ref: 'main', head_sha: hex('a') }], changes: [shipped, notShipped],
    });
    const scoped = analyzeLive(s, [shipped]).analysis;
    s.plans = [{ id: 'plan', release_id: 'rel', analysis_id: null, strategy_id: 'mapping', analysis_key: scoped.key, status: 'approved', approved_by: 'u1', approved_at: NOW.toISOString(), created_by: 'u1', created_at: NOW.toISOString(), version: 1 }];
    const model = releaseModel(s, 'rel', analyzeLive(s, s.changes).analysis);
    assert.ok(model && !model.restricted);
    assert.equal(model.planStale, false);
    assert.deepEqual(model.analysis?.changeIds, ['shipped']);
    assert.deepEqual(model.changes.map((c) => c.id), ['shipped']);
  });
});
