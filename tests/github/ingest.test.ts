import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { outcomeOf, linkedIssues, normaliseEvent } from '../../src/integrations/github/events.ts';
import type { Fact } from '../../src/integrations/github/facts.ts';
import { createMemoryStore } from '../../src/integrations/github/memoryStore.ts';
import { toChangeRecord } from '../../src/integrations/github/record.ts';
import { signBody } from '../../src/integrations/github/signature.ts';
import { handleWebhook, type WebhookDeps } from '../../src/integrations/github/webhook.ts';
import * as fx from './fixtures.ts';
import { AT, S } from './fixtures.ts';

const facts = (event: string, payload: unknown): Fact[] => {
  const r = normaliseEvent(event, payload, AT);
  assert.ok('facts' in r, JSON.stringify(r));
  return (r as { facts: Fact[] }).facts;
};
const one = <T extends Fact['type']>(event: string, payload: unknown, type: T) => {
  const [f] = facts(event, payload);
  assert.equal(f?.type, type);
  return f as Extract<Fact, { type: T }>;
};

describe('event normalisation (fixtures for every supported source)', () => {
  it('push: unions changed paths, keeps one summary line and the revision, never the commit body', () => {
    const f = one('push', fx.pushPayload({ paths: ['b.ts', 'a.ts', 'a.ts'] }), 'ref-update');
    assert.deepEqual(f.paths, ['a.ts', 'b.ts']);
    assert.equal(f.ref, 'main');
    assert.equal(f.refKind, 'branch');
    assert.equal(f.after, S('b'));
    assert.equal(f.summary, 'Rename orders.total_cents to amount_cents');
    assert.equal(f.occurredAt, '2026-12-12T09:00:00Z', 'provider time, not receipt time');
    assert.ok(!JSON.stringify(f).includes('long body'));
    assert.equal(f.repoId, 4242);
    assert.equal(f.installationId, 9001);
  });
  it('push: tags, deletions (all-zero revision), and truncation hints', () => {
    const tag = one('push', { ...fx.pushPayload({ ref: 'refs/tags/v1.0.0' }) }, 'ref-update');
    assert.equal(tag.refKind, 'tag');
    const del = one('push', { ...fx.pushPayload({ deleted: true }), after: '0'.repeat(40) }, 'ref-update');
    assert.equal(del.after, null);
    assert.equal(del.deleted, true);
    const big = { ...fx.pushPayload(), commits: Array.from({ length: 20 }, (_, i) => ({ added: [`f${i}.ts`], modified: [], removed: [] })) };
    assert.equal(one('push', big, 'ref-update').pathsTruncated, true, 'GitHub lists at most 20 commits: say so');
  });
  it('create and delete describe a ref without inventing paths', () => {
    const f = one('create', { ...fx.pushPayload(), ref: 'release/1.0', ref_type: 'branch' }, 'ref-update');
    assert.deepEqual([f.created, f.deleted, f.paths, f.ref], [true, false, [], 'release/1.0']);
    assert.equal(one('delete', { ...fx.pushPayload(), ref: 'v0.1', ref_type: 'tag' }, 'ref-update').deleted, true);
    assert.ok('invalid' in normaliseEvent('create', { ...fx.pushPayload(), ref_type: 'wat', ref: 'x' }, AT));
  });
  it('pull_request: separates a proposed change from a merge, and reads only closing keywords', () => {
    const open = one('pull_request', fx.prPayload(), 'pull-request');
    assert.deepEqual([open.state, open.mergeSha, open.draft, open.linkedIssues], ['open', null, false, [7, 8]]);
    const merged = one('pull_request', fx.prPayload({ merged: true }), 'pull-request');
    assert.deepEqual([merged.state, merged.mergeSha], ['merged', S('d')]);
    assert.equal(one('pull_request', fx.prPayload({ state: 'closed' }), 'pull-request').state, 'closed');
    assert.equal(one('pull_request', fx.prPayload({ draft: true }), 'pull-request').draft, true);
    assert.notEqual(open.factKey, merged.factKey, 'a state change is a new fact');
    assert.deepEqual(linkedIssues('see #5, relates to #6. Resolves #9\nfixed #10'), [9, 10]);
  });
  it('issues: counts only issues (pull requests arrive as pull requests), keeps labels and owner', () => {
    const f = one('issues', fx.issuePayload(), 'issue');
    assert.deepEqual([f.number, f.state, f.labels, f.assignees, f.milestone], [7, 'open', ['bug'], ['sam'], 3]);
    assert.deepEqual(normaliseEvent('issues', fx.issuePayload({ pr: true }), AT), { ignored: 'issue payload describes a pull request (already counted as one)' });
    assert.equal(one('milestone', { ...fx.pushPayload(), milestone: { number: 3, state: 'closed', title: 'v1.0', updated_at: AT } }, 'milestone').state, 'closed');
  });
  it('check results keep the native outcome and exact revision; unknown outcomes are not a pass', () => {
    const table: [string, string | null, string][] = [
      ['completed', 'success', 'success'], ['completed', 'failure', 'failure'], ['completed', 'timed_out', 'failure'], ['completed', 'startup_failure', 'failure'], ['completed', 'cancelled', 'cancelled'],
      ['completed', 'stale', 'cancelled'], ['completed', 'skipped', 'skipped'], ['completed', 'neutral', 'neutral'], ['completed', 'action_required', 'pending'], ['in_progress', null, 'pending'], ['queued', null, 'pending'], ['completed', 'something-new', 'failure'],
    ];
    for (const [status, conclusion, want] of table) assert.equal(outcomeOf(status, conclusion), want, `${status}/${conclusion}`);
    const run = one('check_run', fx.checkRunPayload({ conclusion: 'failure' }), 'check');
    assert.deepEqual([run.source, run.name, run.headSha, run.outcome, run.runId], ['check_run', 'orders-contract', S('c'), 'failure', '555']);
    assert.notEqual(run.factKey, one('check_run', fx.checkRunPayload({ conclusion: 'success' }), 'check').factKey, 'a changed conclusion is a new fact');
    const wf = one('workflow_run', fx.workflowRunPayload({ attempt: 2 }), 'check');
    assert.deepEqual([wf.attempt, wf.source], [2, 'workflow_run']);
    assert.notEqual(wf.factKey, one('workflow_run', fx.workflowRunPayload({ attempt: 1 }), 'check').factKey, 'attempts are distinct');
    assert.equal(one('status', fx.statusPayload({ state: 'error' }), 'check').outcome, 'failure');
    assert.equal(one('status', fx.statusPayload({ state: 'pending' }), 'check').completedAt, null);
    assert.equal(one('check_suite', { ...fx.pushPayload(), check_suite: { id: 5, head_sha: S('c'), status: 'completed', conclusion: 'success', updated_at: AT, app: { name: 'GitHub Actions' } } }, 'check').name, 'GitHub Actions');
  });
  it('releases keep their own publication state', () => {
    const f = one('release', fx.releasePayload({ draft: true, action: 'created' }), 'release');
    assert.deepEqual([f.tag, f.draft, f.targetSha, f.targetCommitish], ['v1.0.0', true, null, 'main']);
    assert.equal(one('release', { ...fx.releasePayload(), release: { ...fx.releasePayload().release, target_commitish: S('a') } }, 'release').targetSha, S('a'));
  });
  it('repository, installation and installation_repositories lifecycle', () => {
    const r = one('repository', { ...fx.pushPayload(), action: 'privatized', repository: { ...fx.REPO, private: true, visibility: undefined, archived: true, full_name: 'parcelroom/orders-renamed' } }, 'repository');
    assert.deepEqual([r.visibility, r.archived, r.newFullName], ['private', true, 'parcelroom/orders-renamed']);
    assert.deepEqual(one('installation', fx.installationPayload('suspend'), 'installation').repoIds, [4242]);
    const rem = one('installation_repositories', fx.installationReposPayload('removed'), 'installation-repositories');
    assert.deepEqual(rem.repos, [{ id: 4242, fullName: 'parcelroom/orders-api' }]);
    assert.ok('invalid' in normaliseEvent('installation_repositories', { action: 'weird', installation: fx.INSTALL }, AT));
  });
  it('wiki: created and edited pages only, labelled as updates since connection', () => {
    const f = facts('gollum', fx.gollumPayload());
    assert.deepEqual(f.map((x) => x.type === 'wiki' && [x.title, x.action]), [['Orders API', 'edited'], ['Home', 'created']]);
    assert.deepEqual(normaliseEvent('gollum', { ...fx.pushPayload(), pages: [] }, AT), { ignored: 'gollum event without pages' });
    assert.match(toChangeRecord(f[0] as Fact)?.summary ?? '', /updates since connection only/);
  });
  it('projects: organisation-level item events with the changed field', () => {
    const f = one('projects_v2_item', fx.projectItemPayload(), 'project-item');
    assert.deepEqual([f.orgLogin, f.contentType, f.field], ['parcelroom', 'Issue', { name: 'Status', from: 'In progress', to: 'Done' }]);
    assert.equal(f.repoId, null, 'an organisation event names no repository: routing uses the linked project');
    assert.ok('invalid' in normaliseEvent('projects_v2_item', { installation: fx.INSTALL, projects_v2_item: {} }, AT));
  });
  it('treats everything as untrusted: odd shapes are invalid or ignored, long text is clipped, nothing throws', () => {
    for (const bad of [null, 1, 'x', [], undefined]) assert.ok('invalid' in normaliseEvent('push', bad, AT));
    assert.ok('invalid' in normaliseEvent('push', { repository: { id: 'NaN' }, ref: 'refs/heads/x' }, AT));
    assert.ok('invalid' in normaliseEvent('pull_request', { repository: fx.REPO }, AT));
    assert.ok('ignored' in normaliseEvent('fork', fx.pushPayload(), AT));
    assert.ok('ignored' in normaliseEvent('ping', {}, AT));
    const long = one('pull_request', { ...fx.prPayload(), pull_request: { ...fx.prPayload().pull_request, title: '<script>alert(1)</script>'.repeat(500) } }, 'pull-request');
    assert.ok(long.title.length <= 200);
    assert.ok((toChangeRecord(long)?.summary.length ?? 999) <= 280);
  });
  it('gives every fact kind a stored record except connection changes', () => {
    const all = [
      ...facts('push', fx.pushPayload()), ...facts('pull_request', fx.prPayload()), ...facts('issues', fx.issuePayload()), ...facts('check_run', fx.checkRunPayload()), ...facts('release', fx.releasePayload()),
      ...facts('gollum', fx.gollumPayload()), ...facts('projects_v2_item', fx.projectItemPayload()),
    ];
    for (const f of all) {
      const r = toChangeRecord(f);
      assert.ok(r && r.summary.length > 0 && r.factKey === f.factKey, f.type);
      assert.match(r.kind, /^[a-z][a-z_-]{0,39}$/);
    }
    assert.equal(toChangeRecord(facts('installation', fx.installationPayload())[0] as Fact), null);
  });
  it('stores the branch or tag associated with a code change', () => {
    assert.equal(toChangeRecord(one('push', fx.pushPayload(), 'ref-update'))?.ref, 'refs/heads/main');
    assert.equal(toChangeRecord(one('push', fx.pushPayload({ ref: 'refs/tags/v1.0.0' }), 'ref-update'))?.ref, 'refs/tags/v1.0.0');
    assert.equal(toChangeRecord(one('pull_request', fx.prPayload(), 'pull-request'))?.ref, 'refs/heads/main');
    assert.equal(toChangeRecord(one('workflow_run', fx.workflowRunPayload(), 'check'))?.ref, 'refs/heads/main');
  });
});

// ------------------------------------------------------------------------------------------ webhook handler
const SECRET = 'webhook-secret-for-tests';
type Sent = { event?: string; id?: string; body?: unknown; raw?: string; sign?: boolean; type?: string };
const make = (event: string, payload: unknown, o: Sent = {}) => {
  const raw = o.raw ?? JSON.stringify(payload);
  const body = Buffer.from(raw);
  const h: Record<string, string> = {
    'content-type': o.type ?? 'application/json', 'x-github-event': o.event ?? event, 'x-github-delivery': o.id ?? `deliv-${Math.random().toString(16).slice(2, 12)}`,
    ...(o.sign === false ? {} : { 'x-hub-signature-256': signBody(body, SECRET) }),
  };
  return { headers: { get: (k: string) => h[k.toLowerCase()] ?? null }, body };
};
const world = () => {
  const mem = createMemoryStore();
  mem.addRepository({ workspaceId: 'ws-1', repositoryId: 'repo-1', installationId: 9001, repoId: 4242, refs: { main: S('a') } });
  const deps: WebhookDeps = { secret: SECRET, store: mem.store, now: () => new Date(AT) };
  return { mem, deps };
};

describe('webhook handler', () => {
  it('refuses to run unconfigured, oversized, unsigned, mis-signed, mistyped and malformed deliveries, before touching storage', async () => {
    const { mem, deps } = world();
    assert.equal((await handleWebhook(make('push', fx.pushPayload()), { ...deps, secret: undefined })).status, 503);
    assert.equal((await handleWebhook(make('push', fx.pushPayload()), { ...deps, maxBytes: 10 })).status, 413);
    assert.equal((await handleWebhook(make('push', fx.pushPayload(), { type: 'application/x-www-form-urlencoded' }), deps)).status, 415);
    assert.equal((await handleWebhook(make('push', fx.pushPayload(), { sign: false }), deps)).status, 401);
    const wrong = make('push', fx.pushPayload());
    assert.equal((await handleWebhook({ ...wrong, headers: { get: (k) => (k === 'x-hub-signature-256' ? signBody(wrong.body, 'other') : wrong.headers.get(k)) } }, deps)).status, 401);
    assert.equal((await handleWebhook(make('push', fx.pushPayload(), { event: 'Push!' }), deps)).status, 400);
    assert.equal((await handleWebhook(make('push', fx.pushPayload(), { id: 'x' }), deps)).status, 400);
    assert.equal((await handleWebhook(make('push', null, { raw: '{not json' }), deps)).status, 400);
    assert.equal((await handleWebhook(make('push', null, { raw: '[]' }), deps)).status, 400);
    assert.equal((await handleWebhook(make('push', { repository: fx.REPO, ref: 'main' }), deps)).status, 400);
    assert.equal(mem.deliveries.size, 0, 'nothing was recorded for a delivery that could not be trusted or parsed');
  });
  it('acknowledges ping and unsupported events as ignored, once', async () => {
    const { mem, deps } = world();
    assert.deepEqual((await handleWebhook(make('ping', { zen: 'x' }, { id: 'ping-00001' }), deps)).body, { status: 'ignored', reason: 'ping' });
    assert.equal((await handleWebhook(make('fork', fx.pushPayload(), { id: 'fork-0001' }), deps)).status, 202);
    assert.equal((await handleWebhook(make('ping', { zen: 'x' }, { id: 'ping-00001' }), deps)).status, 200, 'a repeat is a duplicate');
    assert.equal(mem.facts.size, 0);
  });
  it('stores a contiguous push once and advances the head; a duplicate delivery changes nothing', async () => {
    const { mem, deps } = world();
    const p = fx.pushPayload({ before: S('a'), after: S('b') });
    const first = await handleWebhook(make('push', p, { id: 'push-00001' }), deps);
    assert.deepEqual([first.status, first.body.status, first.body.stored], [202, 'processed', 1]);
    assert.equal(mem.repo('repo-1')?.refs.get('main'), S('b'));
    assert.deepEqual((await handleWebhook(make('push', p, { id: 'push-00001' }), deps)).body, { status: 'duplicate' });
    const again = await handleWebhook(make('push', p, { id: 'push-00002' }), deps);
    assert.equal(again.body.stored, 0, 'the same underlying fact under a new delivery id is still one fact');
    assert.equal(mem.facts.size, 1);
    assert.equal(mem.resyncs.length, 0);
  });
  it('treats a gap, a delayed event and a force-push as reasons to resync, never to guess', async () => {
    const { mem, deps } = world();
    const gap = await handleWebhook(make('push', fx.pushPayload({ before: S('x'), after: S('y') }), { id: 'gap-000001' }), deps);
    assert.equal(gap.body.resync, true);
    assert.equal(mem.repo('repo-1')?.refs.get('main'), S('a'), 'head not advanced across a gap');
    const forced = await handleWebhook(make('push', fx.pushPayload({ before: S('a'), after: S('f'), forced: true }), { id: 'force-0001' }), deps);
    assert.equal(forced.body.resync, true);
    assert.equal(mem.resyncs.length, 2);
    const old = await handleWebhook(make('push', fx.pushPayload({ before: S('0'), after: S('a') }), { id: 'old-000001' }), deps);
    assert.equal(old.body.stored, 0, 'an event for the revision we already hold adds nothing');
  });
  it('ingests only approved repositories and nothing after disconnect, removal or suspension', async () => {
    const { mem, deps } = world();
    const other = { ...fx.pushPayload(), repository: { ...fx.REPO, id: 999 } };
    const res = await handleWebhook(make('push', other, { id: 'other-0001' }), deps);
    assert.deepEqual([res.body.status, res.body.reason], ['ignored', 'no approved installation and repository matched']);
    assert.equal(mem.facts.size, 0);
    mem.repo('repo-1')!.status = 'disconnected';
    assert.equal((await handleWebhook(make('push', fx.pushPayload({ before: S('a'), after: S('b') }), { id: 'disc-00001' }), deps)).body.stored, 0);
    mem.repo('repo-1')!.status = 'active';
    await handleWebhook(make('installation_repositories', fx.installationReposPayload('removed'), { id: 'rem-000001' }), deps);
    assert.equal(mem.repo('repo-1')?.status, 'access-removed');
    assert.equal((await handleWebhook(make('push', fx.pushPayload({ before: S('a'), after: S('c') }), { id: 'after-0001' }), deps)).body.stored, 0);
    assert.equal(mem.facts.size, 0, 'nothing was ever stored');
  });
  it('installation deletion and suspension stop routing for the whole installation', async () => {
    const { mem, deps } = world();
    await handleWebhook(make('installation', fx.installationPayload('suspend'), { id: 'susp-00001' }), deps);
    assert.equal(mem.installations.get(9001), 'suspended');
    assert.equal((await handleWebhook(make('push', fx.pushPayload({ before: S('a'), after: S('b') }), { id: 'p-suspended' }), deps)).body.stored, 0);
    await handleWebhook(make('installation', fx.installationPayload('unsuspend'), { id: 'unsusp-0001' }), deps);
    assert.equal((await handleWebhook(make('push', fx.pushPayload({ before: S('a'), after: S('b') }), { id: 'p-back-0001' }), deps)).body.stored, 1);
    await handleWebhook(make('installation', fx.installationPayload('deleted'), { id: 'del-0000001' }), deps);
    assert.equal(mem.installations.get(9001), 'removed');
  });
  it('lets GitHub retry a delivery that failed, and processes it exactly once afterwards', async () => {
    const { mem, deps } = world();
    let boom = true;
    const flaky = { ...mem.store, applyFact: async (...a: Parameters<typeof mem.store.applyFact>) => { if (boom) throw new Error('database unavailable'); return mem.store.applyFact(...a); } };
    const msg = make('push', fx.pushPayload({ before: S('a'), after: S('b') }), { id: 'retry-00001' });
    assert.equal((await handleWebhook(msg, { ...deps, store: flaky })).status, 500);
    assert.equal(mem.deliveries.get('retry-00001'), 'failed');
    boom = false;
    const retried = await handleWebhook(msg, { ...deps, store: flaky });
    assert.deepEqual([retried.status, retried.body.stored], [202, 1]);
    assert.equal((await handleWebhook(msg, deps)).status, 200);
    assert.equal(mem.facts.size, 1);
  });
  it('keeps both a failure and a later pass as separate facts, ordered by the provider\'s own time', async () => {
    const { mem, deps } = world();
    await handleWebhook(make('check_run', fx.checkRunPayload({ conclusion: 'success', id: 1 })), deps);
    await handleWebhook(make('check_run', fx.checkRunPayload({ conclusion: 'failure', id: 2 })), deps);
    const times = [...mem.facts.values()].map((f) => f.type === 'check' && f.completedAt);
    assert.deepEqual(times, ['2026-12-12T09:50:00Z', '2026-12-12T09:50:00Z']);
    assert.equal(mem.facts.size, 2);
  });
  it('routes organisation project events only to workspaces that linked that project', async () => {
    const { mem, deps } = world();
    assert.equal((await handleWebhook(make('projects_v2_item', fx.projectItemPayload(), { id: 'proj-00001' }), deps)).body.status, 'ignored');
    mem.addProject('PVT_proj1', { workspaceId: 'ws-1', repositoryId: null, status: 'active' });
    const r = await handleWebhook(make('projects_v2_item', fx.projectItemPayload(), { id: 'proj-00002' }), deps);
    assert.deepEqual([r.body.status, r.body.stored], ['processed', 1]);
  });
});
