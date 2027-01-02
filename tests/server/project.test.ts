import assert from 'node:assert/strict';
import { it } from 'node:test';
import { diagnose, pipelineJobs, pushEvents, projectTree } from '../../src/server/project.ts';
import { classes, packages, declarations, folders } from '../../src/server/diagrams.ts';
import { inspect } from '../../src/server/inspect.ts';
import { result, type Diagram } from '../../src/domain/project.ts';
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
  assert.ok(folders(data).includes('src/jobs'));
  await assert.rejects(projectTree(opts, head, 'src/../hidden'), /selection/);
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
  const java = declarations(
    'package example;\npublic abstract class Robot implements Actable, Named {\n  private Position position;\n  protected int shields;\n  public void move(Position target) {}\n  public Robot(String name) {}\n}',
    'src/Robot.java',
  );
  assert.equal(java[0]?.kind, 'abstract');
  assert.ok(java[0]?.items.some((item) => item.includes('position')));
  assert.ok(java[0]?.items.some((item) => item.includes('move')));
  assert.ok((java[0] as { implemented?: string[] }).implemented?.includes('Actable'));
  const enumTypes = declarations(
    'public enum Direction { NORTH, EAST, SOUTH, WEST }',
    'src/Direction.java',
  );
  assert.equal(enumTypes[0]?.kind, 'enum');
  assert.deepEqual(enumTypes[0]?.items, ['NORTH', 'EAST', 'SOUTH', 'WEST']);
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

it('distinguishes cancelled and skipped CI from passed, running and failed checks', () => {
  assert.deepEqual(
    ['canceled', 'cancelled', 'skipped', 'success', 'in_progress', 'failure', 'stale', 'error', 'timed_out'].map(
      result,
    ),
    ['cancelled', 'cancelled', 'skipped', 'pass', 'running', 'fail', 'fail', 'fail', 'fail'],
  );
});

it('learns individual preferences on unseen fixes while still requiring a matching problem', () => {
  const task: Card = {
    id: 'new',
    version: 1,
    lane: 'doing',
    title: 'Queue timeout',
    detail: '',
    assignee: 'a',
    creator: 'a',
    priority: 'normal',
    updated_at: '',
    resolution: '',
  };
  function solved(id: string, title: string, resolution: string, assignee: string): Card {
    return { ...task, id, title, assignee, resolution, lane: 'done' };
  }
  const cards = [
    solved('first', task.title, 'Remove stale records', 'peer'),
    solved('second', task.title, 'Use exponential backoff', 'peer'),
    solved('own', 'Upstream outage', 'Configure exponential backoff', 'a'),
    solved('other', 'Database latency', 'Delete stale records', 'b'),
  ];
  const mine = train(cards, [], 'a');
  const theirs = train(cards, [], 'b');
  assert.equal(mine(task)[0]?.source.id, 'second');
  assert.equal(theirs({ ...task, assignee: 'b' })[0]?.source.id, 'first');
  assert.deepEqual(mine({ ...task, title: 'Stylesheet rendering' }), []);
  const feedback = [{ card_id: 'earlier', source_id: 'own', helpful: true }];
  assert.equal(train(cards, feedback, 'c')({ ...task, assignee: 'c' })[0]?.source.id, 'second');
  assert.equal(train(cards, [], 'c')({ ...task, assignee: 'c' })[0]?.source.id, 'first');
});

it('uses only the Git tree by default, requires inspection for every source view and never returns raw code', async () => {
  const id = '22222222-2222-4222-8222-222222222222';
  const body = { workspace: id, repository: id, action: 'explore', branch };
  let allowed = false;
  let reads = 0;
  let blobs = 0;
  const db = {
    rpc: async () => ({ data: { id: repo.id, visibility: repo.visibility, name: repo.name, version: 1, content_inspection: allowed }, error: null }),
  } as unknown as ServiceDb;
  const files = [
    ['src/entry.ts', "import {x} from './lib/orders';\nconst internal = 'fixture-only-value';"],
    ['src/lib/orders.ts', 'export class Orders {}'],
    ['schema.sql', "create table account(id uuid); create table invoice (id uuid, owner uuid references account(id), note text default 'fixture-only-value');"],
    ...Array.from({length:24}, (_,i) => ['more/file' + i + '.ts','export class Item' + i + ' {}']),
  ];
  const sha = (i: number) => (i + 1).toString(16).padStart(40,'0');
  const provider: Read = async path => {
    reads++;
    if (path === '/repos/' + repo.name) return {id:repo.id,full_name:repo.name,visibility:'private',default_branch:branch};
    if (path.includes('/git/trees/')) return {tree:files.map(([name], i) => ({path:name,sha:sha(i),type:'blob',size:200}))};
    if (path.includes('/git/blobs/')) {
      blobs++;
      const index = files.findIndex((_, i) => path.endsWith('/' + sha(i)));
      return { encoding:'base64', content:Buffer.from(files[index]![1]!).toString('base64') };
    }
    return read(path);
  };
  function isDrawing(value: unknown): value is {head: string; diagram: Diagram} {
    if (!value || typeof value !== 'object' || !('head' in value) || typeof value.head !== 'string' ||
        !('diagram' in value) || !value.diagram || typeof value.diagram !== 'object') return false;
    const drawing = value.diagram;
    return 'nodes' in drawing && Array.isArray(drawing.nodes) && 'edges' in drawing && Array.isArray(drawing.edges)
      && 'title' in drawing && typeof drawing.title === 'string' && 'note' in drawing && typeof drawing.note === 'string';
  }
  const view = async (section: string) => {
    const d = await inspect(db,'lead','github',provider,{...body,section});
    assert.ok(isDrawing(d), 'Expected a diagram and revision');
    assert.equal(d.head, head);
    assert.doesNotMatch(JSON.stringify(d), /fixture-only-value/);
    return d.diagram;
  };
  for (const section of ['classes','database','modules']) await assert.rejects(view(section), /access/);
  assert.equal(reads,0);
  assert.ok((await view('packages')).edges.some(e=>e.to==='src/lib'));
  assert.equal(blobs,0);
  allowed = true;
  assert.deepEqual((await view('modules')).edges, [{from:'src/entry.ts',to:'src/lib/orders.ts',kind:'imports'}]);
  assert.equal(blobs,18);
  assert.deepEqual((await view('database')).edges,[{from:'invoice',to:'account',kind:'references'}]);
  assert.equal(blobs,19);
  assert.ok((await view('classes')).nodes.some(n=>n.name==='Orders'));
  assert.equal(blobs,37);
  const interrupted: Read = async path => {
    if (path.includes('/git/blobs/')) allowed = false;
    return provider(path);
  };
  await assert.rejects(inspect(db,'lead','github',interrupted,{...body,section:'modules'}),/role/);
  assert.equal(blobs,40);
});
