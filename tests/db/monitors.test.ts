import assert from 'node:assert/strict';
import { it } from 'node:test';
import { dbUnavailableReason, startDb, type Who } from './harness.ts';
import { pgDataClient } from '../live/pgClient.ts';
import { inspect } from '../../src/server/inspect.ts';
import { defaultPolicy } from '../../src/domain/branch.ts';
import { sameSharingScope, workspaceBrief } from '../../src/live/assistant.ts';
import { createLiveApi } from '../../src/live/api.ts';

const owner: Who = { role: 'authenticated', uid: 'alice' },
  viewer: Who = { role: 'authenticated', uid: 'bea' };
const head = 'b'.repeat(40);
it(
  'isolates monitor snapshots, rejects stale writes and rechecks authority before saving',
  { skip: dbUnavailableReason() ?? false },
  async () => {
    const db = await startDb();
    try {
      const client = pgDataClient(db, { role: 'service_role' });
      const workspace = (await db.as(owner, (q) => q("select public.create_workspace('Core','Alice') as id"))).rows[0]
        .id;
      const repository = await db.as({ role: 'service_role' }, async (q) => {
        const installation = (await q("select public.connect_installation($1,'alice',8,'team','{}') as id", [workspace])).rows[0].id;
        return (await q("select public.connect_repository($1,'alice',$2,7,'team/core','private','main',60) as id",
          [workspace, installation])).rows[0].id;
      });
      await db.admin(
        "insert into public.memberships(workspace_id,user_id,role,display_name,scope_all) values ($1,'bea','viewer','Bea',false)",
        [workspace],
      );
      const data = { workspace, repository, action: 'monitor', version: 0, branch: 'topic/a', policy: defaultPolicy };
      const visible = async (who: Who) => (await db.as(who, (q) => q('select * from public.branch_monitors'))).rows;
      let calls = 0;
      const read = async (path: string) => {
        calls++;
        if (path === '/repos/team/core')
          return { id: 7, full_name: 'team/core', visibility: 'private', default_branch: 'main' };
        if (path.endsWith('/branches/topic%2Fa')) return { name: 'topic/a', commit: { sha: head }, protected: false };
        if (path.includes('check-runs?')) return { total_count: 0, check_runs: [] };
        if (path.includes('/status?')) return { sha: head, total_count: 0, statuses: [] };
        if (path.includes('actions/runs?')) return { total_count: 1, workflow_runs: [
          { id: 1, name: 'Build', status: 'completed', conclusion: 'success', head_sha: head, head_branch: 'topic/a' },
        ] };
        return [];
      };
      for (const user of ['outsider', 'bea']) await assert.rejects(inspect(client, user, 'github', read, data), /role/);
      await assert.rejects(inspect(client, 'alice', 'github', read, { ...data, repository: workspace }), /role/);
      await assert.rejects(inspect(client, 'alice', 'github', read, { ...data, workspace: repository }), /role/);
      assert.equal(calls, 0);
      const save = () => inspect(client, 'alice', 'github', read, data);
      const competing = await Promise.allSettled([save(), save()]);
      assert.equal(competing.filter((r) => r.status === 'fulfilled').length, 1);
      const m = (await visible(owner))[0];
      assert.equal(m.version, 1);
      assert.equal(m.branch, 'topic/a');
      assert.equal(m.evidence.head, head);
      const live = await createLiveApi(pgDataClient(db, owner)).loadLive(workspace, []);
      assert.ok(live.ok && live.data.monitors?.[0]?.policy.blocker === defaultPolicy.blocker);
      await assert.rejects(
        db.as(owner, (q) => q('update public.branch_monitors set evidence=null')),
        { code: '42501' },
      );
      await assert.rejects(
        db.as(owner, (q) => q("select public.branch_context($1,$2,'alice','github')", [workspace, repository])),
        { code: '42501' },
      );
      assert.deepEqual(await visible(viewer), []);
      await db.admin("insert into public.membership_scopes(workspace_id,user_id,repository_id) values ($1,'bea',$2)", [
        workspace,
        repository,
      ]);
      assert.deepEqual(await visible(viewer), []);
      await db.admin(
        "insert into public.repo_entitlements(workspace_id,user_id,repository_id,expires_at) values ($1,'bea',$2,now()+interval '5 minutes')",
        [workspace, repository],
      );
      assert.equal((await visible(viewer)).length, 1);
      const viewerApi = createLiveApi(pgDataClient(db, viewer));
      const allowed = await viewerApi.loadSnapshot(workspace, 'bea');
      assert.ok(allowed.ok);
      assert.equal(workspaceBrief(allowed.data, false).repositories[0]?.name, 'team/core');
      await assert.rejects(inspect(client, 'bea', 'github', read, { ...data, version: 1 }), /role/);
      await db.admin(
        "update public.repo_entitlements set expires_at=now()-interval '1 minute',verified_at=now()-interval '2 minutes' where user_id='bea'",
      );
      assert.deepEqual(await visible(viewer), []);
      const expired = await viewerApi.loadSnapshot(workspace, 'bea');
      assert.ok(expired.ok);
      assert.equal(sameSharingScope(allowed.data, expired.data), false);
      assert.deepEqual(workspaceBrief(expired.data, true).repositories, []);
      await assert.rejects(
        inspect(
          client,
          'alice',
          'github',
          async () => {
            throw new Error('network');
          },
          { ...data, version: 1, action: 'refresh' },
        ),
        /network/,
      );
      assert.equal((await visible(owner))[0].evidence, null);
      await inspect(client, 'alice', 'github', read, { ...data, version: 2, action: 'refresh' });
      await db.admin(
        "insert into public.change_events(workspace_id,repository_id,kind,fact_key,summary,occurred_at) values ($1,$2,'push','new-change','New change',now())",
        [workspace, repository],
      );
      assert.equal((await visible(owner))[0].evidence, null);
      await assert.rejects(
        inspect(
          client,
          'alice',
          'github',
          async (path) => {
            if (path.includes('actions/runs?'))
              await db.admin("update public.repositories set status='disconnected' where id=$1", [repository]);
            return read(path);
          },
          { ...data, version: 4 },
        ),
        { code: '42501' },
      );
      assert.deepEqual(await visible(owner), []);
    } finally {
      await db.stop();
    }
  },
);
