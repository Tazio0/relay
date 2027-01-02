import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { describe, it } from 'node:test';
import type { Manifest } from '../../src/domain/manifest.ts';
import { createInstallationTokenProvider } from '../../src/integrations/github/appAuth.ts';
import { GitHubClient, type ProviderError } from '../../src/integrations/github/client.ts';
import type { CoverageRow } from '../../src/domain/coverage.ts';
import { normaliseEvent } from '../../src/integrations/github/events.ts';
import type { Fact } from '../../src/integrations/github/facts.ts';
import { runNextSyncJob, toSourceRows, type Claimed, type SyncRunnerStore, type TargetInfo } from '../../src/integrations/github/runner.ts';
import { readRepository, type SyncTarget } from '../../src/integrations/github/sync.ts';
import { createMemoryStore } from '../../src/integrations/github/memoryStore.ts';
import { fakeGitHub, json, MANIFEST, NOW, ok, repoRoutes, S, type RepoOptions, type Route } from './fixtures.ts';
import * as fx from './fixtures.ts';

const target = (o: Partial<SyncTarget> = {}): SyncTarget => ({ owner: 'parcelroom', repo: 'orders-api', repoId: 4242, installationId: 9001, defaultBranch: 'main', contentInspection: false, projects: [], ...o });
const read = async (opts: RepoOptions = {}, t: Partial<SyncTarget> = {}, extra: Route[] = []) => {
  const gh = fakeGitHub([...extra, ...repoRoutes(opts)]);
  const client = new GitHubClient({ fetch: gh.fetch, token: async () => 'tok', sleep: async () => undefined, now: () => NOW.getTime() });
  return { gh, out: await readRepository(client, target(t), NOW) };
};
const row = (rows: CoverageRow[], kind: string) => rows.find((r) => r.kind === kind);
const ofType = <T extends Fact['type']>(facts: Fact[], type: T) => facts.filter((f): f is Extract<Fact, { type: T }> => f.type === type);

describe('first bounded sync of one repository', () => {
  it('reads subsequent status pages, reports omitted CI results and counts only accepted facts', async () => {
    const path = '/repos/parcelroom/orders-api/commits/' + S('b') + '/status';
    const { out } = await read({}, {}, [
      { path: new RegExp(path + '$'), reply: (_m, req) => req.query.get('page') === '2'
        ? ok({ sha: S('b'), total_count: 2, statuses: [{ id: 42, state: 'failure', context: 'late' }] })
        : { body: { sha: S('b'), total_count: 2, statuses: [{ id: 41, state: 'success' }] },
            headers: { link: '<https://api.github.com' + path + '?page=2>; rel="next"' } } },
      { path: /actions\/runs$/, reply: () => ok({ total_count: 5, workflow_runs: [] }) },
    ]);
    assert.ok(ofType(out.facts, 'check').some(f => f.name === 'late' && f.outcome === 'failure'));
    assert.equal(row(out.coverage, 'checks')?.status, 'limited');
    assert.match(row(out.coverage, 'checks')!.detail, /omitted/i);
  });

  it('discards mismatched revisions and malformed checks without counting them', async () => {
    const { out } = await read({}, {}, [
      { path: /check-runs$/, reply: () => ok({ check_runs: [{ id: 12, head_sha: S('1') }, {}, null] }) },
      { path: /\/status$/, reply: () => ok({ sha: S('1'), statuses: [{ id: 777, state: 'success' }] }) },
      { path: /actions\/runs$/, reply: () => ok({ workflow_runs: [{ id: 9, head_sha: S('1') }] }) },
    ]);
    assert.deepEqual(ofType(out.facts, 'check'), []);
    assert.equal(row(out.coverage, 'checks')?.counted, 0);
    assert.equal(row(out.coverage, 'checks')?.status, 'limited');
  });

  it('reports malformed envelopes and refused reads instead of showing full coverage', async () => {
    const { out } = await read({}, {}, [
      { path: /check-runs$/, reply: () => ok({}) },
      { path: /actions\/runs$/, reply: () => json(422, {}) },
    ]);
    assert.equal(row(out.coverage, 'checks')?.status, 'limited');
    assert.equal(row(out.coverage, 'checks')?.counted, 2);
  });

  it('does not label a renamed default branch as the requested branch', async () => {
    await assert.rejects(read({}, {}, [
      { path: /branches\/main$/, reply: () => ok({ name: 'renamed', commit: { sha: S('3') } }) },
    ]), /branch/i);
  });
  it('includes an active release branch in catch-up and asks for checks on its exact head', async () => {
    const { gh, out } = await read({}, { branches: ['main', 'release/v2', 'release/v2'] }, [
      { path: /branches\/release%2Fv2$/, reply: () => ok({ name: 'release/v2', commit: { sha: S('7') } }) },
    ]);
    assert.deepEqual(ofType(out.facts, 'ref-update').map(f => f.ref), ['main', 'release/v2']);
    assert.ok(gh.log.some(c => c.path.includes(S('7') + '/check-runs')));
  });
  it('reads the baseline, pull requests, issues, checks and releases into small facts', async () => {
    const { out } = await read();
    assert.deepEqual(out.repository, { repoId: 4242, fullName: 'parcelroom/orders-api', visibility: 'private', defaultBranch: 'main', archived: false });
    assert.equal(out.headSha, S('b'));
    const base = ofType(out.facts, 'ref-update');
    assert.deepEqual(base.map((f) => [f.ref, f.after]), [['main', S('b')]]);
    const prs = ofType(out.facts, 'pull-request');
    assert.deepEqual(prs.map((p) => [p.number, p.state, p.draft]).sort(), [[12, 'merged', false], [14, 'open', true], [9, 'closed', false]].sort());
    const merged = prs.find((p) => p.number === 12)!;
    assert.deepEqual(merged.paths, ['db/migrations/002_rename_total.sql', 'src/orders.ts']);
    assert.deepEqual(merged.linkedIssues, [7]);
    assert.equal(merged.mergeSha, S('d'));
    assert.deepEqual(ofType(out.facts, 'issue').map((i) => i.number).sort(), [7, 8], 'the pull request that appears in the issues list is not counted twice');
    assert.equal(ofType(out.facts, 'milestone').length, 1);
    const checks = ofType(out.facts, 'check');
    assert.deepEqual([...new Set(checks.map((c) => c.source))].sort(), ['check_run', 'status', 'workflow_run']);
    assert.deepEqual([...new Set(checks.map((c) => c.headSha))].sort(), [S('b'), S('d')].sort(), 'head of the default branch and the latest merge');
    const wf = checks.find((c) => c.source === 'workflow_run')!;
    assert.deepEqual([wf.attempt, wf.outcome], [2, 'failure']);
    assert.equal(ofType(out.facts, 'release')[0]?.tag, 'v0.9.0');
  });

  it('classifies paths only, keeps the inventory bounded, and reports unsupported schema formats', async () => {
    const { out, gh } = await read();
    const byKind: Record<string, number> = {};
    for (const r of out.resources) byKind[r.kind] = (byKind[r.kind] ?? 0) + 1;
    assert.deepEqual(byKind, { migration: 2, api: 1, docs: 2, workflow: 1, test: 1 });
    assert.ok(out.resources.every((r) => r.paths.length === 1 && r.stableKey.length <= 200));
    assert.deepEqual(out.unsupportedFormats, ['schema.prisma']);
    assert.equal(gh.calls(/\/contents\//), 0, 'no file contents are read unless the repository opts in');
    const capped = await read({}, {});
    assert.ok(capped.out.resources.length <= 500);
  });

  it('describes exactly what was and was not covered, one row per source', async () => {
    const { out } = await read();
    const kinds = out.coverage.map((r) => r.kind);
    assert.equal(new Set(kinds).size, kinds.length, 'one row per source');
    const want: [string, string][] = [['git', 'limited'], ['docs', 'covered'], ['pull_requests', 'covered'], ['issues', 'covered'], ['checks', 'covered'], ['releases', 'covered'], ['manifest', 'not-requested'], ['projects', 'not-requested'], ['wiki', 'limited']];
    for (const [k, s] of want) assert.equal(row(out.coverage, k)?.status, s, k);
    assert.match(row(out.coverage, 'issues')!.detail, /2 issue\(s\) and 1 milestone\(s\)/);
    assert.match(row(out.coverage, 'wiki')!.detail, /Updates since connection only/);
    assert.match(row(out.coverage, 'checks')!.detail, /logs are not read/);
  });

  it('is deterministic: reading twice yields the same facts under the same keys', async () => {
    const a = (await read()).out, b = (await read()).out;
    assert.deepEqual(a.facts.map((f) => f.factKey), b.facts.map((f) => f.factKey));
    assert.equal(new Set(a.facts.map((f) => f.factKey)).size, a.facts.length, 'no duplicates within one read');
  });

  it('gives a pull request the same fact key whether a webhook or a sync saw it', async () => {
    const { out } = await read();
    const synced = ofType(out.facts, 'pull-request').find((p) => p.number === 12)!;
    const hook = normaliseEvent('pull_request', fx.prPayload({ merged: true, number: 12, head: S('2'), merge: S('d') }), fx.AT);
    assert.ok('facts' in hook);
    assert.equal((hook as { facts: Fact[] }).facts[0]!.factKey, synced.factKey);
    const mem = createMemoryStore();
    mem.addRepository({ workspaceId: 'w', repositoryId: 'r', installationId: 9001, repoId: 4242 });
    const scope = { workspaceId: 'w', repositoryId: 'r', status: 'active' as const };
    assert.equal((await mem.store.applyFact(scope, synced)).stored, true);
    assert.equal((await mem.store.applyFact(scope, (hook as { facts: Fact[] }).facts[0]!)).stored, false, 'one source fact is one visible change');
  });

  describe('degradation', () => {
    it('an empty repository is unsupported, not broken', async () => {
      const { out } = await read({ empty: true });
      assert.equal(out.headSha, null);
      assert.equal(row(out.coverage, 'git')?.status, 'unsupported');
      assert.equal(row(out.coverage, 'docs'), undefined);
    });
    it('a truncated file tree is limited and says so', async () => {
      const { out } = await read({ truncatedTree: true });
      assert.equal(row(out.coverage, 'docs')?.status, 'limited');
      assert.match(row(out.coverage, 'docs')!.detail, /truncated the file tree/);
    });
    it('a missing Actions permission makes checks limited, names the permission, and keeps the rest', async () => {
      const { out } = await read({ denyActions: true });
      const r = row(out.coverage, 'checks')!;
      assert.deepEqual([r.status, r.needs], ['limited', 'Actions: read']);
      assert.match(r.detail, /not read: workflow runs/);
      assert.equal(ofType(out.facts, 'check').some((c) => c.source === 'workflow_run'), false);
      assert.ok(ofType(out.facts, 'check').some((c) => c.source === 'check_run'));
      assert.equal(out.coverage.filter((c) => c.kind === 'checks').length, 1);
    });
    it('a missing Checks permission is reported once, with its own permission name', async () => {
      const { out } = await read({ denyChecks: true });
      const r = row(out.coverage, 'checks')!;
      assert.ok(r.needs?.includes('Checks: read'));
      assert.ok(['limited', 'permission-required'].includes(r.status));
    });
    it('a rate limit aborts the whole read instead of returning a partial one as complete', async () => {
      const gh = fakeGitHub(repoRoutes({ rateLimitOn: /\/issues$/ }));
      const client = new GitHubClient({ fetch: gh.fetch, token: async () => 't', sleep: async () => undefined, now: () => NOW.getTime() });
      await assert.rejects(readRepository(client, target(), NOW), (e: ProviderError) => { assert.equal(e.kind, 'rate-limited'); assert.ok((e.retryAt ?? 0) > NOW.getTime()); return true; });
    });
    it('a repository the app cannot see stops the read at the first request', async () => {
      const gh = fakeGitHub([]);
      const client = new GitHubClient({ fetch: gh.fetch, token: async () => 't' });
      await assert.rejects(readRepository(client, target(), NOW), (e: ProviderError) => e.kind === 'not-found');
      assert.equal(gh.log.length, 1);
    });
  });

  describe('manifest (only with content inspection)', () => {
    it('reads and validates .relay.json when the repository opted in', async () => {
      const { out, gh } = await read({}, { contentInspection: true });
      assert.equal(out.manifestText, MANIFEST);
      assert.deepEqual([row(out.coverage, 'manifest')?.status, row(out.coverage, 'manifest')?.counted], ['covered', 1]);
      assert.equal(gh.calls(/\/contents\/\.relay\.json$/), 1);
    });
    it('does not use an invalid manifest, and says how many problems it had', async () => {
      const { out } = await read({ manifest: '{"version":1,"resources":[{"id":""}]}' }, { contentInspection: true });
      assert.equal(out.manifestText, null);
      assert.equal(row(out.coverage, 'manifest')?.status, 'limited');
      assert.match(row(out.coverage, 'manifest')!.detail, /problem/);
    });
    it('offers the import path when the repository has no manifest', async () => {
      const { out } = await read({ manifest: null }, { contentInspection: true });
      assert.equal(row(out.coverage, 'manifest')?.status, 'limited');
      assert.match(row(out.coverage, 'manifest')!.detail, /No \.relay\.json/);
    });
  });

  describe('GitHub Projects (v2)', () => {
    const item = (id: string, repo: number, type = 'Issue') => ({ id, updatedAt: '2026-12-12T09:00:00Z', content: { __typename: type, id: `C_${id}`, repository: { databaseId: repo } }, fieldValueByName: { __typename: 'ProjectV2ItemFieldSingleSelectValue', name: 'Done' } });
    const project = (pages: unknown[][]): Route => {
      let n = 0;
      return { method: 'POST', path: /^\/graphql$/, reply: () => {
        const nodes = pages[Math.min(n, pages.length - 1)]!;
        const more = n < pages.length - 1;
        n += 1;
        return ok({ data: { organization: { projectV2: { id: 'PVT_proj1', items: { pageInfo: { hasNextPage: more, endCursor: more ? `c${n}` : null }, nodes } } } } });
      } };
    };
    it('paginates, keeps items for approved repositories, drops the rest, and counts what it dropped', async () => {
      const gh = fakeGitHub([project([[item('a', 4242), item('b', 777), { id: 'd', content: { __typename: 'DraftIssue' } }], [item('c', 4242, 'PullRequest')]]), ...repoRoutes()]);
      const client = new GitHubClient({ fetch: gh.fetch, token: async () => 't', sleep: async () => undefined });
      const out = await readRepository(client, target({ projects: [{ orgLogin: 'parcelroom', number: 1 }] }), NOW);
      const items = ofType(out.facts, 'project-item');
      assert.deepEqual(items.map((i) => [i.itemNodeId, i.field?.to]), [['a', 'Done'], ['c', 'Done']]);
      assert.equal(out.droppedProjectItems, 2);
      assert.equal(row(out.coverage, 'projects')?.status, 'covered');
      const calls = gh.log.filter((r) => r.path === '/graphql');
      assert.equal(calls.length, 2);
      assert.equal(JSON.parse(calls[1]!.body ?? '').variables.after, 'c1', 'second page continues from the cursor');
    });
    it('reports a missing organisation Projects permission instead of an empty board', async () => {
      const gh = fakeGitHub([{ method: 'POST', path: /^\/graphql$/, reply: () => ok({ errors: [{ type: 'FORBIDDEN', message: 'Resource not accessible by integration' }] }) }, ...repoRoutes()]);
      const client = new GitHubClient({ fetch: gh.fetch, token: async () => 't', sleep: async () => undefined });
      const out = await readRepository(client, target({ projects: [{ orgLogin: 'parcelroom', number: 1 }] }), NOW);
      const r = row(out.coverage, 'projects')!;
      assert.deepEqual([r.status, r.needs], ['permission-required', 'Organization Projects: read']);
      assert.equal(ofType(out.facts, 'project-item').length, 0);
    });
  });
});

describe('source rows', () => {
  it('turns coverage into one row per readable source, with a time only for what was actually read', async () => {
    const { out } = await read({ denyActions: true });
    const rows = toSourceRows(out.coverage, NOW);
    assert.ok(!rows.some((r) => r.kind === 'manifest' || r.kind === 'projects'), 'sources nobody asked for are not rows');
    const checks = rows.find((r) => r.kind === 'checks')!;
    assert.deepEqual([checks.state, checks.lastSuccessAt !== null], ['limited', true]);
    assert.match(checks.nextAction, /Approve the Actions: read permission/);
    assert.equal(rows.find((r) => r.kind === 'wiki')?.state, 'limited');
    const blocked = toSourceRows([{ kind: 'issues', label: 'Issues and milestones', status: 'permission-required', counted: null, needs: 'Issues: read', detail: 'x' }], NOW)[0]!;
    assert.deepEqual([blocked.state, blocked.lastSuccessAt], ['permission-required', null]);
  });
});

// ------------------------------------------------------------------------------------------ the runner
type Calls = { saved: number; facts: Fact[]; manifests: Manifest[]; blocked: [string, string][]; finished: { ok: boolean; error?: string }[]; claims: number };
function runnerStore(info: Partial<TargetInfo> = {}, jobs = 1) {
  const calls: Calls = { saved: 0, facts: [], manifests: [], blocked: [], finished: [], claims: 0 };
  const seen = new Set<string>();
  let left = jobs;
  let attempts = 0;
  const store: SyncRunnerStore = {
    async claim() { if (left <= 0) return null; left -= 1; attempts += 1; calls.claims += 1; return { jobId: 'job-1', repositoryId: 'repo-1', kind: 'initial', attempts } satisfies Claimed; },
    async target() { return { target: target(), workspaceId: 'ws-1', repositoryStatus: 'active', installationStatus: 'active', ...info }; },
    async saveFacts(_i, _r, facts) { let n = 0; for (const f of facts) if (!seen.has(f.factKey)) { seen.add(f.factKey); calls.facts.push(f); n += 1; } return n; },
    async saveManifest(_r, manifest) { calls.manifests.push(manifest); },
    async saveResult() { calls.saved += 1; },
    async markBlocked(_r, state, _next, note) { calls.blocked.push([state, note]); },
    async finish(_j, _w, result) { calls.finished.push(result); return result.ok ? 'succeeded' : attempts >= 3 ? 'failed' : 'queued'; },
  };
  return { store, calls, again: (n = 1) => { left += n; } };
}
const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();

function deps(store: SyncRunnerStore, routes: Route[]) {
  const gh = fakeGitHub([{ method: 'POST', path: /access_tokens$/, reply: () => json(201, { token: 'ghs_installation', expires_at: new Date(NOW.getTime() + 3600_000).toISOString() }) }, ...routes]);
  const tokens = createInstallationTokenProvider({ appId: '1', privateKeyPem: pem, fetch: gh.fetch, now: () => NOW });
  return { gh, d: { store, tokens, fetch: gh.fetch, now: () => NOW, worker: 'w1', sleep: async () => undefined } };
}

describe('sync runner', () => {
  it('does nothing when there is no job', async () => {
    const { store } = runnerStore({}, 0);
    assert.deepEqual(await runNextSyncJob(deps(store, repoRoutes()).d), { status: 'idle' });
  });
  it('reads with a token narrowed to the approved repository, stores the result, and finishes the job', async () => {
    const r = runnerStore();
    const { d, gh } = deps(r.store, repoRoutes());
    const res = await runNextSyncJob(d);
    assert.equal(res.status, 'done');
    assert.deepEqual(r.calls.finished, [{ ok: true }]);
    assert.equal(r.calls.saved, 1);
    assert.ok(r.calls.facts.length > 10);
    const mint = gh.log.find((x) => x.path.endsWith('/access_tokens'))!;
    assert.deepEqual(JSON.parse(mint.body ?? ''), { repository_ids: [4242] });
    assert.ok(gh.log.filter((x) => x.path.startsWith('/repos/')).every((x) => x.headers.authorization === 'Bearer ghs_installation'));
  });
  it('saves valid opted-in manifests and reports graph-save failures as limited coverage', async () => {
    const r = runnerStore({ target: { ...target(), contentInspection: true } }, 2);
    const { d } = deps(r.store, repoRoutes({ contentInspection: true }));
    const saved = await runNextSyncJob(d);
    assert.equal(saved.status, 'done');
    assert.equal(r.calls.manifests.length, 1);
    assert.ok(r.calls.manifests[0]?.dependencies.every((d) => d.confidence === 'inferred'));

    r.store.saveManifest = async () => { throw new Error('database details are not part of coverage'); };
    const failed = await runNextSyncJob(d);
    assert.equal(failed.status, 'done');
    assert.equal(failed.status === 'done' && failed.coverage.find((x) => x.kind === 'manifest')?.status, 'limited');
    assert.match(failed.status === 'done' ? failed.coverage.find((x) => x.kind === 'manifest')?.detail ?? '' : '', /could not be saved/);
    assert.deepEqual(r.calls.finished, [{ ok: true }, { ok: true }]);
  });
  it('a repeated sync stores nothing new: every fact is idempotent', async () => {
    const r = runnerStore({}, 2);
    const { d } = deps(r.store, repoRoutes());
    const first = await runNextSyncJob(d);
    const second = await runNextSyncJob(d);
    assert.equal(first.status === 'done' && first.newFacts > 0, true);
    assert.equal(second.status === 'done' && second.newFacts, 0);
  });
  it('turns a repository the app can no longer see into a blocked state with a next action, without retry storms', async () => {
    const r = runnerStore();
    const { d } = deps(r.store, []);
    const res = await runNextSyncJob(d);
    assert.equal(res.status, 'blocked');
    assert.equal(r.calls.blocked[0]![0], 'permission-required');
    assert.deepEqual(r.calls.finished.map((f) => f.ok), [true]);
    assert.equal(r.calls.saved, 0);
  });
  it('lets a rate-limited or unavailable provider be retried later, and eventually gives up', async () => {
    const r = runnerStore({}, 3);
    const { d } = deps(r.store, repoRoutes({ rateLimitOn: /^\/repos\/parcelroom\/orders-api$/ }));
    const a = await runNextSyncJob(d);
    assert.deepEqual([a.status, 'retryAt' in a && (a.retryAt ?? 0) > NOW.getTime()], ['retry', true]);
    await runNextSyncJob(d);
    const c = await runNextSyncJob(d);
    assert.equal(c.status, 'failed');
    assert.equal(r.calls.saved, 0);
    assert.ok(r.calls.finished.every((f) => f.ok === false && typeof f.error === 'string'));
  });
  it('skips a repository that was disconnected or whose installation was suspended, reading nothing', async () => {
    for (const info of [{ repositoryStatus: 'disconnected' as const }, { repositoryStatus: 'access-removed' as const }, { installationStatus: 'suspended' as const }, { installationStatus: 'removed' as const }]) {
      const r = runnerStore(info);
      const { d, gh } = deps(r.store, repoRoutes());
      assert.equal((await runNextSyncJob(d)).status, 'skipped');
      assert.equal(gh.log.length, 0, JSON.stringify(info));
    }
  });
});
