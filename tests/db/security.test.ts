import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { dbUnavailableReason, startDb, type Db } from './harness.ts';

describe('security boundaries', { skip: dbUnavailableReason() ?? false }, () => {
  let db: Db;
  before(async () => { db = await startDb(); });
  after(async () => { await db?.stop(); });
  const user = (uid: string, sql: string, params: unknown[] = []) =>
    db.as({ role: 'authenticated', uid }, q => q(sql, params));

  it('serializes workers, separates actions and refuses public quota writes', async () => {
    const sql = 'select public.take_request_slot($1,$2) as retry';
    const subject = 'a'.repeat(64);
    const slot = (action: string) => db.as({ role: 'service_role' }, async q => (await q(sql, [subject, action])).rows[0].retry);
    for (const role of ['anon','authenticated'] as const) {
      await assert.rejects(db.as({ role, uid: 'one' }, q => q(sql, [subject, 'sync'])), { code: '42501' });
    }
    await assert.rejects(slot('unknown'), { code: '22023' });
    for (const [action, count] of Object.entries({ sync: 10, assistant: 10, registration: 5, reset: 3, login: 5 })) {
      const results = await Promise.all(Array.from({ length: count + 4 }, () => slot(action)));
      assert.equal(results.filter(n => n === 0).length, count);
      assert.equal(results.filter(n => n > 0).length, 4);
    }
    await db.admin("update private.request_windows set hits = array[now()-interval '61 seconds'] where operation = 'sync'");
    assert.equal(await slot('sync'), 0);
  });

  it('requires verified email and a server MFA check in addition to an owner role', async () => {
    const uid = 'restricted';
    const ws = (await user(uid, "select public.create_workspace('Private', 'Owner') as id")).rows[0].id;
    const issue = (verified: boolean) => db.as({ role: 'authenticated', uid, verified, mfa: false },
      q => q("select * from public.create_join_link($1,'viewer',1,1)", [ws]));
    await assert.rejects(user(uid, 'select public.confirm_admin_security($1,true)', [uid]), { code: '42501' });
    await assert.rejects(issue(false), /Verify your email/);
    await db.admin("update private.admin_checks set valid_until=now()-interval '1 second' where account_id=$1", [uid]);
    await assert.rejects(issue(true), /two-step verification/);
    await db.as({ role: 'service_role' }, q => q('select public.confirm_admin_security($1,true)', [uid]));
    await issue(true);
  });

  it('limits history to the right account and excludes identifiers and session material', async () => {
    const query = "select * from public.account_sign_ins($1,$2,now(),'Firefox',null)";
    const record = (userId: string, digest: string) => db.as({ role: 'service_role' }, async q =>
      (await q(query, [userId, digest])).rows);
    await assert.rejects(user('owner', query, ['someone', 'abc']), { code: '42501' });
    await record('first', 'first-login');
    await record('second', 'second-login');
    await record('first', 'first-login');
    const history = await record('first', 'third-login');
    assert.equal(history.length, 2);
    assert.ok(history[0].current_browser);
    assert.ok(!history[1].current_browser);
    assert.deepEqual(Object.keys(history[0]).sort(), ['browser','current_browser','started_at']);
  });

  it('counts invitations across workspaces and keeps separate owners independent', async () => {
    const newWorkspace = async (uid: string) => (await user(uid, "select public.create_workspace('Team', 'Owner') as id")).rows[0].id;
    const first = await newWorkspace('one');
    const second = await newWorkspace('one');
    const third = await newWorkspace('two');
    const issue = (uid: string, workspace: string) => user(uid, "select * from public.create_join_link($1,'viewer',1,1)", [workspace]);
    for (let i = 0; i < 10; i++) await issue('one', i % 2 ? first : second);
    await assert.rejects(issue('one', second), /ten invitations/);
    await issue('two', third);
  });
});
