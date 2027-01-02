import assert from 'node:assert/strict';
import { it } from 'node:test';
import { dbUnavailableReason, startDb } from './harness.ts';

const options = { skip: dbUnavailableReason() ?? false };

async function setup() {
  const db = await startDb();
  const query = async (uid: string, sql: string, ...args: unknown[]) =>
    (await db.as({ role: 'authenticated', uid }, (q) => q(sql, args))).rows[0];
  const ws = (await query('alice', "select public.create_workspace('Team','Alice') as id")).id;
  const invite = async (uid = 'alice', count = 5) =>
    (await query(uid, "select token from public.create_join_link($1,'contributor',24,$2)", ws, count)).token;
  const join = (uid: string, token: string) => query(uid, 'select public.redeem_join_link($1,$2)', token, uid);
  const change = (uid: string, user: string, role: string) =>
    query(uid, 'select public.set_member_access($1,$2,$3,false,true)', ws, user, role);
  const key = async (uid: string) => (await query(uid, 'select public.workspace_snapshot_key($1) as stamp', ws)).stamp;
  const remove = (uid: string, user: string) => query(uid, 'select public.remove_member($1,$2)', ws, user);
  return { db, ws, query, invite, join, change, key, remove };
}

it('removal invalidates earlier invitations for that person, including ones they never used', options, async () => {
  const { db, invite, join, remove, query, ws } = await setup();
  try {
    const first = await invite(),
      second = await invite();
    await join('bob', first);
    await remove('alice', 'bob');
    for (const link of [first, second]) await assert.rejects(join('bob', link), /join link is not valid/);
    await join('charlie', first);
    const fresh = await invite();
    await join('bob', fresh);
    await assert.rejects(query('alice', "select public.remove_member_if_current($1,'bob',1)", ws), { code: '40001' });
    assert.equal((await query('bob', 'select count(*) as n from public.memberships where workspace_id=$1', ws)).n, '3');
  } finally {
    await db.stop();
  }
});

it(
  'one remaining use admits only one person, and retrying never changes their role or consumes a second use',
  options,
  async () => {
    const { db, invite, join, change, query } = await setup();
    try {
      const link = await invite('alice', 1);
      const results = await Promise.allSettled(['bob', 'charlie'].map((uid) => join(uid, link)));
      assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
      const winner = results[0]?.status === 'fulfilled' ? 'bob' : 'charlie';
      await change('alice', winner, 'viewer');
      await join(winner, link);
      assert.equal((await query('alice', 'select use_count from public.join_links')).use_count, 1);
      assert.equal(
        (await query('alice', 'select role from public.memberships where user_id=$1', winner)).role,
        'viewer',
      );
    } finally {
      await db.stop();
    }
  },
);

it(
  'owners see invite updates in the poll key, and former owners lose their outstanding invitations',
  options,
  async () => {
    const { db, invite, join, change, key, remove } = await setup();
    try {
      await join('bob', await invite());
      const before = await key('alice'),
        peer = await key('bob');
      const first = await invite();
      assert.notEqual(await key('alice'), before);
      assert.equal(await key('bob'), peer);
      const created = await key('alice');
      await join('charlie', first);
      assert.notEqual(await key('alice'), created);
      await change('alice', 'bob', 'owner');
      const link = await invite('bob');
      await change('alice', 'bob', 'viewer');
      await assert.rejects(join('dora', link), /join link is not valid/);
      await assert.rejects(invite('bob'), { code: '42501' });
      await change('alice', 'bob', 'owner');
      const newer = await invite('bob');
      await remove('alice', 'bob');
      await assert.rejects(join('dora', newer), /join link is not valid/);
    } finally {
      await db.stop();
    }
  },
);

it('a stale confirmation cannot remove a member after their role changed', options, async () => {
  const { db, invite, join, change, query, ws } = await setup();
  try {
    await join('bob', await invite());
    await change('alice', 'bob', 'lead');
    const remove = (v: number) => query('alice', "select public.remove_member_if_current($1,'bob',$2)", ws, v);
    await assert.rejects(remove(1), { code: '40001' });
    await remove(2);
    assert.equal(await query('alice', "select 1 from public.memberships where user_id='bob'"), undefined);
  } finally {
    await db.stop();
  }
});

it('two owners acting concurrently cannot remove each other and strand the team', options, async () => {
  const { db, invite, join, change, remove } = await setup();
  try {
    await join('bob', await invite());
    await change('alice', 'bob', 'owner');
    const result = await Promise.allSettled([remove('alice', 'bob'), remove('bob', 'alice')]);
    assert.equal(result.filter((r) => r.status === 'fulfilled').length, 1);
    assert.equal((await db.admin("select 1 from public.memberships where role='owner'")).rowCount, 1);
  } finally {
    await db.stop();
  }
});

it(
  'demotion and removal release active work, keep completed history and prevent invalid reassignment',
  options,
  async () => {
    const { db, ws, invite, join, change, remove, query } = await setup();
    try {
      await join('bob', await invite());
      const release = (
        await db.admin("insert into public.releases(workspace_id,name) values ($1,'Team release') returning id", [ws])
      ).rows[0].id;
      const plan = (
        await db.admin(
          "insert into public.recovery_plans(workspace_id,release_id,strategy_id,analysis_key,status,approved_by,approved_at) values ($1,$2,'verify','test','approved','alice',now()) returning id",
          [ws, release],
        )
      ).rows[0].id;
      await db.admin(
        "insert into public.plan_tasks(workspace_id,plan_id,key,title,owner_user_id,status) values ($1,$2,'a','Active','bob','doing'),($1,$2,'b','Done','bob','done'),($1,$2,'c','Proposed before joining','nonmember','todo')",
        [ws, plan],
      );
      const assignee = async (key: string) =>
        (await query('alice', 'select owner_user_id from public.plan_tasks where key=$1', key)).owner_user_id;
      const assign = () => query('alice', "update public.plan_tasks set owner_user_id='bob' where key='a'");
      assert.equal(await assignee('c'), null);
      await change('alice', 'bob', 'viewer');
      assert.equal(await assignee('a'), null);
      await assert.rejects(assign(), /Choose a current contributor/);
      await change('alice', 'bob', 'contributor');
      await assign();
      assert.equal(await assignee('a'), 'bob');
      await remove('alice', 'bob');
      assert.equal(await assignee('a'), null);
      assert.equal(await assignee('b'), 'bob');
      await assert.rejects(assign(), /Choose a current contributor/);
    } finally {
      await db.stop();
    }
  },
);

it('two owners editing the same permission version cannot silently overwrite each other', options, async () => {
  const { db, ws, invite, join, change, query } = await setup();
  try {
    await join('bob', await invite());
    await join('carla', await invite());
    await change('alice', 'carla', 'owner');
    const read = () =>
      query('alice', "select version,role,can_connect_repos from public.memberships where user_id='bob'");
    const before = await read();
    const update = (owner: string, role: string) =>
      query(owner, "select public.save_member_access($1,'bob',$2,$3,true,true,'{}'::uuid[])", ws, before.version, role);
    const results = await Promise.allSettled([update('alice', 'viewer'), update('carla', 'lead')]);
    const winners = results.filter((r) => r.status === 'fulfilled');
    assert.equal(winners.length, 1);
    const stale = results.find((r) => r.status === 'rejected');
    assert.ok(stale && stale.status === 'rejected');
    assert.equal(stale.reason.code, '40001');
    const after = await read();
    assert.equal(after.role, results[0]?.status === 'fulfilled' ? 'viewer' : 'lead');
    assert.equal(after.can_connect_repos, after.role === 'lead');
    assert.ok(after.version > before.version);
  } finally {
    await db.stop();
  }
});

it('a burst of 120 join attempts admits exactly 100 people and isolates their concurrent chat', options, async () => {
  const { db, invite, join, query, ws, key, remove } = await setup();
  try {
    const token = await invite('alice', 100);
    const users = Array.from({ length: 120 }, (_, i) => 'teammate-' + i);
    const results = await Promise.allSettled(users.map(user => join(user, token)));
    const admitted = users.filter((_, i) => results[i]?.status === 'fulfilled');
    assert.equal(admitted.length, 100);
    for (const result of results) {
      if (result.status === 'rejected') assert.match(result.reason.message, /join link is not valid/i);
    }
    await Promise.all(admitted.map(user => join(user, token)));
    assert.equal((await query('alice', 'select use_count from public.join_links where workspace_id=$1', ws)).use_count, 100);
    assert.equal((await query('alice', 'select count(*)::integer as n from public.memberships where workspace_id=$1', ws)).n, 101);
    const writes = await Promise.all(admitted.map(user =>
      query(user, 'select public.send_team_message($1,$2,null) as id', ws, 'Hello from ' + user)));
    assert.equal(new Set(writes.map(w => w.id)).size, 100);
    const reads = await Promise.all(admitted.map(async user => {
      assert.ok(await key(user));
      return (await query(user, 'select count(*)::integer as n from public.team_messages where workspace_id=$1', ws)).n;
    }));
    assert.ok(reads.every(n => n === 100));
    const excluded = users.filter(u => !admitted.includes(u));
    await remove('alice', admitted[0]!);
    await Promise.all([...excluded, admitted[0]!].map(async user => {
      const count = await query(user, 'select count(*)::integer as n from public.team_messages where workspace_id=$1', ws);
      assert.equal(count.n, 0);
      await assert.rejects(query(user, "select public.send_team_message($1,'Hello',null)", ws));
    }));
  } finally {
    await db.stop();
  }
});
