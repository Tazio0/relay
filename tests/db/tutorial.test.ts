import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { dbUnavailableReason, startDb, type Db } from './harness.ts';
import { createLiveApi } from '../../src/live/api.ts';
import { pgDataClient } from '../live/pgClient.ts';

describe('account tutorial', { skip: dbUnavailableReason() ?? false }, () => {
  let db: Db;
  const who = (uid: string) => ({ role: 'authenticated' as const, uid });
  const client = (uid: string) => createLiveApi(pgDataClient(db, who(uid)));
  before(async () => { db = await startDb(); });
  after(async () => { await db?.stop(); });
  it('persists completion across devices without exposing another user’s decision', async () => {
    assert.deepEqual(await client('a').tutorialSeen('a'), { ok: true, data: false });
    for (const choice of ['completed', 'skipped'] as const) assert.ok((await client('a').finishTutorial(choice)).ok);
    assert.deepEqual(await client('a').tutorialSeen('a'), { ok: true, data: true });
    assert.deepEqual(await client('b').tutorialSeen('a'), { ok: true, data: false });
    assert.ok((await client('b').finishTutorial('skipped')).ok);
    const { rows } = await db.admin('select user_id, outcome from public.tutorial_progress order by user_id');
    assert.deepEqual(rows, [{ user_id: 'a', outcome: 'completed' }, { user_id: 'b', outcome: 'skipped' }]);
  });
  it('rejects anonymous access, forged decisions and invalid outcomes', async () => {
    await assert.rejects(db.as({ role: 'anon' }, q => q("select public.finish_tutorial('completed')")), { code: '42501' });
    await assert.rejects(db.as(who('a'), q => q("insert into public.tutorial_progress(user_id,outcome) values('c','skipped')")), { code: '42501' });
    await assert.rejects(db.as(who('c'), q => q("select public.finish_tutorial('other')")), { code: '23514' });
  });
});
