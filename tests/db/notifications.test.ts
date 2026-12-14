import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { dbUnavailableReason, startDb, type Db, type Who } from './harness.ts';

const owner: Who = {role:'authenticated',uid:'owner'};
const member: Who = {role:'authenticated',uid:'member'};
const outsider: Who = {role:'authenticated',uid:'outsider'};
describe('notification preferences and read receipts', {skip:dbUnavailableReason() ?? false},()=>{
  let db: Db, ws:string, repo:string;
  const preferences = (who: Who, muted:string[]=[])=>db.as(who,q=>q('select public.configure_notifications($1,false,true,false,$2)',[ws,muted]));
  const mark = (who: Who, keys:string[])=>db.as(who,q=>q('select public.read_notifications($1,$2)',[ws,keys]));
  const visible = async (who: Who)=>(await db.as(who,q=>q('select * from public.workspace_notifications'))).rows;
  before(async()=>{
    db=await startDb();
    ws=(await db.as(owner,q=>q("select public.create_workspace('Alerts','Owner') as id"))).rows[0].id;
    await db.admin("insert into public.memberships(workspace_id,user_id,role,display_name) values ($1,'member','viewer','Viewer')",[ws]);
    const inst=(await db.admin("insert into public.provider_installations(workspace_id,external_installation_id,account_login,connected_by) values ($1,90,'group','owner') returning id",[ws])).rows[0].id;
    repo=(await db.admin("insert into public.repositories(workspace_id,installation_id,provider_repo_id,full_name,visibility) values ($1,$2,9,'group/private','private') returning id",[ws,inst])).rows[0].id;
    await db.admin("insert into public.repo_entitlements(workspace_id,repository_id,user_id,expires_at) values ($1,$2,'owner',now()+interval '1 hour')",[ws,repo]);
  });
  after(async()=>{await db?.stop();});
  it('does not allow another member to read settings or mute an invisible repository',async()=>{
    await preferences(owner,[repo]);
    assert.deepEqual(await visible(member),[]);
    await assert.rejects(preferences(member,[repo]),{code:'42501'});
    await assert.rejects(preferences(outsider),{code:'42501'});
    await assert.rejects(mark({role:'anon'},['a:1']),{code:'42501'});
    await assert.rejects(mark(outsider,['a:1']),{code:'42501'});
    await assert.rejects(mark(owner,['untrusted text']),{code:'22023'});
    await assert.rejects(db.as(owner,q=>q("update public.workspace_notifications set seen='{}'")),{code:'42501'});
  });
  it('merges overlapping reads without overwriting personal filters',async()=>{
    await preferences(owner,[repo]);
    await Promise.all([mark(owner,['a:1','a:2']),mark(owner,['a:2','a:3'])]);
    const [r] = await visible(owner);
    assert.deepEqual(r.seen.sort(),['a:1','a:2','a:3']);
    assert.deepEqual(r.muted,[repo]);
    assert.equal(r.changes,false);
    await preferences(owner);
    assert.equal((await visible(owner))[0].seen.length,3);
  });
  it('expires personal settings with membership',async()=>{
    await mark(member,['a:1']);
    assert.equal((await visible(member)).length,1);
    await db.admin("delete from public.memberships where workspace_id=$1 and user_id='member'",[ws]);
    assert.equal((await db.admin("select * from public.workspace_notifications where user_id='member'")).rows.length,0);
  });
});
