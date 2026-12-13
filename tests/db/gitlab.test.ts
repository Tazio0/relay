import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { dbUnavailableReason, startDb, type Db, type Who } from './harness.ts';

const service: Who = { role: 'service_role' };
const owner: Who = { role: 'authenticated', uid: 'owner' };
const viewer: Who = { role: 'authenticated', uid: 'viewer' };
const first = 'a'.repeat(40);
const second = 'b'.repeat(40);

describe('GitLab projects and GitHub installations', { skip: dbUnavailableReason() ?? false }, () => {
  let db: Db, ws: string, project: string;
  const save = (action: string, user = 'owner', head = first, previous: string | null = null, who = service) =>
    db.as(who, q => q("select public.save_gitlab_project($1,$2,9,'nested/team/repo','private','main',$3,$4,'{}'::uuid[],'[]'::jsonb,$5) as id", [ws,user,head,previous,action]));
  const visible = async (who: Who) => (await db.as(who, q => q('select provider from public.repositories where workspace_id=$1 order by provider',[ws]))).rows.map(r => r.provider);
  before(async () => {
    db = await startDb();
    ws = (await db.as(owner, q => q("select public.create_workspace('Providers','Owner') as id"))).rows[0].id;
    const inst = (await db.as(service, q => q("select public.connect_installation($1,'owner',8,'team','{}'::jsonb) as id",[ws]))).rows[0].id;
    await db.as(service,q => q("select public.connect_repository($1,'owner',$2,9,'team/repo','private','main',60)",[ws,inst]));
    await db.admin("insert into public.memberships(workspace_id,user_id,role,display_name,scope_all) values ($1,'viewer','viewer','Viewer',false)",[ws]);
    project = (await save('connect')).rows[0].id;
  });
  after(async () => { await db?.stop(); });
  it('isolates equal numeric ids, jobs, and provider-specific grants', async () => {
    assert.deepEqual(await visible(owner),['github','gitlab']);
    assert.equal((await db.admin('select count(*)::int as n from public.sync_jobs where repository_id=$1',[project])).rows[0].n,0);
    await assert.rejects(db.admin("insert into public.sync_jobs(workspace_id,repository_id,kind) values ($1,$2,'initial')",[ws,project]), {code:'42501'});
    await db.as(service,q => q("select public.record_entitlements($1,'owner','{}'::uuid[],60)",[ws]));
    assert.deepEqual(await visible(owner),['gitlab']);
  });
  it('does not schedule or log a GitHub installation change for a GitLab project', async () => {
    for (const status of ['access-removed','active']) {
      const r = await db.as(service,q => q("select public.set_repository_status(8,9,$1) as n",[status]));
      assert.equal(r.rows[0].n,1);
    }
    assert.equal((await db.admin("select count(*)::int as n from public.activity where repository_id=$1 and kind in ('repository.access-removed','repository.active')",[project])).rows[0].n,0);
  });
  it('forbids forged grants and respects membership, scope and role', async () => {
    await assert.rejects(save('confirm','owner',first,null,owner),{code:'42501'});
    await assert.rejects(save('confirm','other'),{code:'42501'});
    await assert.rejects(save('confirm','viewer'),{code:'42501'});
    await db.admin("insert into public.membership_scopes(workspace_id,user_id,repository_id) values ($1,'viewer',$2)",[ws,project]);
    assert.deepEqual(await visible(viewer),[]);
    await save('confirm','viewer');
    assert.deepEqual(await visible(viewer),['gitlab']);
    await assert.rejects(save('sync','viewer',second,first),{code:'42501'});
    await assert.rejects(save('connect','viewer'),{code:'42501'});
    await db.admin("delete from public.repo_entitlements where repository_id=$1 and user_id='viewer'",[project]);
    assert.deepEqual(await visible(viewer),[]);
  });
  it('records changes once and rejects stale comparisons', async () => {
    await save('sync','owner',second,first);
    await save('sync','owner',second,second);
    await assert.rejects(save('sync','owner',first,first),{code:'40001'});
    assert.equal((await db.admin('select count(*)::int as n from public.change_events where repository_id=$1',[project])).rows[0].n,2);
  });
});
