import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, before, describe, it } from 'node:test';
import { parseManifest } from '../../src/domain/manifest.ts';
import { buildAlternatives, recommend } from '../../src/domain/recovery.ts';
import { workspaceBrief } from '../../src/live/assistant.ts';
import { createLiveApi, type LiveApi } from '../../src/live/api.ts';
import { analyzeLive, blockedBy, canEditTask, currentPlan, effectiveSources, openChangeRows, releaseModel, toDomain } from '../../src/live/derive.ts';
import type { Snapshot } from '../../src/live/types.ts';
import { dbUnavailableReason, startDb, type Db, type Who } from '../db/harness.ts';
import { pgDataClient } from './pgClient.ts';

/*
 * The live screens' data access, run against the real schema, grants, row policies and functions as the
 * `authenticated` role (emulated auth.uid()). This proves the queries and their permission behaviour. It does
 * NOT prove the deployed Data API, the auth service, or the browser: those need an Amplify backend.
 */
const skip = dbUnavailableReason() ?? false;
const ALICE = 'user-alice', SAM = 'user-sam', BOB = 'user-bob', CARA = 'user-cara';
const who = (uid: string): Who => ({ role: 'authenticated', uid });
const NOW = new Date();
const SHA1 = 'a'.repeat(40), SHA2 = 'b'.repeat(40);

describe('live data access (real schema, emulated auth)', { skip }, () => {
  let db: Db;
  let alice: LiveApi, sam: LiveApi, bob: LiveApi, cara: LiveApi;
  const ids = {} as Record<'ws' | 'inst' | 'pub' | 'priv' | 'release' | 'plan' | 'gateCi' | 'gateSign' | 'privRes', string>;
  const snap = async (api: LiveApi, uid: string): Promise<Snapshot> => {
    const r = await api.loadSnapshot(ids.ws, uid);
    assert.ok(r.ok, r.ok ? '' : r.error.message);
    return r.data;
  };
  const clients: ReturnType<typeof pgDataClient>[] = [];
  const lastRaw = () => clients.flatMap((c) => c.calls).filter((c) => c.startsWith('ERR')).slice(-1)[0] ?? '';
  const okOf = async <T>(p: Promise<{ ok: true; data: T } | { ok: false; error: { message: string } }>): Promise<T> => {
    const r = await p;
    assert.ok(r.ok, r.ok ? '' : `${r.error.message} [${lastRaw()}]`);
    return r.data;
  };
  const refused = async (p: Promise<{ ok: boolean; error?: { message: string; code?: string } }>, text: RegExp) => {
    const r = await p;
    assert.equal(r.ok, false, 'expected a refusal');
    assert.match(r.error?.message ?? '', text);
  };
  const service = (sql: string, params: unknown[] = []) => db.as({ role: 'service_role' }, (q) => q(sql, params)).then((r) => r.rows);

  before(async () => {
    db = await startDb();
    const mk = (uid: string) => {
      const c = pgDataClient(db, who(uid));
      clients.push(c);
      return createLiveApi(c);
    };
    alice = mk(ALICE);
    sam = mk(SAM);
    bob = mk(BOB);
    cara = mk(CARA);
  });
  after(async () => { await db?.stop(); });

  describe('workspaces and join links', () => {
    it('creates a workspace, lists it with the role, and lets an owner create a scoped link that others redeem', async () => {
      await refused(alice.createWorkspace('  ', 'Alice'), /name/i);
      ids.ws = await okOf(alice.createWorkspace('Parcelroom', 'Alice'));
      assert.deepEqual(await okOf(alice.listWorkspaces(ALICE)), [{ id: ids.ws, name: 'Parcelroom', role: 'owner', displayName: 'Alice', canConnect: true }]);
      assert.deepEqual(await okOf(bob.listWorkspaces(BOB)), [], 'a stranger sees nothing');

      for (const [api, uid, role, name] of [[sam, SAM, 'lead', 'Sam'], [bob, BOB, 'contributor', 'Bob'], [cara, CARA, 'viewer', 'Cara']] as const) {
        const link = await okOf(alice.createJoinLink(ids.ws, role, 24, 3));
        assert.ok(link.token.length >= 32 && new Date(link.expiresAt) > NOW);
        assert.equal(await okOf(api.redeemJoinLink(link.token, name)), ids.ws);
        assert.equal(await okOf(api.redeemJoinLink(link.token, name)), ids.ws, 'redeeming twice changes nothing');
        const mine = (await okOf(api.listWorkspaces(uid)))[0];
        assert.equal(mine?.role, role);
        assert.equal(mine?.canConnect, false, 'a join link alone never grants repository management');
      }
      await refused(bob.redeemJoinLink('not-a-real-token', 'Mallory'), /not valid/i);
      await refused(bob.createJoinLink(ids.ws, 'viewer', 24, 3), /only an owner/i);
    });

    it('shows join links to owners only, revokes them, and never reveals why a link is invalid', async () => {
      const link = await okOf(alice.createJoinLink(ids.ws, 'viewer', 1, 1));
      assert.ok((await snap(alice, ALICE)).joinLinks.some((l) => l.id === link.id));
      assert.deepEqual((await snap(bob, BOB)).joinLinks, []);
      assert.ok(!JSON.stringify((await snap(alice, ALICE)).joinLinks).includes(link.token), 'only a hash is stored, so the token is never readable again');
      await okOf(alice.revokeJoinLink(link.id));
      await refused(createLiveApi(pgDataClient(db, who('user-late'))).redeemJoinLink(link.token, 'Late'), /not valid/i);
      await refused(bob.revokeJoinLink(link.id), /role/i); // a bare "not allowed" is shown as the generic role sentence
    });

    it('lets an owner change roles and scope, never their own role, and keeps one owner', async () => {
      await okOf(alice.setMemberAccess(ids.ws, SAM, 'lead', true, true));
      assert.equal((await snap(alice, ALICE)).members.find((m) => m.user_id === SAM)?.can_connect_repos, true);
      await okOf(alice.setMemberAccess(ids.ws, SAM, 'lead', false, true));
      await refused(alice.setMemberAccess(ids.ws, ALICE, 'viewer', false, true), /own role/i);
      await refused(sam.setMemberAccess(ids.ws, BOB, 'owner', true, true), /only an owner/i);
      assert.equal(await okOf(alice.canConnect(ids.ws)), true);
      assert.equal(await okOf(sam.canConnect(ids.ws)), false);
      assert.equal(await okOf(bob.canConnect(ids.ws)), false);
    });

    it('lets a member rename themselves, and a stale version is refused with a plain message', async () => {
      const v = (await snap(bob, BOB)).me.version;
      await okOf(bob.renameSelf(ids.ws, BOB, 'Bob B.', v));
      assert.equal((await snap(bob, BOB)).me.display_name, 'Bob B.');
      await refused(bob.renameSelf(ids.ws, BOB, 'Bob C.', v), /someone changed this/i);
      await okOf(bob.renameSelf(ids.ws, BOB, 'Bob', (await snap(bob, BOB)).me.version));
    });
  });

  describe('repositories, graph and impact', () => {
    before(async () => {
      // What the GitHub callback does, as trusted server code.
      ids.inst = String((await service(`select public.connect_installation($1, $2, 7001, 'parcelroom', '{}'::jsonb) as id`, [ids.ws, ALICE]))[0]!.id);
      const repo = async (pid: number, name: string, vis: string, minutes: number | null) =>
        String((await service(`select public.connect_repository($1, $2, $3, $4, $5, $6, 'main', $7) as id`, [ids.ws, ALICE, ids.inst, pid, name, vis, minutes]))[0]!.id);
      ids.pub = await repo(1, 'parcelroom/web', 'public', 60);
      ids.priv = await repo(2, 'parcelroom/orders', 'private', 60);
      // Bob may read the public repository only.
      await service(`insert into public.repo_entitlements (workspace_id, repository_id, user_id, expires_at) values ($1, $2, $3, now() + interval '1 day')`, [ids.ws, ids.pub, BOB]);
      await service(`insert into public.repo_entitlements (workspace_id, repository_id, user_id, expires_at) values ($1, $2, $3, now() + interval '1 day')`, [ids.ws, ids.pub, SAM]);
      await service(`insert into public.repo_entitlements (workspace_id, repository_id, user_id, expires_at) values ($1, $2, $3, now() + interval '1 day')`, [ids.ws, ids.priv, SAM]);
    });

    it('imports a manifest as leads and owners only, and the domain model rebuilds from the rows', async () => {
      const parsed = parseManifest(readFileSync(new URL('../../tests/fixtures/manifests/parcelroom.relay.json', import.meta.url), 'utf8'));
      assert.ok(parsed.ok);
      await refused(bob.importManifest(ids.ws, parsed.manifest), /role/i);
      const imported = await okOf(alice.importManifest(ids.ws, parsed.manifest));
      assert.deepEqual(imported, { resources: 7, dependencies: 5 });
      await refused(alice.importManifest(ids.ws, parsed.manifest), /already exists/i);
      const s = await snap(alice, ALICE);
      const m = toDomain(s);
      assert.equal(m.resources.length, 7);
      assert.equal(m.dependencies.length, 5);
      assert.equal(m.dependencies.filter((d) => d.review.status === 'confirmed').length, 4, 'declared links are confirmed, the detected one is not');
      assert.deepEqual(s.truncated, []);
    });

    it('records a manual change as a lead, and the same engine finds who needs to check again', async () => {
      const s0 = await snap(alice, ALICE);
      const schema = s0.resources.find((r) => r.label === 'Database schema')!;
      await refused(bob.recordManualChange(ids.ws, 'Renamed a column', [schema.id]), /role/i);
      await refused(alice.recordManualChange(ids.ws, '', [schema.id]), /describe/i);
      await okOf(alice.recordManualChange(ids.ws, 'Renamed orders.total to orders.amount', [schema.id]));
      const s = await snap(alice, ALICE);
      const open = openChangeRows(s, new Date());
      assert.equal(open.length, 1);
      const { analysis } = analyzeLive(s, open);
      assert.equal(analysis.outcome, 'affected');
      assert.deepEqual(analysis.affected.map((a) => a.label).sort(), ['API documentation', 'Checkout UI', 'Contract tests', 'Orders API', 'Release v1.0']);
      assert.equal(analysis.affected.find((a) => a.label === 'API documentation')?.confidence, 'inferred');
      assert.equal(analysis.affected.find((a) => a.label === 'Checkout UI')?.confidence, 'confirmed');
      assert.ok(analysis.complete);
      // The change appears for every member, in the live part of the snapshot.
      const live = await okOf(bob.loadLive(ids.ws, []));
      assert.equal(live.changes.length, 1);
    });

    it('lets a lead reject a link, which changes the analysis, and refuses a stale review', async () => {
      const s = await snap(alice, ALICE);
      const docs = s.dependencies.find((d) => d.confidence === 'inferred')!;
      await refused(bob.reviewDependency(docs.id, docs.version, 'rejected'), /does not allow/i);
      await okOf(alice.reviewDependency(docs.id, docs.version, 'rejected'));
      await refused(alice.reviewDependency(docs.id, docs.version, 'active'), /someone changed this/i);
      const after = await snap(alice, ALICE);
      const { analysis } = analyzeLive(after, openChangeRows(after, new Date()));
      assert.ok(!analysis.affected.some((a) => a.label === 'API documentation'));
      assert.ok(analysis.excluded.some((e) => e.reason === 'link-rejected'), 'and the exclusion says why');
      // Put it back for the later scenarios.
      const cur = after.dependencies.find((d) => d.id === docs.id)!;
      await okOf(alice.reviewDependency(docs.id, cur.version, 'active'));
    });

    it('reports a repository the way the sources screen needs it, including a stale source', async () => {
      await service(`insert into public.sources (workspace_id, repository_id, kind, state, last_success_at, scope_note) values ($1, $2, 'git', 'current', now() - interval '3 days', 'Default branch'), ($1, $2, 'issues', 'current', now(), 'Latest 200'), ($1, $2, 'wiki', 'limited', now(), 'Updates since connection')`, [ids.ws, ids.pub]);
      const s = await snap(alice, ALICE);
      const [pub, priv] = [effectiveSources(s, new Date()).find((r) => r.repo.id === ids.pub)!, effectiveSources(s, new Date()).find((r) => r.repo.id === ids.priv)!];
      assert.equal(pub.sources.find((x) => x.kind === 'git')?.state, 'stale');
      assert.equal(pub.sources.find((x) => x.kind === 'issues')?.state, 'current');
      assert.equal(pub.sources.find((x) => x.kind === 'wiki')?.state, 'limited');
      assert.equal(pub.summary, 'stale');
      assert.equal(priv.summary, 'stale', 'a repository with no sources yet is not shown as current');
    });

    it('syncs and disconnects only as the roles allow, and a disconnected repository is shown as such', async () => {
      await refused(bob.requestSync(ids.pub), /role/i);
      assert.equal(await okOf(alice.requestSync(ids.pub)), true, 'one queued sync');
      assert.equal(await okOf(alice.requestSync(ids.pub)), false, 'a second request while one is queued does nothing');
      await refused(sam.disconnectRepository(ids.priv, false), /role/i);
      await okOf(alice.disconnectRepository(ids.priv, false));
      const s = await snap(alice, ALICE);
      assert.equal(effectiveSources(s, new Date()).find((r) => r.repo.id === ids.priv)?.summary, 'disconnected');
      assert.equal(s.repositories.find((r) => r.id === ids.priv)?.status, 'disconnected');
    });
  });

  describe('recovery plans and the workboard', () => {
    it('proposes alternatives from the live analysis, creates a plan, and approves it atomically and only once', async () => {
      ids.release = await okOf(alice.createRelease(ids.ws, 'v1.0', ALICE));
      const s = await snap(alice, ALICE);
      const { analysis, model } = analyzeLive(s, openChangeRows(s, new Date()));
      const alts = buildAlternatives({ analysis, changes: model.changes, resources: model.resources, gates: [] });
      assert.ok(alts.length >= 2);
      assert.ok(alts.every((a) => a.tasks.every((t) => t.minutes === null)), 'with real data no estimate is invented');
      const rec = recommend(alts, { keepMigration: false, keepContract: false, maxMinutes: null });
      const chosen = alts.find((a) => a.id === rec.recommended) ?? alts[0]!;

      const plan = await okOf(bob.createPlan(ids.ws, ids.release, chosen.id, analysis.key, BOB));
      ids.plan = plan.id;
      const payload = chosen.tasks.map((t) => ({ key: t.key, title: t.title, owner: t.ownerId, resource_id: t.resourceId, minutes: t.minutes, after: t.after }));
      await refused(bob.approvePlan(plan.id, plan.version, analysis.key, payload), /role|not allowed/i);
      await refused(alice.approvePlan(plan.id, plan.version, 'a-different-analysis', payload), /someone changed this/i);
      const n = await okOf(alice.approvePlan(plan.id, plan.version, analysis.key, payload));
      assert.equal(n, payload.length);
      assert.equal(await okOf(alice.approvePlan(plan.id, plan.version, analysis.key, payload)), 0, 'approving twice creates nothing');
      const after = await snap(alice, ALICE);
      assert.equal(currentPlan(after, ids.release)?.status, 'approved');
      assert.equal(after.tasks.filter((t) => t.plan_id === plan.id).length, payload.length);
    });

    it('lets a contributor move their own task and ask for help, but not reassign, re-estimate or touch others', async () => {
      let s = await snap(alice, ALICE);
      const mine = s.tasks.find((t) => t.plan_id === ids.plan)!;
      // Assign one task to Bob (leads allocate work).
      await okOf(alice.updateTask(mine.id, mine.version, { owner_user_id: BOB, minutes: 20 }));
      s = await snap(bob, BOB);
      const task = s.tasks.find((t) => t.id === mine.id)!;
      assert.equal(canEditTask('contributor', BOB, task), true);
      const other = s.tasks.find((t) => t.id !== mine.id)!;
      assert.equal(canEditTask('contributor', BOB, other), false);
      const doing = await okOf(bob.updateTask(task.id, task.version, { status: 'doing', help_requested: true }));
      assert.equal(doing?.status, 'doing');
      assert.equal(doing?.help_requested, true);
      await refused(bob.updateTask(task.id, doing!.version, { owner_user_id: SAM }), /role|reassign/i);
      await refused(bob.updateTask(other.id, other.version, { status: 'doing' }), /does not allow/i);
      await refused(bob.updateTask(task.id, task.version, { status: 'done' }), /someone changed this/i);
      const done = await okOf(bob.updateTask(task.id, doing!.version, { status: 'done' }));
      assert.equal(done?.status, 'done');
      assert.equal(done?.completed_by, BOB);
      assert.ok(done?.completed_at);
    });

    it('keeps comments with the task and shows a waiting task as blocked until its prerequisite is done', async () => {
      const s = await snap(bob, BOB);
      const t = s.tasks.find((x) => x.owner_user_id === BOB)!;
      await refused(bob.addComment(ids.ws, t.id, '   '), /write a comment/i);
      await refused(bob.addComment(ids.ws, t.id, 'a'.repeat(501)), /500 characters/);
      await okOf(bob.addComment(ids.ws, t.id, 'Checked the column rename in staging.'));
      await refused(cara.addComment(ids.ws, t.id, 'viewer comment'), /role|not allowed|does not allow/i);
      const comments = await okOf(alice.loadComments([t.id]));
      assert.deepEqual(comments.map((c) => [c.author, c.body]), [[BOB, 'Checked the column rename in staging.']]);
      const waiting = s.tasks.find((x) => x.after_keys.length > 0 && x.plan_id === ids.plan);
      if (waiting) assert.ok(blockedBy(waiting, s.tasks).every((k) => typeof k === 'string'));
    });

    it('returns the newest 500 comments in reading order on busy tasks', async () => {
      const t = (await snap(bob, BOB)).tasks.find((x) => x.owner_user_id === BOB)!;
      await service(`insert into public.task_comments(workspace_id,task_id,author,body)
        select $1,$2,$3,'Update ' || i from generate_series(1,501) as i`, [ids.ws, t.id, BOB]);
      const recent = await okOf(alice.loadComments([t.id]));
      assert.equal(recent.length, 500);
      assert.equal(recent[0]?.body, 'Update 2');
      assert.equal(recent.at(-1)?.body, 'Update 501');
    });

    it('shows another member\'s change on the next poll, without a full reload', async () => {
      const before = await okOf(alice.loadLive(ids.ws, [ids.release]));
      const t = before.tasks.find((x) => x.status === 'todo')!;
      await okOf(sam.updateTask(t.id, t.version, { status: 'doing' }));
      const polled = await okOf(alice.loadLive(ids.ws, [ids.release]));
      assert.equal(polled.tasks.find((x) => x.id === t.id)?.status, 'doing');
      assert.ok(Date.parse(polled.fetchedAt) >= Date.parse(before.fetchedAt));
    });
  });

  describe('releases and readiness', () => {
    it('lets only an owner define gates, and only people-supplied gates take evidence from a person', async () => {
      await refused(sam.addGate(ids.ws, ids.release, 1, { key: 'contract-suite', name: 'Contract suite', kind: 'check', checkName: 'orders-contract-suite', dependsOn: [] }), /role/i);
      await okOf(alice.addGate(ids.ws, ids.release, 1, { key: 'contract-suite', name: 'Contract suite', kind: 'check', checkName: 'orders-contract-suite', dependsOn: [] }));
      await okOf(alice.addGate(ids.ws, ids.release, 1, { key: 'lead-signoff', name: 'Lead sign-off', kind: 'manual', checkName: 'release-lead-signoff', dependsOn: ['contract-suite'] }));
      const s = await snap(alice, ALICE);
      ids.gateCi = s.gates.find((g) => g.key === 'contract-suite')!.id;
      ids.gateSign = s.gates.find((g) => g.key === 'lead-signoff')!.id;
      await refused(sam.recordEvidence(ids.ws, { releaseId: ids.release, gateId: ids.gateCi, repositoryId: ids.pub, revision: SHA1, policyVersion: 1, runId: 'run-1', outcome: 'success', sourceUrl: null }, SAM), /role|does not allow/i);
    });

    it('is unconfigured without a candidate, needs verification with one, and is ready only with current evidence for every gate', async () => {
      let s = await snap(alice, ALICE);
      let m = releaseModel(s, ids.release, null);
      assert.ok(m && !m.restricted && m.readiness.status === 'unconfigured', 'no revision is selected yet');

      await okOf(alice.setReleaseRepository(ids.ws, ids.release, ids.pub, 'main', SHA1));
      await refused(bob.setReleaseRepository(ids.ws, ids.release, ids.pub, 'main', SHA1), /role|does not allow/i);
      s = await snap(alice, ALICE);
      m = releaseModel(s, ids.release, analyzeLive(s, openChangeRows(s, new Date())).analysis);
      assert.ok(m && !m.restricted);
      assert.equal(m.readiness.gates.map((g) => g.state).join(), 'missing,waiting');

      // The provider's check arrives through trusted server code.
      await service(`insert into public.verification_records (workspace_id, release_id, gate_id, repository_id, revision, policy_version, run_id, attempt, outcome, started_at) values ($1, $2, $3, $4, $5, 1, 'run-1', 1, 'success', now())`, [ids.ws, ids.release, ids.gateCi, ids.pub, SHA1]);
      s = await snap(alice, ALICE);
      const ciRecord = s.records[0]!;
      await okOf(sam.signOff(ids.ws, { releaseId: ids.release, gateId: ids.gateSign, revision: SHA1, policyVersion: 1, decision: 'approve', basedOn: [ciRecord.id] }, SAM));
      await refused(bob.signOff(ids.ws, { releaseId: ids.release, gateId: ids.gateSign, revision: SHA1, policyVersion: 1, decision: 'approve', basedOn: [] }, BOB), /role|does not allow/i);
      s = await snap(alice, ALICE);
      m = releaseModel(s, ids.release, null);
      assert.ok(m && !m.restricted);
      assert.deepEqual(m.readiness.gates.map((g) => g.state), ['current', 'current']);
      assert.notEqual(m.readiness.status, 'ready', 'open recovery tasks still block, so green checks alone are not enough');
      assert.match(m.readiness.headline, /Incomplete/);
    });

    it('treats evidence for an older revision as stale after the candidate moves', async () => {
      await okOf(alice.setReleaseRepository(ids.ws, ids.release, ids.pub, 'main', SHA2));
      const s = await snap(alice, ALICE);
      const m = releaseModel(s, ids.release, null);
      assert.ok(m && !m.restricted);
      assert.deepEqual(m.readiness.gates.map((g) => g.state), ['stale', 'waiting']);
      assert.match(m.readiness.gates[0]!.reason, /does not count/i);
    });

    it('lets a lead review a finding, and refuses anyone else without pretending it worked', async () => {
      await service(`insert into public.findings (workspace_id, release_id, key, kind, title, gating) values ($1, $2, 'advisory:docs', 'advisory', 'Docs mention the old name', false)`, [ids.ws, ids.release]);
      const before = (await snap(alice, ALICE)).findings.find((f) => f.key === 'advisory:docs')!;
      assert.equal(before.reviewed_by, null);
      await refused(bob.reviewFinding(before.id, BOB), /role|does not allow/i);
      assert.equal((await snap(alice, ALICE)).findings.find((f) => f.id === before.id)!.reviewed_by, null, 'a refused review changes nothing');
      await okOf(sam.reviewFinding(before.id, SAM));
      const after = (await snap(alice, ALICE)).findings.find((f) => f.id === before.id)!;
      assert.equal(after.reviewed_by, SAM);
      assert.ok(after.reviewed_at);
    });

    it('shows no verdict at all when some input is hidden from the person, and leaks no names or counts', async () => {
      await service(`update public.repositories set status = 'active' where id = $1`, [ids.priv]);
      await okOf(alice.setReleaseRepository(ids.ws, ids.release, ids.priv, 'main', SHA2));
      const s = await snap(bob, BOB);
      assert.ok(s.restricted.includes(ids.release));
      const m = releaseModel(s, ids.release, null);
      assert.deepEqual(m && Object.keys(m).sort(), ['release', 'restricted']);
      assert.ok(!JSON.stringify(s).includes('parcelroom/orders'), 'the hidden repository is not named anywhere in what Bob loaded');
      assert.ok(!s.repositories.some((r) => r.id === ids.priv));
      const owner = await snap(alice, ALICE);
      assert.ok(!owner.restricted.includes(ids.release), 'someone who can read everything gets a verdict');
      const limited = workspaceBrief(s, true);
      const full = workspaceBrief(owner, true);
      assert.ok(full.repositories.some(r => r.name === 'parcelroom/orders'));
      assert.ok(full.releases.some(r => r.name === 'v1.0'));
      assert.ok(!limited.releases.some(r => r.name === 'v1.0'));
      assert.equal(limited.work.open, 0, 'restricted plans are excluded');
      for (const value of ['parcelroom/orders', ids.release, ids.priv, ids.ws, BOB, ALICE, 'joinLinks', 'installations', 'comments']) {
        assert.ok(!JSON.stringify(limited).includes(value));
      }
      const safe = workspaceBrief(owner, false);
      assert.ok(!('tasks' in safe.work) && !('recent' in safe.review) && !('resources' in safe.review));
      const titled = { ...owner, tasks: owner.tasks.map(t => ({ ...t, status: 'todo' as const, title: 'Check ops@example.test token=private https://example.test' })) };
      assert.ok(JSON.stringify(workspaceBrief(titled, true).work.tasks).includes('[redacted]'));
      assert.doesNotMatch(JSON.stringify(workspaceBrief(titled, true)), /example\.test|token=private/);
    });

    it('lets a viewer read but never write', async () => {
      const s = await snap(cara, CARA);
      assert.equal(s.me.role, 'viewer');
      assert.ok(s.tasks.length > 0);
      await refused(cara.recordManualChange(ids.ws, 'x', [s.resources[0]!.id]), /role/i);
      await refused(cara.createRelease(ids.ws, 'v9', CARA), /role/i);
    });
  });
});
