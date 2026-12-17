import assert from 'node:assert/strict';
import { it } from 'node:test';
import { startDb, dbUnavailableReason, type Who } from './harness.ts';
import { scanImport } from '../../src/server/project.ts';
import type { ServiceDb } from '../../src/server/serviceDb.ts';
const skip = dbUnavailableReason() ?? false;
it(
  'workspace roles, write conflicts, rating privacy, conversation isolation and membership revocation',
  { skip },
  async () => {
    const db = await startDb();
    try {
      const sql = async (uid: string, query: string, args: unknown[] = []) =>
        (await db.as({ role: 'authenticated', uid }, (q) => q(query, args))).rows;
      const ws = (await sql('owner', "select public.create_workspace('Team','Alice') as id"))[0].id;
      const other = (await sql('outsider', "select public.create_workspace('Other','Cory') as id"))[0].id;
      await db.admin(
        "insert into public.memberships(workspace_id,user_id,display_name,role) values ($1,'bob','Bob','contributor'),($1,'reader','Reader','viewer')",
        [ws],
      );
      const send = (u: string, w: string, reply: string | null = null) =>
        sql(u, "select public.send_team_message($1,'Hello',$2) as id", [w, reply]);
      const id = (await send('owner', ws))[0].id;
      await send('bob', ws, id);
      await assert.rejects(send('reader', ws));
      await assert.rejects(send('outsider', ws));
      await assert.rejects(send('outsider', other, id));
      assert.equal((await sql('reader', 'select * from public.team_messages')).length, 2);
      assert.equal((await sql('outsider', 'select * from public.team_messages')).length, 0);
      await assert.rejects(
        sql('bob', "insert into public.team_messages(workspace_id,author,body) values($1,'owner','forged')", [ws]),
      );
      const save = (u: string, card: string | null, version: number, lane: string, assignee: string) =>
        sql(
          u,
          "select public.save_team_card($1,$2,$3,'Test failure','',$4,'normal',$5,'Check the lockfile') as id",
          [ws, card, version, lane, assignee],
        );
      const card = (await save('owner', null, 0, 'todo', 'bob'))[0].id;
      const source = (await save('owner', null, 0, 'done', 'owner'))[0].id;
      await save('bob', card, 1, 'doing', 'bob');
      await assert.rejects(save('bob', card, 1, 'review', 'bob'), { code: '40001' });
      for (const person of ['reader', 'outsider'])
        await assert.rejects(save(person, card, 2, 'done', 'bob'), { code: '42501' });
      await assert.rejects(save('bob', source, 1, 'doing', 'bob'), { code: '42501' });
      await sql('bob', 'select public.rate_fix($1,$2,$3,true)', [ws, card, source]);
      assert.equal((await sql('bob', 'select * from public.fix_feedback')).length, 1);
      assert.equal((await sql('owner', 'select * from public.fix_feedback')).length, 0);
      await sql('owner', "select public.remove_member($1,'bob')", [ws]);
      assert.equal((await sql('bob', 'select * from public.team_cards')).length, 0);
      assert.equal((await sql('bob', 'select * from public.team_messages')).length, 0);
      assert.equal(
        (await sql('owner', 'select assignee from public.team_cards where id=$1', [card]))[0].assignee,
        null,
      );
      assert.equal((await db.admin('select * from public.fix_feedback')).rows.length, 0);
    } finally {
      await db.stop();
    }
  },
);

it(
  'automatic import diagnostics use the verified project, expire with private access and cannot be forged',
  { skip },
  async () => {
    const db = await startDb();
    try {
      const owner: Who = { role: 'authenticated', uid: 'owner' },
        service: Who = { role: 'service_role' };
      const query = async (who: Who, sql: string, params: unknown[] = []) =>
        (await db.as(who, (q) => q(sql, params))).rows;
      const ws = (await query(owner, "select public.create_workspace('Team','A') as id"))[0].id;
      const inst = (
        await query(service, "select public.connect_installation($1,'owner',8,'team','{}') as id", [ws])
      )[0].id;
      const repository = (
        await query(
          service,
          "select public.connect_repository($1,'owner',$2,9,'team/app','private','main',60) as id",
          [ws, inst],
        )
      )[0].id;
      const bridge = {
        rpc: async (name: string, args: Record<string, unknown>) => {
          const sql =
            name === 'branch_context'
              ? 'select public.branch_context($1,$2,$3,$4) as v'
              : 'select public.save_import_diagnostics($1,$2,$3,$4,$5) as v';
          return { error: null, data: (await query(service, sql, Object.values(args)))[0].v };
        },
      } as unknown as ServiceDb;
      const head = 'a'.repeat(40);
      const scan = () =>
        scanImport(bridge, 'owner', ws, repository, 'github', async (path) => {
          if (path.endsWith('/team/app'))
            return { id: 9, full_name: 'team/app', visibility: 'private', default_branch: 'main' };
          if (path.includes('/branches/')) return { name: 'main', commit: { sha: head } };
          if (path.includes('/git/trees/')) return { tree: [] };
          return { workflow_runs: [] };
        });
      await scan();
      const read = () => query(owner, 'select report from public.import_diagnostics');
      assert.equal((await read())[0].report.head, head);
      await assert.rejects(
        query(owner, "select public.save_import_diagnostics($1,$2,'owner','github','{}')", [ws, repository]),
        { code: '42501' },
      );
      await db.admin('delete from public.repo_entitlements where repository_id=$1', [repository]);
      assert.equal((await read()).length, 0);
      await assert.rejects(scan(), /role/);
    } finally {
      await db.stop();
    }
  },
);
