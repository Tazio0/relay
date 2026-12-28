import { it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { issueBoard } from '../../src/server/issues.ts';
import type { ServiceDb } from '../../src/server/serviceDb.ts';

const id = '3d7db85a-58c4-4d9a-96a9-d40d43f47251';
const issue = {
  number: 42,
  title: 'Repair',
  updated_at: 'v1',
  state: 'open',
  labels: [{ name: 'other' }],
  assignees: [],
};
const ctx = { name: 'team/app', visibility: 'public', id: 123, version: 1, lead: true };
const input = {
  workspace: id,
  repository: id,
  action: 'issueMove',
  number: 42,
  lane: 'review',
  updated: 'v1',
  from: 'todo',
};
function setup(options: { lead?: boolean; pr?: boolean; revoked?: boolean; labels?: string[] } = {}) {
  const writes: unknown[] = [];
  let calls = 0;
  const db = {
    rpc: async () => ({
      data: { ...ctx, lead: options.revoked ? ++calls === 1 : options.lead !== false },
      error: null,
    }),
  } as unknown as ServiceDb;
  const transport: typeof fetch = async (url, init) => {
    assert.equal(init?.redirect, 'error');
    assert.ok(String(url).startsWith('https://api.github.com/repositories/123'));
    if (init?.body) {
      const body = JSON.parse(String(init.body));
      writes.push(body);
      return Response.json({ ...issue, ...body, labels: (body.labels ?? []).map((name: string) => ({ name })) });
    }
    return Response.json(
      String(url).includes('?')
        ? [issue, { ...issue, pull_request: {} }]
        : String(url).endsWith('/42')
          ? { ...issue, labels: options.labels?.map(name => ({ name })) ?? issue.labels, pull_request: options.pr ? {} : undefined }
          : { id: 123, full_name: 'team/app', visibility: 'public' },
    );
  };
  return {
    writes,
    run: (patch: Record<string, unknown> = {}) => issueBoard(db, id, 'test', { ...input, ...patch }, transport),
  };
}
it('filters pull requests and permits non-leads to read only', async () => {
  const { run, writes } = setup({ lead: false });
  const result = await run({ action: 'issueList' });
  assert.ok('items' in result && result.items.length === 1);
  await assert.rejects(run(), /role/);
  assert.equal(writes.length, 0);
});
it('preserves unrelated labels and closes, reopens and creates on request', async () => {
  const { run, writes } = setup();
  await run();
  await run({ lane: 'done' });
  await run({ action: 'issueCreate', title: ' Fix tests ' });
  assert.deepEqual(writes, [
    { state: 'open', labels: ['other', 'relay:review'] },
    { state: 'closed', labels: ['other'] },
    { title: 'Fix tests' },
  ]);
});
it('refuses stale cards, revoked rights, pull requests and invalid lanes', async () => {
  await assert.rejects(setup().run({ updated: 'v0' }), /moved/);
  await assert.rejects(setup({ revoked: true }).run(), /moved/);
  await assert.rejects(setup({ pr: true }).run(), /selection/);
  await assert.rejects(setup().run({ lane: 'invalid' }), /selection/);
});

const script = readFileSync('public/relay-issues.yml', 'utf8')
  .split("<<'NODE'\n")[1]!
  .split('\n          NODE')[0]!
  .replace(/import .*?;/, '');
async function simulate(branch: string, outcome: string, body: string, existing = 'none', stale = false, manual = false) {
  const repo = { id: 123, full_name: 'team/app', default_branch: 'main' };
  const run = {
    id: 5,
    name: 'CI',
    workflow_id: 8,
    head_repository: repo,
    head_branch: branch,
    head_sha: 'abc',
    run_attempt: 1,
    conclusion: outcome,
    event: 'push',
    head_commit: { message: 'Relay #42' },
  };
  const writes: string[] = [];
  const event = { repository: repo, workflow_run: run, action: 'completed' };
  const fetch = async (url: string, options: { method: string; body?: string }) => {
    const path = url.split('team/app')[1]!;
    if (options.method !== 'GET') writes.push(path + ' ' + options.body);
    const data = path.startsWith('/branches/')
      ? { commit: { sha: stale ? 'old' : 'abc' } }
      : path.startsWith('/actions/runs/')
        ? run
        : path.startsWith('/actions/workflows/')
          ? { workflow_runs: [run] }
          : path.startsWith('/commits/')
            ? body
              ? [
                  {
                    base: { repo, ref: 'main' },
                    head: { repo, sha: 'abc' },
                    state: 'open',
                    merged_at: branch === 'main' ? 'today' : null,
                    merge_commit_sha: 'abc',
                    body,
                  },
                ]
              : []
            : path.startsWith('/issues?')
              ? existing === 'none'
                ? []
                : [
                    {
                      ...issue,
                      number: 7,
                      state: existing,
                      body: '<!-- relay:workflow:8 -->',
                      user: { login: 'github-actions[bot]' },
                    },
                  ]
              : issue;
    return Response.json(manual && path === '/issues/42' ? { ...issue, labels: [{ name: 'Relay:Manual' }] } : data);
  };
  await runInNewContext('(async()=>{' + script + '})()', {
    fetch,
    process: { env: { REQUIRED: 'CI' } },
    readFileSync: () => JSON.stringify(event),
  });
  return writes;
}
it('automation moves explicit work through progress and review; a stale check cannot close it', async () => {
  assert.match((await simulate('topic', 'success', ''))[0]!, /relay:doing/);
  assert.match((await simulate('topic', 'success', 'Relay #42'))[0]!, /relay:review/);
  assert.deepEqual(await simulate('main', 'success', 'Relay #42', 'none', true), []);
  assert.deepEqual(await simulate('main', 'success', 'mentions #42'), []);
  assert.match((await simulate('main', 'success', 'Relay #42'))[0]!, /"closed"/);
});
it('tracks one CI incident, closes it on recovery and reopens on regression', async () => {
  assert.equal((await simulate('main', 'failure', '')).length, 1);
  assert.deepEqual(await simulate('main', 'failure', '', 'open'), []);
  assert.match((await simulate('main', 'success', '', 'open'))[0]!, /"closed"/);
  assert.match((await simulate('main', 'failure', '', 'closed'))[0]!, /"open"/);
  assert.deepEqual(await simulate('main', 'cancelled', ''), []);
});

it('public fallback never sends credentials or allows private reads or writes', async () => {
  const db = (visibility: string) =>
    ({ rpc: async () => ({ data: { ...ctx, visibility }, error: null }) }) as unknown as ServiceDb;
  let calls = 0;
  const read: typeof fetch = async (url, init) => {
    calls++;
    assert.equal(new Headers(init?.headers).has('Authorization'), false);
    return Response.json(
      String(url).includes('?') ? [issue] : { id: 123, full_name: 'team/app', visibility: 'public' },
    );
  };
  const list = { ...input, action: 'issueList' };
  const board = await issueBoard(db('public'), id, '', list, read);
  assert.ok('needsGrant' in board && board.needsGrant);
  await assert.rejects(issueBoard(db('private'), id, '', list, read), /authorize/);
  await assert.rejects(issueBoard(db('public'), id, '', input, read), /authorize/);
  assert.equal(calls, 2);
});

it('respects mixed-case manual controls and keeps unrelated label spelling', async () => {
  assert.deepEqual(await simulate('main', 'success', 'Relay #42', 'none', false, true), []);
  const { run, writes } = setup({ labels: ['Relay:Doing', 'User Feedback'] });
  await run({ from: 'doing', lane: 'review' });
  assert.deepEqual(writes, [{ state: 'open', labels: ['User Feedback', 'relay:review'] }]);
});
