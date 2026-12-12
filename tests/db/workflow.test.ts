import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { dbUnavailableReason, startDb, type Db, type Who } from './harness.ts';

const skip = dbUnavailableReason() ?? false;
const OWNER = 'workflow-owner';
const service: Who = { role: 'service_role' };
const authenticated: Who = { role: 'authenticated', uid: OWNER };
const sha = 'a'.repeat(40);
const started = '2026-12-12T10:00:00Z';
const completed = '2026-12-12T10:05:00Z';

describe('trusted GitHub workflow evidence (emulated PostgreSQL)', { skip }, () => {
  let db: Db;
  let ws: string, repo: string, release: string;
  const invoke = async (args: { workflow?: string; ref?: string; revision?: string; run?: string; attempt?: number; outcome?: string; updated?: string } = {}, who = service) => {
    const values = [ws, repo, args.workflow ?? '777', args.ref ?? 'main', args.revision ?? sha,
      args.run ?? '100', args.attempt ?? 1, args.outcome ?? 'success', started, args.updated ?? completed];
    const result = await db.as(who, (q) => q('select public.record_workflow_evidence($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) as n', values));
    return Number(result.rows[0].n);
  };
  before(async () => {
    db = await startDb();
    ws = (await db.as(authenticated, (q) => q("select public.create_workspace('Workflow test', 'Owner') as id"))).rows[0].id;
    const inst = (await db.admin("insert into public.provider_installations (workspace_id,external_installation_id,account_login,connected_by) values ($1,7,'example',$2) returning id",[ws,OWNER])).rows[0].id;
    repo = (await db.admin("insert into public.repositories (workspace_id,installation_id,provider_repo_id,full_name,visibility) values ($1,$2,9,'example/relay','public') returning id",[ws,inst])).rows[0].id;
    release = (await db.admin("insert into public.releases (workspace_id,name) values ($1,'Test') returning id",[ws])).rows[0].id;
    await db.admin("insert into public.release_repositories (workspace_id,release_id,repository_id,ref,head_sha) values ($1,$2,$3,'main',$4)",[ws,release,repo,sha]);
    const identity = JSON.stringify({name:'CI',source:'workflow_run',workflow_id:'777',repository_id:repo});
    await db.admin("insert into public.release_gates (workspace_id,release_id,key,name,kind,policy_version,check_identity) values ($1,$2,'ci','CI','check',1,$3),($1,$2,'manual','Manual','manual',1,$3),($1,$2,'other','Other','check',1,'{}')",[ws,release,identity]);
  });
  after(async () => { await db?.stop(); });
  it('allows only the trusted service role', async () => {
    await assert.rejects(invoke({},authenticated), { code:'42501' });
    await assert.rejects(invoke({}, {role:'anon'}), { code:'42501' });
  });
  it('does not accept another workflow, branch or revision', async () => {
    assert.equal(await invoke({workflow:'888'}),0);
    assert.equal(await invoke({ref:'other'}),0);
    assert.equal(await invoke({revision:'b'.repeat(40)}),0);
  });
  it('records pending then completed exactly once, and ignores late pending updates', async () => {
    assert.equal(await invoke({outcome:'pending',updated:started}),1);
    assert.equal(await invoke(),1);
    assert.equal(await invoke(),0);
    assert.equal(await invoke({outcome:'pending',updated:'2026-12-12T10:07:00Z'}),0);
    const rows = (await db.admin('select outcome, provider_ref, run_id, attempt from public.verification_records where release_id=$1',[release])).rows;
    assert.deepEqual(rows,[{outcome:'success',provider_ref:'main',run_id:'100',attempt:1}]);
  });
  it('records a new failed attempt and ignores an older conflicting result', async () => {
    assert.equal(await invoke({attempt:2,outcome:'failure'}),1);
    assert.equal(await invoke({attempt:2,outcome:'success',updated:'2026-12-12T10:01:00Z'}),0);
    const rows = (await db.admin('select outcome from public.verification_records where release_id=$1 and attempt=2',[release])).rows;
    assert.deepEqual(rows,[{outcome:'failure'}]);
  });
  it('does not record new evidence after repository access is removed', async () => {
    await db.admin("update public.repositories set status='access-removed' where id=$1",[repo]);
    assert.equal(await invoke({run:'200'}),0);
  });
});
