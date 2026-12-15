import assert from 'node:assert/strict';
import { it } from 'node:test';
import { createHash } from 'node:crypto';
import { defaultPolicy, assess, type Observation } from '../../src/domain/branch.ts';
import { observe } from '../../src/server/branchEvidence.ts';
import { details } from '../../src/server/inspect.ts';
import { finishGrant, startGrant } from '../../src/server/providerAuth.ts';
import { providerReader, RateLimit, type Read } from '../../src/server/providerRepos.ts';

const head = 'd'.repeat(40);
const repo = { id: 7, name: 'team/core', branch: 'main', visibility: 'private' as const };
const result = (e: Observation) =>
  assess(
    {
      repository_id: 'r',
      branch: 'main',
      version: 1,
      observed_at: new Date().toISOString(),
      policy: defaultPolicy,
      evidence: e,
    },
    Date.now(),
  );
function github(extra: Record<string, unknown> = {}, override?: Read): Read {
  return async (path, graph) => {
    const reply = await override?.(path, graph);
    if (reply !== undefined) return reply;
    if (path.includes('/actions/runs?')) return { total_count: 0, workflow_runs: [] };
    if (path.includes('/rules/'))
      return [
        {
          type: 'required_status_checks',
          parameters: { required_status_checks: [{ context: 'build', integration_id: 18 }] },
        },
      ];
    if (path.includes('/branches/'))
      return {
        name: 'main',
        commit: { sha: head },
        protected: true,
        protection: { required_status_checks: { checks: [], contexts: [] } },
      };
    if (path.includes('/check-runs'))
      return {
        total_count: 1,
        check_runs: [
          { id: 45, name: 'build', head_sha: head, status: 'completed', conclusion: 'success', app: { id: 18 } },
        ],
      };
    if (path.includes('/status?')) return { sha: head, total_count: 0, statuses: [] };
    if (path.includes('/issues?')) return [];
    if (path.includes('/pulls?')) return [{ number: 3, head: { sha: head, repo: { id: 7 } } }];
    if (path === '/graphql' && graph?.variables.id === 3)
      return {
        data: {
          repository: {
            databaseId: 7,
            pullRequest: {
              state: 'OPEN',
              headRefOid: head,
              isDraft: false,
              mergeable: 'MERGEABLE',
              mergeStateStatus: 'CLEAN',
              reviewDecision: 'APPROVED',
              reviewThreads: { pageInfo: { hasNextPage: false }, nodes: [{ isResolved: true }] },
              ...extra,
            },
          },
        },
      };
    throw new Error('unexpected path');
  };
}
const checkGithub = async (read: Read) => result(await observe('github', repo, 'main', defaultPolicy, read));
it('matches protected branch app checks, approved requests, conflicts and threads', async () => {
  assert.equal((await checkGithub(github())).state, 'Ready');
  for (const extra of [
    { mergeable: 'CONFLICTING' },
    { reviewDecision: 'CHANGES_REQUESTED' },
    { reviewThreads: { pageInfo: { hasNextPage: false }, nodes: [{ isResolved: false }] } },
  ])
    assert.equal((await checkGithub(github(extra))).state, 'Not ready');
  assert.equal((await checkGithub(github({ reviewDecision: 'REVIEW_REQUIRED' }))).state, 'In progress');
  for (const extra of [
    { headRefOid: 'b'.repeat(40) },
    { mergeable: 'UNKNOWN' },
    { reviewThreads: { pageInfo: { hasNextPage: true }, nodes: [] } },
  ])
    assert.equal((await checkGithub(github(extra))).state, 'Unknown');
});
it('a moved head, failed authorization, truncated checks or bad status do not produce readiness', async () => {
  let count = 0;
  await assert.rejects(
    checkGithub(
      github({}, async (p) =>
        p.endsWith('/branches/main') && ++count > 1
          ? { name: 'main', commit: { sha: 'b'.repeat(40) }, protected: true }
          : undefined,
      ),
    ),
    /moved/,
  );
  await assert.rejects(
    checkGithub(
      github({}, async (p) => {
        if (p.includes('issues')) throw new Error('authorize');
      }),
    ),
    /authorize/,
  );
  const pending = github({}, async (p) =>
    p.includes('/actions/runs?')
      ? {
          total_count: 1,
          workflow_runs: [{ name: 'CI', id: 1, head_branch: 'main', head_sha: head, status: 'queued' }],
        }
      : undefined,
  );
  assert.equal((await checkGithub(pending)).state, 'In progress');
  for (const part of ['/rules/', '/status?', '/issues?', '/check-runs', '/pulls?'])
    assert.equal(
      (await checkGithub(github({}, async (p) => (p.includes(part) ? { total_count: 1, check_runs: [] } : undefined))))
        .state,
      'Unknown',
    );
});
it('GitLab uses SHA and ref scoped pipelines, reviews and blocking issues', async () => {
  const run = async (status: string, extra: Record<string, unknown> = {}, block = false) => {
    const read: Read = async (path) => {
      if (path.includes('/repository/branches/')) return { name: 'main', protected: true, commit: { id: head } };
      if (path.includes('/pipelines?')) {
        assert.ok(path.includes('sha=' + head + '&ref=main'));
        return [{ id: 1, status, source: 'push', sha: head, ref: 'main' }];
      }
      if (path.includes('/issues?')) return block ? [{ iid: 20, state: 'opened' }] : [];
      if (path.includes('/merge_requests?')) return [{ iid: 3, source_project_id: 7, sha: head }];
      if (path.includes('/discussions?')) return [{ notes: [{ resolvable: true, resolved: extra.resolved ?? true }] }];
      if (path.endsWith('/approvals')) return { approved: true, approved_by: [{ user: { id: 1 } }] };
      return {
        iid: 3,
        sha: head,
        state: 'opened',
        detailed_merge_status: 'mergeable',
        draft: false,
        has_conflicts: false,
        blocking_discussions_resolved: true,
        ...extra,
      };
    };
    return result(await observe('gitlab', repo, 'main', { ...defaultPolicy, requireReview: true }, read)).state;
  };
  assert.equal(await run('success'), 'Ready');
  assert.equal(await run('failed'), 'Not ready');
  assert.equal(await run('running'), 'In progress');
  assert.equal(await run('success', { blocking_discussions_resolved: false }), 'Not ready');
  assert.equal(await run('success', { resolved: false }), 'Not ready');
  assert.equal(await run('success', { has_conflicts: true }), 'Not ready');
  assert.equal(await run('success', {}, true), 'Not ready');
  assert.equal(await run('skipped'), 'Unknown');
});
it('paginates nested branches and projects only display fields', async () => {
  const data = await details(
    'gitlab',
    repo,
    async (p) => {
      assert.ok(p.endsWith('/repository/branches?per_page=25&page=2'));
      return Array.from({ length: 25 }, (_, i) => ({ name: 'a/b' + i, secret: 'omit' }));
    },
    'branches',
    2,
    'main',
  );
  assert.equal(data.more, true);
  assert.ok(!JSON.stringify(data).includes('omit'));
  await assert.rejects(details('github', repo, github(), 'commits', 1, '../x'), /selection/);
});
it('revalidates a bounded cache per grant and workspace and respects server cooldown', async () => {
  let calls = 0;
  const transport: typeof fetch = async (_url, init) => {
    calls++;
    if (calls === 1) return Response.json({ id: 7 }, { headers: { etag: '"v1"' } });
    if (calls === 2) {
      assert.equal(new Headers(init?.headers).get('if-none-match'), '"v1"');
      return new Response(null, { status: 304 });
    }
    assert.ok(!new Headers(init?.headers).has('if-none-match'));
    return new Response(null, { status: 403, headers: { 'x-ratelimit-remaining': '0', 'retry-after': '15' } });
  };
  const read = providerReader('github', 'cache-only', transport, 'ws1');
  await read('/repos/team/core');
  assert.deepEqual(await read('/repos/team/core'), { id: 7 });
  await assert.rejects(providerReader('github', 'cache-only', transport, 'ws2')('/repos/team/core'), RateLimit);
  await assert.rejects(read('/repos/team/core'), RateLimit);
  assert.equal(calls, 3);
});
it('bounds transient retries and fails closed on network or parsing errors', async () => {
  let calls = 0;
  const read = providerReader('gitlab', 'retry', async () => {
    if (++calls < 3) throw new Error('offline');
    return Response.json([]);
  });
  await assert.rejects(read('//another.example/'), /provider-path/);
  assert.deepEqual(await read('/projects'), []);
  assert.equal(calls, 3);
  await assert.rejects(providerReader('github', 'invalid', async () => new Response('invalid'))('/test'), SyntaxError);
});
it('GitHub consent verifies the PKCE challenge and rejects ambiguous callback state', async () => {
  const ctx = {
    user: 'a',
    origin: 'https://relay.example',
    provider: 'github' as const,
    config: { key: 'k'.repeat(40), clientId: 'app', clientSecret: 'test' },
  };
  const flow = startGrant(ctx, undefined);
  const query = new URL(flow.url).searchParams;
  const state = query.get('state');
  const req = (extra = '') =>
    new Request(ctx.origin + '/api/providers/github?code=test&state=' + state + extra, {
      headers: { cookie: flow.cookie.split(';')[0]! },
    });
  let valid = false;
  const exchange: typeof fetch = async (_url, init) => {
    const verifier = (init?.body as URLSearchParams).get('code_verifier')!;
    valid = createHash('sha256').update(verifier).digest('base64url') === query.get('code_challenge');
    return Response.json({ access_token: 'test', expires_in: 30 });
  };
  await finishGrant(req('&state=extra'), ctx, exchange);
  assert.equal(valid, false);
  const response = await finishGrant(req(), ctx, exchange);
  assert.equal(valid, true);
  assert.match(response.headers.get('location')!, /consent=failed/);
});
