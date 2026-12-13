import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { signBody } from '../../src/integrations/github/signature.ts';
import { createLiveApi } from '../../src/live/api.ts';
import { analyzeLive, releaseModel } from '../../src/live/derive.ts';
import type { Res } from '../../src/live/errors.ts';
import type { Role } from '../../src/live/types.ts';
import { webhookRoute } from '../../src/server/handlers/webhook.ts';
import { createWebhookStore, createRunnerStore } from '../../src/server/stores.ts';
import { INSTALL, NOW, pushPayload, REPO, S, workflowRunPayload } from '../github/fixtures.ts';
import { pgDataClient } from '../live/pgClient.ts';
import { dbUnavailableReason, startDb, type Db } from './harness.ts';

async function value<T>(p: Promise<Res<T>>) {
  const r = await p;
  assert.ok(r.ok, r.ok ? '' : r.error.message);
  return r.data;
}

describe('repository changes through the route, store, PostgreSQL and live model', { skip: dbUnavailableReason() ?? false }, () => {
  let db: Db;
  const user = (uid: string) => createLiveApi(pgDataClient(db, { role: 'authenticated', uid }));
  const service = () => pgDataClient(db, { role: 'service_role' });
  let ws: string, repo: string, release: string;
  const snapshot = (uid = 'owner') => value(user(uid).loadSnapshot(ws, uid));
  const graph = {
    resources: [
      { id: 'migration', label: 'Schema', kind: 'migration' as const, paths: ['db/migrations/**'] },
      { id: 'api', label: 'Orders API', kind: 'api' as const, paths: ['api/**'] },
    ],
    dependencies: [{ from: 'migration', to: 'api', kind: 'reads', confidence: 'confirmed' as const, evidence: 'Reads the orders table' }],
  };
  before(async () => {
    db = await startDb();
    ws = await value(user('owner').createWorkspace('Integration', 'Owner'));
    for (const role of ['lead', 'contributor', 'viewer'] as const satisfies readonly Role[]) {
      const link = await value(user('owner').createJoinLink(ws, role, 1, 1));
      await value(user(role).redeemJoinLink(link.token, role));
    }
    const inst = (await db.admin("select public.connect_installation($1,'owner',$2,'parcelroom','{}') as id", [ws, INSTALL.id])).rows[0].id;
    repo = (await db.admin("select public.connect_repository($1,'owner',$2,$3,$4,'public','main',60) as id", [ws, inst, REPO.id, REPO.full_name])).rows[0].id;
    release = await value(user('owner').createRelease(ws, 'v1', 'owner'));
    await value(user('owner').setReleaseRepository(ws, release, repo, 'main', S('c')));
    await value(user('owner').addGate(ws, release, 1, { key: 'ci', name: 'CI', kind: 'check', checkName: 'CI', dependsOn: [], workflowId: '777', repositoryId: repo }));
  });
  after(async () => { await db?.stop(); });

  async function deliver(event: string, payload: unknown, delivery: string) {
    const body = JSON.stringify(payload);
    const secret = 'fixture-only-test-secret';
    const request = new Request('https://relay.example/api/github/webhook', { method: 'POST', body, headers: {
      'content-type': 'application/json', 'x-github-event': event, 'x-github-delivery': delivery,
      'x-hub-signature-256': signBody(body, secret),
    } });
    const response = await webhookRoute(request, { secret, store: createWebhookStore(service()), now: () => NOW });
    assert.ok(response.ok, await response.clone().text());
    return response.json();
  }

  it('maps the first approved sync job to the requesting repository and user', async () => {
    const scoped = (userId: string) => createRunnerStore(service(), { repositoryId: repo, userId });
    assert.equal(await scoped('viewer').claim('viewer', 30), null);
    const job = await scoped('owner').claim('owner', 30);
    assert.equal(job?.repositoryId, repo);
    assert.ok(job);
    assert.equal(await scoped('owner').finish(job, 'owner', { ok: true }), 'succeeded');
  });

  it('rolls back unresolved edges before retrying the same manifest in repository scope', async () => {
    const key = await value(user('lead').snapshotKey(ws));
    const bad = { ...graph, dependencies: [{ ...graph.dependencies[0]!, to: 'missing' }] };
    assert.equal((await user('lead').importManifest(ws, bad, repo)).ok, false);
    assert.equal((await snapshot()).resources.length, 0);
    assert.deepEqual(await value(user('lead').importManifest(ws, graph, repo)), { resources: 2, dependencies: 1 });
    assert.notEqual(await value(user('lead').snapshotKey(ws)), key);
    assert.ok((await snapshot()).resources.every(r => r.repository_id === repo));
  });

  it('threads a signed push through path matching and counts a matching workflow only after change review', async () => {
    const push = pushPayload({ after: S('c') });
    assert.equal((await deliver('push', push, 'push-test-01')).stored, 1);
    assert.equal((await deliver('push', push, 'push-test-01')).status, 'duplicate');
    const s = await snapshot();
    assert.equal(s.changes.length, 1);
    const { analysis } = analyzeLive(s, s.changes);
    assert.deepEqual(analysis.affected.map(a => a.label), ['Orders API']);
    await deliver('workflow_run', workflowRunPayload(), 'workflow-test-01');
    const current = await snapshot();
    const model = releaseModel(current, release, analysis);
    assert.ok(model && !model.restricted);
    assert.equal(model.readiness.counts.gatesCurrent, 1);
    assert.equal(model.readiness.status, 'needs-verification');
    const id = s.changes[0]!.id;
    for (const role of ['viewer', 'contributor', 'stranger']) {
      assert.equal((await user(role).reviewReleaseChange(ws, release, id, 'OK')).ok, false);
    }
    assert.equal((await user('lead').reviewReleaseChange(ws, release, id, '  ')).ok, false);
    await value(user('lead').reviewReleaseChange(ws, release, id, 'Covered by this contract run'));
    assert.equal((await user('owner').reviewReleaseChange(ws, release, id, 'Replace')).ok, false);
    const reviewed = await snapshot('viewer');
    assert.equal(reviewed.changeReviews?.[0]?.reviewed_by, 'lead');
    const ready = releaseModel(reviewed, release, analysis);
    assert.ok(ready && !ready.restricted);
    assert.equal(ready.readiness.status, 'ready');
    await deliver('workflow_run', workflowRunPayload({ attempt: 2, conclusion: 'failure' }), 'workflow-test-02');
    const failed = releaseModel(await snapshot(), release, analysis);
    assert.ok(failed && !failed.restricted);
    assert.equal(failed.readiness.status, 'blocked');
  });

  it('retains attributed reviews, rejects edits, deletes and spoofed authors', async () => {
    const lead = { role: 'authenticated' as const, uid: 'lead' };
    const s = await snapshot();
    const id = s.changes.find(c => c.kind === 'ref-update')!.id;
    await assert.rejects(db.as(lead, q => q("update public.release_change_reviews set reason='replace'")), { code: '42501' });
    await assert.rejects(db.as(lead, q => q("delete from public.release_change_reviews")), { code: '42501' });
    await assert.rejects(db.as(lead, q => q("insert into public.release_change_reviews(workspace_id,release_id,change_id,reviewed_by,reason) values($1,$2,$3,'owner','replace')", [ws,release,id])), { code: '42501' });
  });

  it('rejects stale access changes and hides scoped events, reviews and releases together', async () => {
    const owner = user('owner');
    const member = (await snapshot('lead')).me;
    const resource = (await snapshot()).resources[0]!;
    await value(owner.recordManualChange(ws, 'Sensitive change', [resource.id]));
    const key = await value(user('lead').snapshotKey(ws));
    await value(owner.saveMemberAccess(ws, member, 'lead', false, false, []));
    assert.notEqual(await value(user('lead').snapshotKey(ws)), key);
    const stale = await owner.saveMemberAccess(ws, member, 'owner', true, true, []);
    assert.ok(!stale.ok && stale.error.code === '40001');
    const s = await snapshot('lead');
    assert.deepEqual(s.restricted, [release]);
    assert.deepEqual(s.changes, []);
    assert.deepEqual(s.changeReviews, []);
    const manual = (await snapshot()).changes.find(c => c.kind === 'manual')!;
    assert.equal((await user('lead').reviewReleaseChange(ws, release, manual.id, 'Hidden')).ok, false);
    await value(owner.saveMemberAccess(ws, s.me, 'lead', false, false, [repo]));
    assert.deepEqual(await value(owner.getMemberScope(ws, 'lead')), [repo]);
    assert.deepEqual((await snapshot('lead')).restricted, []);
  });

  it('allows only connection managers to link organisation projects with this installation', async () => {
    const owner = user('owner');
    const inst = (await snapshot()).repositories[0]!.installation_id;
    for (const uid of ['viewer', 'lead', 'contributor', 'stranger']) {
      assert.equal((await user(uid).setProjectLink(repo, 7, true)).ok, false);
    }
    await value(owner.setProjectLink(repo, 7, true));
    assert.deepEqual(await value(owner.linkedProjects(ws, inst)), [7]);
    const info = await createRunnerStore(service()).target(repo);
    assert.deepEqual(info?.target.projects, [{ orgLogin: REPO.full_name.split('/')[0], number: 7 }]);
    await value(owner.setProjectLink(repo, 7, false));
    assert.deepEqual(await value(owner.linkedProjects(ws, inst)), []);
  });

  it('rejects a stale sign-off after a branch switch and blocks decisions with a hidden upstream input', async () => {
    const owner = user('owner');
    const rid = await value(owner.createRelease(ws, 'Manual review', 'owner'));
    await value(owner.setReleaseRepository(ws, rid, repo, 'main', S('c')));
    await value(owner.addGate(ws, rid, 1, { key: 'manual', name: 'Lead review', kind: 'manual', checkName: 'Lead review', dependsOn: [] }));
    const before = await snapshot();
    const decision = {
      releaseId: rid, gateId: before.gates.find(g => g.release_id === rid)!.id,
      policyVersion: 1, revision: S('c'), decision: 'approve' as const, basedOn: [],
      candidateVersion: before.releases.find(r => r.id === rid)!.candidate_version!,
    };
    await value(owner.setReleaseRepository(ws, rid, repo, 'release', S('c')));
    assert.deepEqual((await createRunnerStore(service()).target(repo))?.target.branches, ['release']);
    const stale = await owner.signOff(ws, decision, 'owner');
    assert.ok(!stale.ok && stale.error.code === '40001');
    decision.candidateVersion++;
    await value(owner.signOff(ws, decision, 'owner'));
    const inst = before.repositories[0]!.installation_id;
    const hidden = (await db.admin("select public.connect_repository($1,'owner',$2,98877,'parcelroom/upstream','public','main',60) as id", [ws, inst])).rows[0].id;
    const up = (await db.admin("insert into public.resources(workspace_id,repository_id,stable_key,kind,label) values($1,$2,'extra','api','Extra') returning id", [ws,hidden])).rows[0].id;
    assert.ok(!(await snapshot('lead')).restricted.includes(rid));
    await db.admin("insert into public.dependencies(workspace_id,from_resource,to_resource,kind,confidence,status,evidence) values($1,$2,$3,'reads','confirmed','active','fixture')", [ws,up,before.resources[0]!.id]);
    assert.ok((await snapshot('lead')).restricted.includes(rid));
    assert.equal((await user('lead').signOff(ws, decision, 'lead')).ok, false);
    assert.deepEqual((await snapshot()).restricted, []);
  });
});
