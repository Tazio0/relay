import assert from 'node:assert/strict';
import { it } from 'node:test';
import { dbUnavailableReason, startDb } from './harness.ts';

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
