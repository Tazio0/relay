import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { dbUnavailableReason, startDb, type Db, type Who } from './harness.ts';

/*
 * Migration and row-policy tests against a disposable PostgreSQL with an EMULATED auth schema
 * (tests/db/emulation.sql). They prove the SQL: grants, policies, constraints, functions and
 * triggers, exercised as the roles anon, authenticated and service_role. They do not prove the
 * deployed Amplify Data API; tests/dataapi/ holds the contract for that, skipped without credentials.
 */
const OWNER = 'user-owner', LEAD = 'user-lead', CONTRIB = 'user-contrib', VIEWER = 'user-viewer', OUTSIDER = 'user-outsider', OTHER = 'user-other-owner';
const U = (uid: string): Who => ({ role: 'authenticated', uid });
const ANON: Who = { role: 'anon' };
const SERVICE: Who = { role: 'service_role' };

const skip = dbUnavailableReason() ?? false;

describe('workspace database (PostgreSQL, emulated auth)', { skip }, () => {
  let db: Db;
  const w: Record<string, string> = {};

  const one = async (who: Who, sql: string, params: unknown[] = []) => (await db.as(who, (q) => q(sql, params))).rows[0];
  const rows = async (who: Who, sql: string, params: unknown[] = []) => (await db.as(who, (q) => q(sql, params))).rows;
  const admin = async (sql: string, params: unknown[] = []) => (await db.admin(sql, params)).rows;
  const count = async (who: Who, table: string, where = 'true') => Number((await one(who, `select count(*)::int as n from public.${table} where ${where}`)).n);
  const denied = (p: Promise<unknown>, code: string) =>
    assert.rejects(p, (e: { code?: string; message: string }) => { assert.equal(e.code, code, e.message); return true; });

  before(async () => {
    db = await startDb();
    w.ws = (await one(U(OWNER), `select public.create_workspace($1, $2) as id`, ['Parcelroom', 'Alice'])).id;
    w.ws2 = (await one(U(OTHER), `select public.create_workspace($1, $2) as id`, ['Other team', 'Zed'])).id;
    for (const [uid, role, name] of [[LEAD, 'lead', 'Sam'], [CONTRIB, 'contributor', 'Priya'], [VIEWER, 'viewer', 'Mei']] as const) {
      const link = await one(U(OWNER), `select * from public.create_join_link($1, $2, 24, 5)`, [w.ws, role]);
      await one(U(uid), `select public.redeem_join_link($1, $2)`, [link.token, name]);
    }
    w.inst = (await admin(`insert into public.provider_installations (workspace_id, external_installation_id, account_login, connected_by) values ($1, 1001, 'parcelroom', $2) returning id`, [w.ws, OWNER]))[0].id;
    const repo = async (id: number, name: string, vis: string) =>
      (await admin(`insert into public.repositories (workspace_id, installation_id, provider_repo_id, full_name, visibility) values ($1, $2, $3, $4, $5) returning id`, [w.ws, w.inst, id, name, vis]))[0].id as string;
    w.pub = await repo(1, 'parcelroom/web', 'public');
    w.priv = await repo(2, 'parcelroom/orders', 'private');
    const entitle = (uid: string, r: string) => admin(`insert into public.repo_entitlements (workspace_id, repository_id, user_id, expires_at) values ($1, $2, $3, now() + interval '1 day')`, [w.ws, r, uid]);
    for (const uid of [OWNER, LEAD]) { await entitle(uid, w.pub); await entitle(uid, w.priv); }
    for (const uid of [CONTRIB, VIEWER]) await entitle(uid, w.pub);
    const res = async (ws: string, repoId: string | null, key: string, kind: string) =>
      (await admin(`insert into public.resources (workspace_id, repository_id, stable_key, kind, label) values ($1, $2, $3, $4, $3) returning id`, [ws, repoId, key, kind]))[0].id as string;
    w.pubA = await res(w.ws, w.pub, 'pub-a', 'file');
    w.pubB = await res(w.ws, w.pub, 'pub-b', 'api');
    w.privR = await res(w.ws, w.priv, 'priv-r', 'migration');
    w.wsR = await res(w.ws, null, 'ws-r', 'docs');
    w.other = await res(w.ws2, null, 'other-r', 'file');
  });
  after(async () => { await db?.stop(); });

  describe('posture', () => {
    it('applies the whole migration sequence, and every table has RLS and at least one policy when granted', async () => {
      assert.deepEqual(await admin(`select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity`), []);
      const granted = await admin(`select table_name from information_schema.table_privileges where table_schema = 'public' and grantee in ('anon', 'authenticated')
                                   union select table_name from information_schema.column_privileges where table_schema = 'public' and grantee in ('anon', 'authenticated')`);
      const withPolicy = new Set((await admin(`select distinct tablename from pg_policies where schemaname = 'public'`)).map((r) => r.tablename));
      for (const r of granted) assert.ok(withPolicy.has(r.table_name), `${r.table_name} is granted but has no policy`);
      assert.deepEqual(await admin(`select tablename, policyname from pg_policies where schemaname = 'public' and (qual = 'true' or with_check = 'true')`), [], 'no USING (true) policies');
    });

    it('records the migration files in order with unique 14-digit UTC prefixes', async () => {
      const { readdirSync } = await import('node:fs');
      const files = readdirSync(new URL('../../migrations', import.meta.url)).sort();
      assert.ok(files.length >= 3);
      assert.equal(new Set(files.map((f) => f.slice(0, 14))).size, files.length);
      for (const f of files) assert.match(f, /^\d{14}_[a-z0-9_]+\.sql$/);
    });

    it('gives signed-out callers no table and no function', async () => {
      const tables = (await admin(`select tablename from pg_tables where schemaname = 'public'`)).map((r) => r.tablename as string);
      assert.ok(tables.length >= 25);
      for (const t of tables) await denied(rows(ANON, `select 1 from public.${t} limit 1`), '42501');
      await denied(one(ANON, `select public.create_workspace('x', 'y')`), '42501');
      await denied(one(ANON, `select public.redeem_join_link('x', 'y')`), '42501');
    });

    it('keeps provider deliveries, sync jobs and trusted-job functions away from signed-in users', async () => {
      await denied(rows(U(OWNER), `select 1 from public.webhook_deliveries`), '42501');
      await denied(rows(U(OWNER), `select 1 from public.sync_jobs`), '42501');
      await denied(one(U(OWNER), `select public.record_webhook_delivery('abcdefgh-1', 'push', 1, null)`), '42501');
      await denied(one(U(OWNER), `select public.enqueue_sync_job($1, 'refresh')`, [w.priv]), '42501');
      await denied(one(U(OWNER), `select * from public.claim_sync_job('w', 30)`), '42501');
    });

    it('stores no raw provider payloads anywhere', async () => {
      const cols = await admin(`select table_name, column_name from information_schema.columns where table_schema = 'public' and column_name ~* '(payload$|raw|body_json|logs?$)' and column_name <> 'payload_digest'`);
      assert.deepEqual(cols, []);
    });
  });

  describe('workspaces, roles and join links', () => {
    it('creates a workspace, its first owner and a history entry together', async () => {
      const m = await rows(U(OWNER), `select role, scope_all, can_connect_repos from public.memberships where workspace_id = $1 and user_id = $2`, [w.ws, OWNER]);
      assert.deepEqual(m, [{ role: 'owner', scope_all: true, can_connect_repos: true }]);
      assert.ok(await count(U(OWNER), 'activity', `kind = 'workspace.created' and workspace_id = '${w.ws}'`) === 1);
    });

    it('creates nothing when the request is invalid', async () => {
      const before = Number((await admin(`select count(*)::int as n from public.workspaces`))[0].n);
      await denied(one(U(OUTSIDER), `select public.create_workspace('   ', 'Me')`), '23514');
      await denied(one(U(OUTSIDER), `select public.create_workspace('Fine', '')`), '23514');
      assert.equal(Number((await admin(`select count(*)::int as n from public.workspaces`))[0].n), before);
      assert.equal(Number((await admin(`select count(*)::int as n from public.memberships where user_id = $1`, [OUTSIDER]))[0].n), 0);
    });

    it('shows a user only their own workspaces and members', async () => {
      assert.equal(await count(U(OUTSIDER), 'workspaces'), 0);
      assert.equal(await count(U(OUTSIDER), 'memberships'), 0);
      assert.equal(await count(U(OTHER), 'workspaces'), 1);
      assert.equal(await count(U(VIEWER), 'memberships', `workspace_id = '${w.ws}'`), 4);
      assert.equal(await count(U(VIEWER), 'memberships', `workspace_id = '${w.ws2}'`), 0);
    });

    it('lets nobody raise their own authority', async () => {
      await denied(rows(U(CONTRIB), `update public.memberships set role = 'owner' where user_id = $1`, [CONTRIB]), '42501');
      await denied(one(U(LEAD), `select public.set_member_access($1, $2, 'owner', true, true)`, [w.ws, LEAD]), '42501');
      await denied(one(U(OWNER), `select public.set_member_access($1, $2, 'lead', true, true)`, [w.ws, OWNER]), '42501');
      assert.equal((await admin(`select role from public.memberships where workspace_id = $1 and user_id = $2`, [w.ws, CONTRIB]))[0].role, 'contributor');
    });

    it('lets a member rename themselves but not others', async () => {
      const own = await db.as(U(VIEWER), (q) => q(`update public.memberships set display_name = 'Mei L.', version = 1 where workspace_id = $1 and user_id = $2`, [w.ws, VIEWER]));
      assert.equal(own.rowCount, 1);
      const theirs = await db.as(U(VIEWER), (q) => q(`update public.memberships set display_name = 'x', version = 1 where workspace_id = $1 and user_id = $2`, [w.ws, CONTRIB]));
      assert.equal(theirs.rowCount, 0);
    });

    it('only an owner delegates repository connection, and only to a lead', async () => {
      await denied(one(U(LEAD), `select public.set_member_access($1, $2, 'lead', true, true)`, [w.ws, LEAD]), '42501');
      await one(U(OWNER), `select public.set_member_access($1, $2, 'lead', true, true)`, [w.ws, LEAD]);
      assert.equal((await admin(`select can_connect_repos from public.memberships where workspace_id = $1 and user_id = $2`, [w.ws, LEAD]))[0].can_connect_repos, true);
      await one(U(OWNER), `select public.set_member_access($1, $2, 'lead', false, true)`, [w.ws, LEAD]);
      await denied(admin(`update public.memberships set can_connect_repos = true where workspace_id = $1 and user_id = $2`, [w.ws, CONTRIB]), '23514');
    });

    it('keeps at least one owner', async () => {
      await denied(one(U(OWNER), `select public.remove_member($1, $2)`, [w.ws, OWNER]), 'P0001');
      await denied(one(U(OTHER), `select public.set_member_access($1, $2, 'viewer', false, true)`, [w.ws2, OTHER]), '42501');
    });

    it('stops a viewer writing anything', async () => {
      await denied(rows(U(VIEWER), `insert into public.resources (workspace_id, stable_key, kind, label) values ($1, 'v', 'file', 'v')`, [w.ws]), '42501');
      const upd = await db.as(U(VIEWER), (q) => q(`update public.resources set label = 'hacked', version = 1 where id = $1`, [w.pubA]));
      assert.equal(upd.rowCount, 0);
    });

    it('issues join links whose token is never stored, and refuses every bad link with the same message', async () => {
      const link = await one(U(OWNER), `select * from public.create_join_link($1, 'viewer', 24, 1)`, [w.ws]);
      assert.match(link.token, /^[0-9a-f]{64}$/);
      assert.equal((await admin(`select count(*)::int as n from public.join_links where token_hash = sha256(convert_to($1, 'UTF8'))`, [link.token]))[0].n, 1);
      assert.equal((await admin(`select count(*)::int as n from information_schema.columns where table_name = 'join_links' and column_name = 'token'`))[0].n, 0);
      const first = await one(U(OUTSIDER), `select public.redeem_join_link($1, 'Newcomer') as ws`, [link.token]);
      assert.equal(first.ws, w.ws);
      assert.equal(await count(U(OUTSIDER), 'workspaces'), 1);
      // used up (max 1), unknown, revoked and expired all read the same
      const msgs = new Set<string>();
      const bad = async (uid: string, token: string) => { try { await one(U(uid), `select public.redeem_join_link($1, 'X')`, [token]); assert.fail('should refuse'); } catch (e) { msgs.add((e as Error).message); } };
      await bad('user-late-1', link.token);
      await bad('user-late-2', 'f'.repeat(64));
      const revoked = await one(U(OWNER), `select * from public.create_join_link($1, 'viewer', 24, 5)`, [w.ws]);
      await one(U(OWNER), `select public.revoke_join_link($1)`, [revoked.id]);
      await bad('user-late-3', revoked.token);
      const old = await one(U(OWNER), `select * from public.create_join_link($1, 'viewer', 24, 5)`, [w.ws]);
      await admin(`update public.join_links set created_at = now() - interval '2 days', expires_at = now() - interval '1 day' where id = $1`, [old.id]);
      await bad('user-late-4', old.token);
      assert.equal(msgs.size, 1, `reasons must not differ: ${[...msgs].join(' | ')}`);
      // redeeming again is harmless and does not use another slot
      const again = await one(U(OUTSIDER), `select public.redeem_join_link($1, 'Newcomer') as ws`, [link.token]);
      assert.equal(again.ws, w.ws);
      await one(U(OWNER), `select public.remove_member($1, $2)`, [w.ws, OUTSIDER]);
    });

    it('lets only an owner create, list or revoke join links, and never an owner link', async () => {
      await denied(one(U(LEAD), `select * from public.create_join_link($1, 'viewer', 1, 1)`, [w.ws]), '42501');
      await denied(one(U(OWNER), `select * from public.create_join_link($1, 'owner', 1, 1)`, [w.ws]), '23514');
      await denied(one(U(OWNER), `select * from public.create_join_link($1, 'viewer', 24 * 40, 1)`, [w.ws]), '23514');
      assert.equal(await count(U(LEAD), 'join_links'), 0);
      assert.ok(await count(U(OWNER), 'join_links') >= 3);
      await denied(rows(U(OWNER), `select token_hash from public.join_links`), '42501');
      const id = (await admin(`select id from public.join_links limit 1`))[0].id;
      await denied(one(U(LEAD), `select public.revoke_join_link($1)`, [id]), '42501');
    });
  });

  describe('graph integrity and visibility', () => {
    it('cannot link resources across workspaces, by policy or by constraint', async () => {
      await denied(rows(U(OWNER), `insert into public.dependencies (workspace_id, from_resource, to_resource, kind, confidence, status, evidence) values ($1, $2, $3, 'imports', 'confirmed', 'active', 'x')`, [w.ws, w.pubA, w.other]), '42501');
      await denied(admin(`insert into public.dependencies (workspace_id, from_resource, to_resource, kind, confidence, status, evidence) values ($1, $2, $3, 'imports', 'confirmed', 'active', 'x')`, [w.ws, w.pubA, w.other]), '23503');
    });

    it('lets a contributor propose but not decide, and keeps review history', async () => {
      await denied(rows(U(CONTRIB), `insert into public.dependencies (workspace_id, from_resource, to_resource, kind, confidence, status, evidence, created_by) values ($1, $2, $3, 'imports', 'confirmed', 'active', 'x', $4)`, [w.ws, w.pubA, w.pubB, CONTRIB]), '42501');
      await denied(rows(U(CONTRIB), `insert into public.dependencies (workspace_id, from_resource, to_resource, kind, confidence, status, evidence, created_by) values ($1, $2, $3, 'imports', 'inferred', 'proposed', 'x', $4)`, [w.ws, w.pubA, w.pubB, LEAD]), '42501');
      const dep = await one(U(CONTRIB), `insert into public.dependencies (workspace_id, from_resource, to_resource, kind, confidence, status, evidence, created_by) values ($1, $2, $3, 'imports', 'inferred', 'proposed', 'b imports a', $4) returning id, version`, [w.ws, w.pubA, w.pubB, CONTRIB]);
      w.dep = dep.id;
      const byContrib = await db.as(U(CONTRIB), (q) => q(`update public.dependencies set status = 'active', version = 1 where id = $1`, [w.dep]));
      assert.equal(byContrib.rowCount, 0);
      await one(U(LEAD), `update public.dependencies set status = 'active', confidence = 'confirmed', version = 1 where id = $1 returning id`, [w.dep]);
      const history = (await rows(U(VIEWER), `select decision from public.dependency_reviews where dependency_id = $1 order by id`, [w.dep])).map((r) => r.decision);
      assert.deepEqual(history, ['proposed', 'confirm']);
    });

    it('refuses a second live edge between the same resources', async () => {
      await denied(rows(U(LEAD), `insert into public.dependencies (workspace_id, from_resource, to_resource, kind, confidence, status, evidence) values ($1, $2, $3, 'imports', 'confirmed', 'active', 'again')`, [w.ws, w.pubA, w.pubB]), '23505');
    });

    it('hides private repository details from members without a verified entitlement, without leaking counts', async () => {
      assert.equal(await count(U(OWNER), 'resources', `workspace_id = '${w.ws}'`), 4);
      assert.equal(await count(U(CONTRIB), 'resources', `workspace_id = '${w.ws}'`), 3);
      assert.equal(await count(U(CONTRIB), 'resources', `id = '${w.privR}'`), 0);
      assert.equal(await count(U(CONTRIB), 'repositories'), 1);
      assert.equal(await count(U(OWNER), 'repositories'), 2);
      await admin(`insert into public.dependencies (workspace_id, from_resource, to_resource, kind, confidence, status, evidence) values ($1, $2, $3, 'consumes', 'confirmed', 'active', 'orders reads pub-a')`, [w.ws, w.privR, w.pubA]);
      assert.equal(await count(U(CONTRIB), 'dependencies', `workspace_id = '${w.ws}'`), 1, 'an edge into a hidden resource is invisible');
      assert.equal(await count(U(OWNER), 'dependencies', `workspace_id = '${w.ws}'`), 2);
    });

    it('treats analyses, their paths and counts as data under the same restriction', async () => {
      const a = (rid: string[]) => admin(`insert into public.analyses (workspace_id, algorithm_version, graph_fingerprint, roots, resource_ids, outcome, complete, affected_count, summary)
        values ($1, 'impact-2', 'fp', $2::uuid[], $3::uuid[], 'affected', true, 1, 'x') returning id`, [w.ws, [rid[0]], rid]);
      const open = (await a([w.pubA, w.pubB]))[0].id, hidden = (await a([w.pubA, w.privR]))[0].id;
      await admin(`insert into public.analysis_paths (analysis_id, workspace_id, resource_id, hops, confidence, path) values ($1, $2, $3, 1, 'confirmed', $4::uuid[])`, [hidden, w.ws, w.privR, [w.pubA, w.privR]]);
      assert.equal(await count(U(CONTRIB), 'analyses', `id = '${open}'`), 1);
      assert.equal(await count(U(CONTRIB), 'analyses', `id = '${hidden}'`), 0);
      assert.equal(await count(U(CONTRIB), 'analysis_paths'), 0);
      assert.equal(await count(U(OWNER), 'analysis_paths'), 1);
      await denied(rows(U(OWNER), `update public.analyses set summary = 'edited' where id = $1`, [open]), '42501');
    });

    it('narrows a role to chosen repositories, and still needs the entitlement', async () => {
      await one(U(OWNER), `select public.set_member_scope($1, $2, $3::uuid[])`, [w.ws, CONTRIB, [w.priv]]);
      assert.equal(await count(U(CONTRIB), 'resources', `workspace_id = '${w.ws}'`), 1, 'only the workspace-level resource remains');
      await one(U(OWNER), `select public.set_member_scope($1, $2, $3::uuid[])`, [w.ws, CONTRIB, [w.pub]]);
      assert.equal(await count(U(CONTRIB), 'resources', `workspace_id = '${w.ws}'`), 3, 'two public-repository resources and the workspace-level one');
      await admin(`update public.memberships set scope_all = true where workspace_id = $1 and user_id = $2`, [w.ws, CONTRIB]);
    });

    it('stops exposing synced details once a repository is disconnected, and purges on request', async () => {
      const job = await one(U(LEAD), `select public.request_sync($1, 'refresh') as id`, [w.pub]);
      assert.ok(job.id);
      assert.equal((await one(U(LEAD), `select public.request_sync($1, 'refresh') as id`, [w.pub])).id, null, 'no overlapping sync of the same kind');
      await denied(one(U(LEAD), `select public.disconnect_repository($1, false)`, [w.pub]), '42501');
      await one(U(OWNER), `select public.disconnect_repository($1, false)`, [w.pub]);
      assert.equal((await admin(`select status from public.sync_jobs where id = $1`, [job.id]))[0].status, 'cancelled');
      assert.equal(await count(U(OWNER), 'resources', `repository_id = '${w.pub}'`), 0);
      assert.equal(await count(U(OWNER), 'repositories', `id = '${w.pub}'`), 1, 'the row stays so the owner can see why');
      assert.equal(Number((await admin(`select count(*)::int as n from public.resources where repository_id = $1`, [w.pub]))[0].n), 2, 'not yet purged');
      await one(U(OWNER), `select public.disconnect_repository($1, true)`, [w.pub]);
      assert.equal(Number((await admin(`select count(*)::int as n from public.resources where repository_id = $1`, [w.pub]))[0].n), 0, 'purged');
    });
  });

  describe('concurrency and idempotency', () => {
    it('rejects a stale write', async () => {
      const r = await one(U(LEAD), `update public.resources set label = 'First edit', version = 1 where id = $1 returning version`, [w.wsR]);
      assert.equal(r.version, 2);
      await denied(rows(U(LEAD), `update public.resources set label = 'Second edit', version = 1 where id = $1`, [w.wsR]), '40001');
      const guarded = await db.as(U(LEAD), (q) => q(`update public.resources set label = 'x', version = 1 where id = $1 and version = 1`, [w.wsR]));
      assert.equal(guarded.rowCount, 0);
    });

    it('records a provider delivery once, lets an unfinished one be retried, and ignores a finished one', async () => {
      const rec = () => one(SERVICE, `select public.record_webhook_delivery('0a1b2c3d-delivery-1', 'push', 1001, repeat('a', 64)) as r`);
      assert.equal((await rec()).r, 'new');
      assert.equal((await rec()).r, 'retry', 'accepted but never finished: a redelivery is processed again');
      await one(SERVICE, `select public.finish_webhook_delivery('0a1b2c3d-delivery-1', 'processed', null)`);
      assert.equal((await rec()).r, 'duplicate');
      assert.equal(Number((await admin(`select count(*)::int as n from public.webhook_deliveries where delivery_id = '0a1b2c3d-delivery-1'`))[0].n), 1);
      await one(SERVICE, `select public.record_webhook_delivery('0a1b2c3d-delivery-2', 'push', 1001, null)`);
      await one(SERVICE, `select public.finish_webhook_delivery('0a1b2c3d-delivery-2', 'failed', 'boom')`);
      assert.equal((await one(SERVICE, `select public.record_webhook_delivery('0a1b2c3d-delivery-2', 'push', 1001, null) as r`)).r, 'retry');
    });

    it('records an underlying change fact once, and one verification run attempt once', async () => {
      const ev = `insert into public.change_events (workspace_id, repository_id, fact_key, kind, head_sha, occurred_at) values ($1, $2, 'push:orders:abc', 'push', repeat('a', 40), now())`;
      await admin(ev, [w.ws, w.priv]);
      await denied(admin(ev, [w.ws, w.priv]), '23505');
      w.rel = (await admin(`insert into public.releases (workspace_id, name) values ($1, 'Parcelroom v1.0') returning id`, [w.ws]))[0].id;
      w.gate = (await admin(`insert into public.release_gates (workspace_id, release_id, key, name, kind, policy_version) values ($1, $2, 'contract-suite', 'Contract suite', 'check', 1) returning id`, [w.ws, w.rel]))[0].id;
      const rec = `insert into public.verification_records (workspace_id, release_id, gate_id, repository_id, revision, policy_version, run_id, attempt, outcome, started_at) values ($1, $2, $3, $4, 'abc1234', 1, 'run-9', 1, 'success', now())`;
      await admin(rec, [w.ws, w.rel, w.gate, null]);
      await denied(admin(rec, [w.ws, w.rel, w.gate, null]), '23505');
    });

    it('takes evidence from a person only for manual gates', async () => {
      const ins = (gate: string) => rows(U(LEAD), `insert into public.verification_records (workspace_id, release_id, gate_id, revision, policy_version, run_id, outcome, started_at, recorded_by) values ($1, $2, $3, 'abc1234', 1, 'by-hand', 'success', now(), $4)`, [w.ws, w.rel, gate, LEAD]);
      await denied(ins(w.gate), '42501');
      const manual = (await admin(`insert into public.release_gates (workspace_id, release_id, key, name, kind, policy_version) values ($1, $2, 'lead-signoff', 'Release lead sign-off', 'manual', 1) returning id`, [w.ws, w.rel]))[0].id;
      await ins(manual);
      await denied(rows(U(CONTRIB), `insert into public.signoffs (workspace_id, release_id, gate_id, revision, policy_version, decision, user_id) values ($1, $2, $3, 'abc1234', 1, 'approve', $4)`, [w.ws, w.rel, manual, CONTRIB]), '42501');
      await rows(U(LEAD), `insert into public.signoffs (workspace_id, release_id, gate_id, revision, policy_version, decision, user_id) values ($1, $2, $3, 'abc1234', 1, 'approve', $4)`, [w.ws, w.rel, manual, LEAD]);
      await denied(rows(U(LEAD), `insert into public.signoffs (workspace_id, release_id, gate_id, revision, policy_version, decision, user_id) values ($1, $2, $3, 'abc1234', 1, 'approve', $4)`, [w.ws, w.rel, manual, OWNER]), '42501');
    });

    it('approves a plan atomically, once, and refuses a stale plan or analysis', async () => {
      const plan = async (key: string) => (await one(U(CONTRIB), `insert into public.recovery_plans (workspace_id, release_id, strategy_id, analysis_key, created_by) values ($1, $2, 'mapping', $3, $4) returning id, version`, [w.ws, w.rel, key, CONTRIB]));
      const p1 = await plan('key-1');
      const tasks = JSON.stringify([{ key: 'map', title: 'Map the new field', owner: LEAD, minutes: 25 }, { key: 'regress', title: 'Add a regression case', owner: CONTRIB, minutes: 15, after: ['map'] }]);
      await denied(one(U(CONTRIB), `select public.approve_plan($1, $2, 'key-1', $3::jsonb)`, [p1.id, p1.version, tasks]), '42501');
      await denied(one(U(LEAD), `select public.approve_plan($1, $2, 'key-1', $3::jsonb)`, [p1.id, p1.version + 5, tasks]), '40001');
      await denied(one(U(LEAD), `select public.approve_plan($1, $2, 'other-key', $3::jsonb)`, [p1.id, p1.version, tasks]), '40001');
      assert.equal((await admin(`select count(*)::int as n from public.plan_tasks where plan_id = $1`, [p1.id]))[0].n, 0, 'a refused approval creates nothing');
      assert.equal((await one(U(LEAD), `select public.approve_plan($1, $2, 'key-1', $3::jsonb) as n`, [p1.id, p1.version, tasks])).n, 2);
      const v = (await admin(`select version from public.recovery_plans where id = $1`, [p1.id]))[0].version;
      assert.equal((await one(U(LEAD), `select public.approve_plan($1, $2, 'key-1', $3::jsonb) as n`, [p1.id, v, tasks])).n, 0, 'approving twice adds nothing');
      assert.equal((await admin(`select count(*)::int as n from public.plan_tasks where plan_id = $1`, [p1.id]))[0].n, 2);
      w.plan1 = p1.id;
      const p2 = await plan('key-2');
      await one(U(LEAD), `select public.approve_plan($1, $2, 'key-2', '[{"key":"revert","title":"Revert it"}]'::jsonb)`, [p2.id, p2.version]);
      assert.equal((await admin(`select status from public.recovery_plans where id = $1`, [p1.id]))[0].status, 'superseded');
      assert.deepEqual((await admin(`select distinct status from public.plan_tasks where plan_id = $1`, [p1.id])).map((r) => r.status), ['cancelled']);
    });

    it('lets a contributor move only their own task, never reassign it, and stamps completion', async () => {
      const t = (await admin(`insert into public.recovery_plans (workspace_id, release_id, strategy_id, analysis_key, status) values ($1, $2, 'mapping', 'k3', 'approved') returning id`, [w.ws, w.rel]))[0].id;
      const mine = (await admin(`insert into public.plan_tasks (workspace_id, plan_id, key, title, owner_user_id) values ($1, $2, 'a', 'Mine', $3) returning id`, [w.ws, t, CONTRIB]))[0].id;
      const notMine = (await admin(`insert into public.plan_tasks (workspace_id, plan_id, key, title, owner_user_id) values ($1, $2, 'b', 'Not mine', $3) returning id`, [w.ws, t, LEAD]))[0].id;
      assert.equal((await db.as(U(CONTRIB), (q) => q(`update public.plan_tasks set status = 'done', version = 1 where id = $1`, [notMine]))).rowCount, 0);
      await denied(rows(U(CONTRIB), `update public.plan_tasks set owner_user_id = $2, version = 1 where id = $1`, [mine, LEAD]), '42501');
      await denied(rows(U(CONTRIB), `update public.plan_tasks set minutes = 1, version = 1 where id = $1`, [mine]), '42501');
      const done = await one(U(CONTRIB), `update public.plan_tasks set status = 'done', version = 1 where id = $1 returning completed_by, completed_at`, [mine]);
      assert.equal(done.completed_by, CONTRIB);
      assert.ok(done.completed_at);
      await one(U(CONTRIB), `insert into public.task_comments (workspace_id, task_id, body) values ($1, $2, 'Done in PR 41') returning id`, [w.ws, mine]);
      await denied(rows(U(VIEWER), `insert into public.task_comments (workspace_id, task_id, body) values ($1, $2, 'hi')`, [w.ws, mine]), '42501');
      assert.equal(await count(U(VIEWER), 'task_comments'), 1);
    });
  });

  describe('sync jobs and releases', () => {
    it('hands each queued job to exactly one worker, expires leases, and bounds retries', async () => {
      await admin(`delete from public.sync_jobs`);
      const a = (await admin(`insert into public.sync_jobs (workspace_id, repository_id, kind) values ($1, $2, 'refresh') returning id`, [w.ws, w.priv]))[0].id;
      const [x, y] = await Promise.all([one(SERVICE, `select * from public.claim_sync_job('worker-a', 60)`), one(SERVICE, `select * from public.claim_sync_job('worker-b', 60)`)]);
      assert.deepEqual([x.id, y.id].filter(Boolean), [a], 'one claim wins');
      const winner = x.id ? 'worker-a' : 'worker-b';
      assert.equal((await one(SERVICE, `select public.finish_sync_job($1, 'someone-else', true, null, null) as r`, [a])).r, 'lost-claim');
      assert.equal((await one(SERVICE, `select public.finish_sync_job($1, $2, false, 'rate limited', null) as r`, [a, winner])).r, 'queued');
      const row = (await admin(`select status, attempts, run_after > now() as later from public.sync_jobs where id = $1`, [a]))[0];
      assert.deepEqual(row, { status: 'queued', attempts: 1, later: true });
      await admin(`update public.sync_jobs set run_after = now() where id = $1`, [a]);
      assert.equal((await one(SERVICE, `select * from public.claim_sync_job('worker-c', 60)`)).id, a);
      await admin(`update public.sync_jobs set claimed_until = now() - interval '1 minute' where id = $1`, [a]);
      assert.equal((await one(SERVICE, `select * from public.claim_sync_job('worker-d', 60)`)).claimed_by, 'worker-d', 'a lapsed lease is reclaimed');
      await admin(`update public.sync_jobs set attempts = max_attempts, claimed_until = now() - interval '1 minute' where id = $1`, [a]);
      assert.equal((await one(SERVICE, `select * from public.claim_sync_job('worker-e', 60)`)).id, null);
      assert.equal((await admin(`select status from public.sync_jobs where id = $1`, [a]))[0].status, 'failed');
    });

    it('reports restricted release inputs as a flag only', async () => {
      await admin(`insert into public.release_repositories (workspace_id, release_id, repository_id, ref) values ($1, $2, $3, 'release/1.0'), ($1, $2, $4, 'main')`, [w.ws, w.rel, w.priv, w.pub]);
      await admin(`update public.repositories set status = 'active' where id = $1`, [w.pub]);
      await admin(`insert into public.repo_entitlements (workspace_id, repository_id, user_id, expires_at) values ($1, $2, $3, now() + interval '1 day') on conflict do nothing`, [w.ws, w.pub, CONTRIB]);
      assert.equal((await one(U(OWNER), `select public.release_has_restricted_inputs($1) as r`, [w.rel])).r, false);
      assert.equal((await one(U(CONTRIB), `select public.release_has_restricted_inputs($1) as r`, [w.rel])).r, true);
      assert.equal((await one(U(OUTSIDER), `select public.release_has_restricted_inputs($1) as r`, [w.rel])).r, false, 'a non-member learns nothing');
      assert.equal(await count(U(CONTRIB), 'release_repositories'), 1, 'only the readable input is listed, so the hidden one has no name and is not counted');
    });

    it('keeps the history append-only and hides entries about repositories the reader cannot see', async () => {
      await denied(rows(U(OWNER), `insert into public.activity (workspace_id, kind, summary) values ($1, 'x', 'forged')`, [w.ws]), '42501');
      await denied(rows(U(OWNER), `delete from public.activity where workspace_id = $1`, [w.ws]), '42501');
      await admin(`insert into public.activity (workspace_id, repository_id, kind, summary) values ($1, $2, 'sync', 'Synced the private repository')`, [w.ws, w.priv]);
      assert.equal(await count(U(CONTRIB), 'activity', `summary = 'Synced the private repository'`), 0);
      assert.equal(await count(U(OWNER), 'activity', `summary = 'Synced the private repository'`), 1);
    });
  });
});
