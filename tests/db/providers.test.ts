import assert from 'node:assert/strict';
import { it } from 'node:test';
import { dbUnavailableReason, startDb } from './harness.ts';

it('upgrades a populated 0.2 workspace without losing GitHub access or exposing retired repository history',
  { skip: dbUnavailableReason() ?? false }, async () => {
    const owner = { role: 'authenticated' as const, uid: 'owner' };
    let workspace: string, github: string, retired: string;
    const db = await startDb({
      before: '20261220120000_github_only.sql',
      async seed(q) {
        await q("select set_config('request.jwt.claim.sub','owner',true)");
        workspace = (await q("select public.create_workspace('Upgrade','Owner') id")).rows[0].id;
        // Both connections used numeric repository ID 9 in the previous release.
        github = (await q(`select public.connect_repository($1,'owner',
          public.connect_installation($1,'owner',8,'team','{}'),9,'team/app','private','main',60) id`,
        [workspace])).rows[0].id;
        retired = (await q(`select public.save_gitlab_project($1,'owner',9,'nested/team/app','public',
          'main',$2,null,'{}'::uuid[],'[]'::jsonb,'connect') id`, [workspace, 'b'.repeat(40)])).rows[0].id;
        assert.equal((await q('select * from public.repo_entitlements where repository_id=$1', [retired])).rowCount, 1);
      },
    });
    try {
      assert.equal((await db.admin("select 1 from pg_proc where proname='save_gitlab_project'")).rowCount, 0);
      assert.deepEqual((await db.admin('select status from public.repositories where id=$1', [retired!])).rows,
        [{ status: 'disconnected' }]);
      assert.equal((await db.admin('select 1 from public.repo_entitlements where repository_id=$1', [retired!])).rowCount, 0);
      assert.equal((await db.admin('select 1 from public.change_events where repository_id=$1', [retired!])).rowCount, 1);
      await db.as(owner, async q => {
        assert.deepEqual((await q('select id from public.repositories')).rows, [{ id: github }]);
        assert.equal((await q('select 1 from public.provider_installations')).rowCount, 1);
        assert.equal((await q('select 1 from public.change_events where repository_id=$1', [retired])).rowCount, 0);
      });
    } finally {
      await db.stop();
    }
  });

it('only accepts GitHub installations and owner/repository names after migration',
  { skip: dbUnavailableReason() ?? false }, async () => {
    const db = await startDb();
    try {
      const owner = { role: 'authenticated' as const, uid: 'owner' };
      const workspace = (await db.as(owner, q => q("select public.create_workspace('Providers','Owner') id"))).rows[0].id;
      const install = (provider: string, externalId: number) => db.admin(
        `insert into public.provider_installations(workspace_id,provider,external_installation_id,account_login,connected_by)
         values ($1,$2,$3,'team','owner') returning id`, [workspace, provider, externalId]);
      await assert.rejects(install('unsupported', -5), { code: '23514' });
      await assert.rejects(install('github', -5), { code: '23514' });
      const installation = (await install('github', 5)).rows[0].id;
      const connect = (name: string) => db.as({ role: 'service_role' }, q =>
        q("select public.connect_repository($1,'owner',$2,9,$3,'private','main',60) id", [workspace, installation, name]));
      await assert.rejects(connect('nested/team/app'), { code: '23514' });
      const id = (await connect('team/app')).rows[0].id;
      assert.equal((await connect('team/app')).rows[0].id, id);
      const visible = () => db.as(owner, q => q('select id from public.repositories'));
      assert.deepEqual((await visible()).rows, [{ id }]);
      await db.as({ role: 'service_role' }, q => q("select public.record_entitlements($1,'owner','{}'::uuid[],60)", [workspace]));
      assert.deepEqual((await visible()).rows, []);
    } finally {
      await db.stop();
    }
  });
