import assert from 'node:assert/strict';
import { it } from 'node:test';
import { diagnose, pipelineJobs, pushEvents, projectTree } from '../../src/server/project.ts';
import { classes, packages, declarations } from '../../src/server/diagrams.ts';
import { inspect } from '../../src/server/inspect.ts';
import { train, type Card } from '../../src/domain/suggestions.ts';
import type { ServiceDb } from '../../src/server/serviceDb.ts';
import type { Read } from '../../src/server/providerRepos.ts';

const head = 'f'.repeat(40),
  before = 'c'.repeat(40);
const repo = { id: 9, branch: 'feat/queue', visibility: 'private' as const, name: 'team/app' };
const branch = repo.branch;
const tree = ['README.md', 'src/jobs/queue.ts', '.github/workflows/test.yml', 'tests/queue.test.ts'].map(
  (path) => ({ type: 'blob', sha: head, path }),
);
const read: Read = async (path) => {
  if (path.includes('/branches/')) return { name: branch, commit: { sha: head }, protected: true };
  if (path.includes('/git/trees/')) return { tree };
  if (path.includes('actions/runs?'))
    return {
      workflow_runs: [
        { id: 35, name: 'Tests', workflow_id: 10, head_sha: before, head_branch: branch, conclusion: 'success' },
        { id: 32, name: 'Tests', workflow_id: 10, head_sha: head, head_branch: branch, conclusion: 'failure' },
        { id: 31, name: 'Tests', workflow_id: 10, head_sha: head, head_branch: branch, conclusion: 'success' },
      ],
    };
  throw Error('unexpected');
};
const opts = { provider: 'github' as const, branch, repo, read };
it('initial scan checks the exact SHA, newest run and conventions without reading file bodies', async () => {
  const d = await diagnose(opts);
  assert.equal(d.head, head);
  assert.deepEqual(
    d.checks.map((c) => c.state),
    ['pass', 'pass', 'pass', 'pass', 'pass', 'fail', 'fail'],
  );
  assert.equal(d.checks.at(-1)?.detail, '#32 · failure');
  const limited = await diagnose({
    ...opts,
    read: async (path) => (path.includes('trees') ? { truncated: true, tree: [] } : read(path)),
  });
  assert.equal(limited.checks[2]!.state, 'unknown');
});
it('draws folders from metadata and types from bounded source without returning source literals', async () => {
  const data = await projectTree(opts, head);
  const d = packages(data, '');
  assert.ok(d.edges.find((e) => e.to === 'src/jobs' && e.from === 'src'));
  const code =
    'class Parent {\n  public check() {}\n}\nclass Child extends Parent {\n  private value = "not-for-clients";\n}';
  const c = await classes(data, 'src', 'github', repo, async () => ({
    content: Buffer.from(code).toString('base64'),
    encoding: 'base64',
  }));
  assert.equal(c.edges[0]?.kind, 'extends');
  assert.ok(!JSON.stringify(c).includes('not-for-clients'));
  assert.ok(c.nodes[0]?.items.includes('check()'));
  assert.equal(declarations('class Queue(Worker):\n    def take(self):', 'src/worker.py')[0]?.parent, 'Worker');
});
it('denies class reading without opt in and checks membership again before returning details', async () => {
  const ws = '11111111-1111-4111-8111-111111111111';
  const body = { workspace: ws, repository: ws, action: 'explore', section: 'classes', branch };
  let calls = 0;
  const db = {
    rpc: async () => ({
      data: ++calls === 1 ? { id: 9, visibility: 'private', name: 'team/app', content_inspection: false } : null,
      error: null,
    }),
  } as unknown as ServiceDb;
  let reads = 0;
  const fake: Read = async (path) => {
    reads++;
    return path.includes('/branches?')
      ? [{ name: 'feat/queue' }]
      : { id: 9, visibility: 'private', full_name: repo.name };
  };
  await assert.rejects(inspect(db, 'owner', 'github', fake, body), /access/);
  assert.equal(reads, 0);
  calls = 0;
  await assert.rejects(inspect(db, 'owner', 'github', fake, { ...body, section: 'branches' }), /role/);
  assert.equal(calls, 2);
});
it('loads the actual jobs and step outcomes and refuses cross-branch or mismatched revisions', async () => {
  const lookup: Read = async (path) =>
    path.endsWith('/runs/11')
      ? { id: 11, head_branch: branch, head_sha: head, run_attempt: 2 }
      : {
          jobs: [
            {
              name: 'Check',
              id: 10,
              run_id: 11,
              head_sha: head,
              conclusion: 'failure',
              steps: [
                { name: 'Build', conclusion: 'success' },
                { name: 'Test', conclusion: 'failure' },
              ],
            },
          ],
        };
  const data = await pipelineJobs({ ...opts, read: lookup }, 11, 1);
  assert.deepEqual(
    data.jobs[0]!.steps.map((s) => s.state),
    ['pass', 'fail'],
  );
  await assert.rejects(pipelineJobs({ ...opts, read: lookup, branch: 'main' }, 11, 1), /selection/);
  const gitlab: Read = async (path) =>
    path.includes('/jobs?')
      ? [{ name: 'Lint', id: 9, stage: 'test', pipeline: { id: 10 }, commit: { id: head }, status: 'running' }]
      : { sha: head, id: 10, ref: branch };
  const gl = await pipelineJobs({ ...opts, provider: 'gitlab', read: gitlab }, 10, 1);
  assert.equal(gl.jobs[0]?.state, 'running');
  await assert.rejects(
    pipelineJobs(
      {
        ...opts,
        read: async (p) =>
          p.endsWith('/runs/11') ? lookup(p) : { jobs: [{ id: 1, run_id: 11, head_sha: before }] },
      },
      11,
      1,
    ),
    /provider-format/,
  );
});
it('matches push actors by exact ref, independently of commit authors', async () => {
  const event = {
    type: 'PushEvent',
    actor: { login: 'pusher' },
    payload: {
      ref: 'refs/heads/' + branch,
      head,
      before,
      commits: [{ author: { name: 'author' }, message: 'Queue ordering' }],
    },
  };
  const gh = await pushEvents(
    { ...opts, read: async () => [event, { ...event, payload: { ref: 'refs/heads/other' } }] },
    1,
  );
  assert.equal(gh.items.length, 1);
  assert.equal(gh.items[0]!.title, 'pusher · pushed ' + branch);
  assert.ok(gh.items[0]!.path.includes(before + '...' + head));
  const gl = await pushEvents(
    {
      ...opts,
      provider: 'gitlab',
      read: async () => [
        {
          author_username: 'sam',
          push_data: { ref_type: 'branch', ref: branch, commit_to: head, commit_from: before },
        },
      ],
    },
    1,
  );
  assert.match(gl.items[0]!.title, /sam/);
});
it('learns from solved cards, keeps feedback personal and abstains for unrelated work', () => {
  const card: Card = {
    title: 'Checkout cache invalidation',
    id: 'task',
    assignee: 'u',
    detail: '',
    updated_at: '',
    lane: 'doing',
    priority: 'normal',
    resolution: '',
    creator: 'u',
    version: 1,
  };
  const source = { ...card, id: 'source', assignee: 'v', lane: 'done' as const, resolution: 'Clear stale keys' };
  const other = { ...source, id: 'other', resolution: 'Check invalidation' };
  assert.deepEqual(train([], [], 'u')(card), []);
  assert.deepEqual(train([source], [], 'v')(card), []);
  assert.deepEqual(train([source], [], 'u')({ ...card, title: 'Timezone parsing' }), []);
  const recommend = train([source, other], [{ card_id: 'earlier', source_id: 'other', helpful: true }], 'u');
  assert.equal(recommend(card)[0]?.source.id, 'other');
  assert.deepEqual(train([source], [{ card_id: 'task', source_id: 'source', helpful: false }], 'u')(card), []);
});
