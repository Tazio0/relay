import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { describe, it } from 'node:test';
import { INTENT_COOKIE } from '../../src/integrations/github/connection.ts';
import { signBody } from '../../src/integrations/github/signature.ts';
import { backendConfig, githubConfig, runtimeStatus } from '../../src/server/config.ts';
import { grant, grantConfig } from '../../src/server/providerAuth.ts';
import type { DbError, ServiceDb } from '../../src/server/serviceDb.ts';
import { callbackRoute, renewFromPicker, startRoute, type ConnectDeps } from '../../src/server/handlers/connect.ts';
import { syncRoute } from '../../src/server/handlers/sync.ts';
import { webhookRoute } from '../../src/server/handlers/webhook.ts';
import { resourcesTouched } from '../../src/server/mapping.ts';
import { createRunnerStore, createWebhookStore } from '../../src/server/stores.ts';
import { parseManifest } from '../../src/domain/manifest.ts';
import { fakeGitHub, json, NOW, ok, pushPayload, REPO, S, repoRoutes, prPayload, workflowRunPayload } from '../github/fixtures.ts';

// ------------------------------------------------------------------------------------------ configuration
const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const PEM = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
const GOOD_ENV = {
  AMPLIFY_BACKEND_URL: 'https://backend.example/', AMPLIFY_BACKEND_PUBLISHABLE_KEY: 'pk', GITHUB_APP_ID: '123', GITHUB_APP_SLUG: 'relay-app', GITHUB_APP_CLIENT_ID: 'Iv1.x',
  GITHUB_APP_CLIENT_SECRET: 'cs', GITHUB_APP_PRIVATE_KEY: PEM.replaceAll('\n', '\\n'), GITHUB_WEBHOOK_SECRET: 'w'.repeat(20), RELAY_STATE_SECRET: 's'.repeat(40),
};

describe('configuration', () => {
  it('reports what is missing by name only, and never echoes a value', () => {
    assert.deepEqual(backendConfig({}), { configured: false, missing: ['AMPLIFY_BACKEND_URL', 'AMPLIFY_BACKEND_PUBLISHABLE_KEY'] });
    const gh = githubConfig({ GITHUB_APP_ID: 'abc', GITHUB_APP_SLUG: 'ok', GITHUB_APP_PRIVATE_KEY: 'not a key', RELAY_STATE_SECRET: 'short', GITHUB_WEBHOOK_SECRET: 'tiny' });
    assert.ok(!gh.configured);
    if (!gh.configured) {
      assert.deepEqual(gh.missing.sort(), ['GITHUB_APP_CLIENT_ID', 'GITHUB_APP_CLIENT_SECRET']);
      assert.deepEqual(gh.invalid.sort(), ['GITHUB_APP_ID', 'GITHUB_APP_PRIVATE_KEY', 'GITHUB_WEBHOOK_SECRET', 'RELAY_STATE_SECRET']);
      assert.ok(!JSON.stringify(gh).includes('short') && !JSON.stringify(gh).includes('tiny'));
    }
  });
  it('accepts a complete configuration, restoring escaped newlines in the private key', () => {
    const b = backendConfig(GOOD_ENV);
    assert.deepEqual(b, { configured: true, url: 'https://backend.example', publishableKey: 'pk' });
    const g = githubConfig(GOOD_ENV);
    assert.ok(g.configured && g.privateKey.includes('\n') && g.privateKey.startsWith('-----BEGIN'));
  });
  it('allows only a backend origin using HTTPS or loopback HTTP', () => {
    const config = (url: string) => backendConfig({ ...GOOD_ENV, AMPLIFY_BACKEND_URL: url });
    for (const url of ['http://backend.example', 'https://user:password@backend.example', 'https://backend.example/auth',
      'https://backend.example?config=x', 'https://backend.example#fragment', 'file:///local', 'invalid']) {
      assert.deepEqual(config(url), { configured: false, missing: ['AMPLIFY_BACKEND_URL'] });
    }
    for (const host of ['localhost', '127.0.0.1', '[::1]']) {
      const url = 'http://' + host + ':9000';
      assert.deepEqual(config(' ' + url + '/ '), { configured: true, url, publishableKey: 'pk' });
    }
  });
  it('publishes only booleans', () => {
    assert.deepEqual(runtimeStatus({}), { backend: false, github: false, scheduledSync: false });
    assert.deepEqual(runtimeStatus({ ...GOOD_ENV, RELAY_SYNC_TOKEN: 'x'.repeat(40) }), { backend: true, github: true, scheduledSync: true });
    assert.equal(runtimeStatus({ ...GOOD_ENV, RELAY_SYNC_TOKEN: 'short'.padEnd(32) }).scheduledSync, false);
  });
});

// ------------------------------------------------------------------------------------------ a scripted database
type Handler = (args: Record<string, unknown>) => unknown | { __error: DbError };
function fakeDb(handlers: Record<string, Handler>, tables: Record<string, Record<string, unknown>[]> = {}) {
  const calls: { fn: string; args: Record<string, unknown> }[] = [];
  const db: ServiceDb = {
    rpc: (fn, args = {}) => {
      calls.push({ fn, args });
      const h = handlers[fn];
      const out = h ? h(args) : undefined;
      if (out && typeof out === 'object' && '__error' in (out as object)) return Promise.resolve({ data: null, error: (out as { __error: DbError }).__error });
      return Promise.resolve({ data: (out ?? null) as unknown, error: null });
    },
    from: (table) => ({ select: () => ({ eq: () => Promise.resolve({ data: tables[table] ?? [], error: null }) }) }),
  };
  return { db, calls, named: (fn: string) => calls.filter((c) => c.fn === fn) };
}

describe('resource mapping', () => {
  const rs = [{ id: 'b', paths: ['db/migrations/*.sql'] }, { id: 'a', paths: ['src/orders.ts'] }, { id: 'c', paths: ['docs/**'], archivedAt: 'x' }, { id: 'd', paths: ['src/**/*.ts'] }];
  it('matches exact paths and patterns, skips archived resources, and returns sorted ids', () => {
    assert.deepEqual(resourcesTouched(rs, ['db/migrations/002.sql', 'src/orders.ts']), ['a', 'b', 'd']);
    assert.deepEqual(resourcesTouched(rs, ['docs/x.md']), []);
    assert.deepEqual(resourcesTouched(rs, ['../etc/passwd', '/abs']), [], 'unusable paths match nothing');
    assert.deepEqual(resourcesTouched(rs, []), []);
  });

  describe('manifest sync persistence', () => {
    it('sends validated declarations to the service-only database operation', async () => {
      const f = fakeDb({ save_manifest_graph: () => ({ resources: 2, dependencies: 1 }) });
      const parsed = parseManifest(JSON.stringify({
        relay: 1, project: 'Test',
        resources: [
          { id: 'api', label: 'API', kind: 'api', paths: ['src/api.ts'] },
          { id: 'test', label: 'API tests', kind: 'test', paths: ['tests/api.test.ts'] },
        ],
        dependencies: [{ from: 'api', to: 'test', kind: 'covers', evidence: 'Test suite exercises the API.', confidence: 'confirmed' }],
      }));
      assert.ok(parsed.ok);
      if (!parsed.ok) return;
      await createRunnerStore(f.db).saveManifest('repo-1', parsed.manifest);
      const call = f.named('save_manifest_graph')[0]!;
      assert.equal(call.args.p_repository, 'repo-1');
      assert.equal((call.args.p_resources as unknown[]).length, 2);
      assert.deepEqual(call.args.p_dependencies, [{ from_id: 'api', to_id: 'test', kind: 'covers', evidence: 'Test suite exercises the API.' }]);
    });
  });
});

describe('webhook route', () => {
  const secret = 'webhook-secret-for-tests';
  const post = (payload: unknown, o: { event?: string; id?: string; sign?: boolean } = {}) => {
    const raw = JSON.stringify(payload);
    return new Request('https://relay.example/api/github/webhook', { method: 'POST', body: raw, headers: { 'content-type': 'application/json', 'x-github-event': o.event ?? 'push', 'x-github-delivery': o.id ?? 'delivery-0001', ...(o.sign === false ? {} : { 'x-hub-signature-256': signBody(raw, secret) }) } });
  };
  it('rejects incomplete configuration and weak webhook secrets without disclosing details', async () => {
    const f = fakeDb({});
    const response = await webhookRoute(post(pushPayload()), {
      secret: 'short'.padEnd(16), store: createWebhookStore(f.db), now: () => NOW,
    });
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), { error: 'not-configured' });
    assert.equal(f.calls.length, 0);
    assert.equal((await webhookRoute(post(pushPayload()), { secret: undefined, store: null, now: () => NOW })).status, 503);
    assert.equal((await webhookRoute(post(pushPayload()), { secret, store: null, now: () => NOW })).status, 503);
  });
  it('rejects an unsigned delivery and an oversized one before reading further', async () => {
    const f = fakeDb({});
    const deps = { secret, store: createWebhookStore(f.db), now: () => NOW };
    assert.equal((await webhookRoute(post(pushPayload(), { sign: false }), deps)).status, 401);
    assert.equal((await webhookRoute(post(pushPayload()), { ...deps, maxBytes: 20 })).status, 413);
    assert.equal(f.calls.length, 0, 'the database is not touched');
  });
  it('records the delivery, routes it to the approved repository only, applies the fact once and asks for no resync on a contiguous push', async () => {
    const f = fakeDb({
      record_webhook_delivery: () => 'new',
      resolve_scopes: () => [{ workspace_id: 'ws-1', repository_id: 'repo-1', status: 'active' }],
      record_ref_update: () => 'record',
      apply_fact: () => true,
    }, { resources: [{ id: 'res-mig', paths: ['db/migrations/*.sql'], archived_at: null }, { id: 'res-docs', paths: ['docs/**'], archived_at: null }] });
    const r = await webhookRoute(post(pushPayload({ before: S('a'), after: S('b') }), { id: 'delivery-push1' }), { secret, store: createWebhookStore(f.db), now: () => NOW });
    assert.deepEqual([r.status, (await r.json()).stored], [202, 1]);
    assert.deepEqual(f.calls.map((c) => c.fn), ['record_webhook_delivery', 'resolve_scopes', 'record_ref_update', 'apply_fact', 'touch_sources', 'finish_webhook_delivery']);
    const apply = f.named('apply_fact')[0]!.args;
    assert.deepEqual([apply.p_workspace, apply.p_repository, apply.p_kind, apply.p_resource_ids], ['ws-1', 'repo-1', 'ref-update', ['res-mig']]);
    assert.equal(f.named('resolve_scopes')[0]!.args.p_provider_repo_id, REPO.id);
    assert.deepEqual(f.named('finish_webhook_delivery')[0]!.args, { p_delivery: 'delivery-push1', p_status: 'processed', p_error: null });
  });
  it('does not look further at a duplicate delivery, and reports a database failure without leaking it', async () => {
    const dup = fakeDb({ record_webhook_delivery: () => 'duplicate' });
    assert.equal((await webhookRoute(post(prPayload(), { event: 'pull_request' }), { secret, store: createWebhookStore(dup.db), now: () => NOW })).status, 200);
    assert.deepEqual(dup.calls.map((c) => c.fn), ['record_webhook_delivery']);
    const broken = fakeDb({ record_webhook_delivery: () => ({ __error: { message: 'connection to 10.0.0.5 refused', code: '08006' } }) });
    const r = await webhookRoute(post(prPayload(), { event: 'pull_request' }), { secret, store: createWebhookStore(broken.db), now: () => NOW });
    assert.equal(r.status, 500);
    assert.ok(!(await r.text()).includes('10.0.0.5'));
  });
  it('maps a verified workflow delivery to the service evidence function, including duplicate facts', async () => {
    const f = fakeDb({
      record_webhook_delivery: () => 'new',
      resolve_scopes: () => [{ workspace_id: 'ws-1', repository_id: 'repo-1', status: 'active' }],
      apply_fact: () => false,
      record_workflow_evidence: () => 1,
    });
    const r = await webhookRoute(post(workflowRunPayload({ attempt: 2 }), { event: 'workflow_run' }), { secret, store: createWebhookStore(f.db), now: () => NOW });
    assert.equal(r.status, 202);
    assert.deepEqual(f.named('record_workflow_evidence')[0]!.args, {
      p_workspace: 'ws-1', p_repository: 'repo-1', p_workflow_id: '777',
      p_ref: 'main', p_revision: S('c'), p_run: '777', p_attempt: 2,
      p_outcome: 'success', p_started: '2026-12-12T09:40:00Z', p_updated: '2026-12-12T09:55:00Z',
    });
  });
  it('ignores events for repositories nobody approved', async () => {
    const f = fakeDb({ record_webhook_delivery: () => 'new', resolve_scopes: () => [] });
    const r = await webhookRoute(post(prPayload(), { event: 'pull_request' }), { secret, store: createWebhookStore(f.db), now: () => NOW });
    assert.deepEqual([r.status, (await r.json()).status], [202, 'ignored']);
    assert.equal(f.named('apply_fact').length, 0);
  });
});

// ------------------------------------------------------------------------------------------ connection routes
const GH_CFG = githubConfig(GOOD_ENV) as Extract<ReturnType<typeof githubConfig>, { configured: true }>;
const WS = '11111111-1111-4111-8111-111111111111';
const ORIGIN = 'https://relay.example';

function connectWorld(o: { user?: string | null; can?: boolean; userInstallations?: number[]; userRepos?: unknown[]; expires?: number; suspended?: boolean; recorded?: number } = {}) {
  const gh = fakeGitHub([
    { method: 'POST', path: /^github\.com\/login\/oauth\/access_token$/, reply: () => ok({ access_token: 'ghu_tok', expires_in: o.expires }) },
    { path: /^\/user\/installations$/, reply: () => ok({ installations: (o.userInstallations ?? [9001]).map((id) => ({ id, suspended_at: o.suspended ? NOW.toISOString() : null })) }) },
    { path: /^\/user\/installations\/9001\/repositories$/, reply: () => ok({ repositories: o.userRepos ?? [{ id: 4242, full_name: 'parcelroom/orders-api', private: true, visibility: 'private', default_branch: 'main' }] }) },
    { path: /^\/app\/installations\/9001$/, reply: () => ok({ account: { login: 'parcelroom' }, repository_selection: 'selected', permissions: { contents: 'read' } }) },
  ]);
  const f = fakeDb({
    user_can_connect: () => o.can ?? true, connect_installation: () => 'inst-uuid', connect_repository: () => 'repo-uuid',
    workspace_connections: () => [{ installation_id: 'inst-uuid', external_installation_id: 9001, repositories: [{ id: 'repo-uuid', provider_repo_id: 4242 }, { id: 'repo-other', provider_repo_id: 5555 }] }],
    record_entitlements: () => o.recorded ?? 1,
  });
  const deps: ConnectDeps = { github: GH_CFG, db: f.db, session: async () => (o.user === null ? null : { userId: o.user ?? 'user-alice', adminSecurity: true }), fetch: gh.fetch, now: () => NOW, nonce: () => 'nonce-for-tests-0123456789', origin: ORIGIN };
  return { gh, f, deps };
}
const startReq = (body: unknown, h: Record<string, string> = {}) => new Request(`${ORIGIN}/api/github/start`, { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json', origin: ORIGIN, ...h } });
const cookieOf = (res: Response) => /relay_github_intent=([^;]+)/.exec(res.headers.get('set-cookie') ?? '')?.[1] ?? '';
const callbackReq = (cookie: string, q: string) => new Request(`${ORIGIN}/api/github/callback?${q}`, { headers: cookie ? { cookie: `${INTENT_COOKIE}=${cookie}` } : {} });

describe('connection routes', () => {
  it('never connects directly from an unsolicited installation callback', async () => {
    const w = connectWorld();
    const result = await callbackRoute(callbackReq('', 'installation_id=7&setup_action=install&code=unused'),w.deps);
    assert.equal(result.headers.get('location'), ORIGIN+'/app?pick=github');
    assert.equal(w.f.calls.length,0);
  });
  it('says exactly what is missing when the GitHub App is not configured', async () => {
    const w = connectWorld();
    const res = await startRoute(startReq({ workspaceId: WS, repository: 'a/b' }), { ...w.deps, github: null, githubStatus: { missing: ['GITHUB_APP_ID'], invalid: [] } });
    assert.deepEqual([res.status, await res.json()], [503, { error: 'not-configured' }]);
    assert.equal((await callbackRoute(callbackReq('', 'installation_id=1'), { ...w.deps, github: null })).headers.get('location'), `${ORIGIN}/app?error=not-configured`);
  });
  it('starts a connection only for a signed-in person who may connect, from this site, with a valid repository', async () => {
    const w = connectWorld();
    const bad: [string, Request, number][] = [
      ['foreign origin', startReq({ workspaceId: WS, repository: 'a/b' }, { origin: 'https://evil.example' }), 403],
      ['form post', new Request(`${ORIGIN}/api/github/start`, { method: 'POST', body: 'x=1', headers: { 'content-type': 'application/x-www-form-urlencoded', origin: ORIGIN } }), 415],
      ['bad json', new Request(`${ORIGIN}/api/github/start`, { method: 'POST', body: '{', headers: { 'content-type': 'application/json', origin: ORIGIN } }), 400],
      ['bad workspace', startReq({ workspaceId: 'ws-1', repository: 'a/b' }), 400],
      ['bad repository', startReq({ workspaceId: WS, repository: 'https://example.org/a/b' }), 400],
    ];
    for (const [name, req, status] of bad) assert.equal((await startRoute(req, w.deps)).status, status, name);
    assert.equal((await startRoute(startReq({ workspaceId: WS, repository: 'a/b' }), connectWorld({ user: null }).deps)).status, 401);
    assert.equal((await startRoute(startReq({ workspaceId: WS, repository: 'a/b' }), connectWorld({ can: false }).deps)).status, 403);
    const insecure = { ...w.deps, session: async () => ({ userId: 'user-alice', adminSecurity: false }) };
    assert.equal((await startRoute(startReq({ workspaceId: WS, repository: 'a/b', adminSecurity: true }), insecure)).status, 403);
    assert.equal(w.f.calls.length, 0, 'nothing reached the database before the cheap checks passed');
  });
  it('asks the database who may connect using the verified session, then sets a short-lived, HttpOnly intent cookie', async () => {
    const w = connectWorld();
    const res = await startRoute(startReq({ workspaceId: WS, repository: 'https://github.com/Parcelroom/Orders-API.git', userId: 'user-mallory' }), w.deps);
    assert.equal(res.status, 200);
    assert.deepEqual(w.f.named('user_can_connect')[0]!.args, { p_workspace: WS, p_user: 'user-alice' }, 'a user id in the body is ignored');
    const body = await res.json();
    assert.equal(body.url, 'https://github.com/apps/relay-app/installations/new?state=nonce-for-tests-0123456789');
    assert.equal(body.repository, 'Parcelroom/Orders-API');
    const set = res.headers.get('set-cookie') ?? '';
    assert.match(set, /HttpOnly/);
    assert.match(set, /SameSite=Lax/);
    assert.match(set, /Secure/);
    assert.match(set, /Max-Age=600/);
    assert.match(set, /Path=\/api\/github/);
  });
  it('completes the install: connects the installation and exactly the repository that was asked for', async () => {
    const w = connectWorld();
    const cookie = cookieOf(await startRoute(startReq({ workspaceId: WS, repository: 'parcelroom/orders-api' }), w.deps));
    const res = await callbackRoute(callbackReq(cookie, 'installation_id=9001&setup_action=install&code=abc&state=nonce-for-tests-0123456789'), w.deps);
    assert.equal(res.status, 303);
    assert.equal(res.headers.get('location'), `${ORIGIN}/app/${WS}?tab=repositories&connected=1`);
    assert.match(res.headers.get('set-cookie') ?? '', /relay_github_intent=; .*Max-Age=0/);
    assert.deepEqual(w.f.named('connect_installation')[0]!.args, { p_workspace: WS, p_user: 'user-alice', p_external_id: 9001, p_account: 'parcelroom', p_permissions: { contents: 'read' } });
    assert.deepEqual(w.f.named('connect_repository')[0]!.args, { p_workspace: WS, p_user: 'user-alice', p_installation: 'inst-uuid', p_provider_repo_id: 4242, p_full_name: 'parcelroom/orders-api', p_visibility: 'private', p_default_branch: 'main', p_entitlement_minutes: 60 });
  });
  it('connects nothing when the callback cannot be verified, and sends the person back with a reason code only', async () => {
    const mk = async (o: Parameters<typeof connectWorld>[0], mutate: (c: string) => string = (c) => c, q = 'installation_id=9001&code=abc&state=nonce-for-tests-0123456789') => {
      const w = connectWorld(o);
      const cookie = cookieOf(await startRoute(startReq({ workspaceId: WS, repository: 'parcelroom/orders-api' }), connectWorld().deps));
      const res = await callbackRoute(callbackReq(mutate(cookie), q), w.deps);
      return { res, w };
    };
    const cases: [string, Awaited<ReturnType<typeof mk>>, string][] = [
      ['signed out', await mk({ user: null }), 'no-session'],
      ['a different person', await mk({ user: 'user-mallory' }), 'user-mismatch'],
      ['no cookie', await mk({}, () => ''), 'missing-intent'],
      ['tampered cookie', await mk({}, (c) => `${c.slice(0, -3)}AAA`), 'bad-intent'],
      ['an installation the person cannot access', await mk({ userInstallations: [1] }), 'not-authorised'],
      ['a repository outside the installation', await mk({ userRepos: [{ id: 1, full_name: 'parcelroom/other', private: false }] }), 'repository-not-selected'],
      ['no authorization code', await mk({}, (c) => c, 'installation_id=9001&state=nonce-for-tests-0123456789'), 'authorization-required'],
    ];
    for (const [name, { res, w }] of cases) {
      assert.equal(res.status, 303, name);
      const loc = res.headers.get('location') ?? '';
      assert.ok(loc.includes(`error=${cases.find((c) => c[0] === name)![2]}`), `${name}: ${loc}`);
      assert.equal(w.f.named('connect_installation').length + w.f.named('connect_repository').length, 0, `${name}: nothing was connected`);
      assert.ok(!loc.includes('ghu_') && !loc.includes('abc'));
    }
  });
  it('confirms a member\'s own access and replaces their entitlements with what GitHub says', async () => {
    const w = connectWorld({ user: 'user-sam' });
    const cookie = cookieOf(await startRoute(startReq({ workspaceId: WS, purpose: 'confirm' }), w.deps));
    const start = await (await startRoute(startReq({ workspaceId: WS, purpose: 'confirm' }), w.deps)).json();
    assert.match(start.url, /^https:\/\/github\.com\/login\/oauth\/authorize\?client_id=Iv1\.x&redirect_uri=.*callback&state=nonce-for-tests-0123456789&code_challenge_method=S256&code_challenge=[\w-]{43}$/);
    assert.equal(w.f.named('user_can_connect').length, 0, 'confirming one\'s own access needs no connection rights');
    const res = await callbackRoute(callbackReq(cookie, 'code=abc&state=nonce-for-tests-0123456789'), w.deps);
    assert.equal(res.headers.get('location'), `${ORIGIN}/app/${WS}?tab=repositories&confirmed=1`);
    assert.deepEqual(w.f.named('record_entitlements')[0]!.args, { p_workspace: WS, p_user: 'user-sam', p_repositories: ['repo-uuid'], p_minutes: 60 });
    assert.equal(w.f.named('connect_installation').length, 0);
    assert.ok(!res.headers.get('set-cookie')?.includes('relay_github_grant'));
  });
  it('uses the same confirmed grant for inspection, only for the requesting user and within the provider lifetime', async () => {
    const w = connectWorld({ user: 'user-sam', expires: 1200 });
    const req = startReq({ workspaceId: WS, purpose: 'confirm', includePicker: true });
    const intent = cookieOf(await startRoute(req, w.deps));
    const res = await callbackRoute(callbackReq(intent, 'code=abc&state=nonce-for-tests-0123456789'), w.deps);
    const cookie = res.headers.getSetCookie().find(s => s.startsWith('relay_github_grant='))!;
    assert.match(cookie, /HttpOnly; SameSite=Lax; Path=\/api\/providers\/github; Max-Age=1140; Secure/);
    assert.ok(!cookie.includes('ghu_tok') && !res.headers.get('location')!.includes('ghu_tok'));
    const check = new Request(ORIGIN + '/api/providers/github', { headers: { cookie: cookie.split(';')[0]! } });
    const ctx = { user: 'user-sam', provider: 'github' as const, origin: ORIGIN, config: grantConfig('github', GOOD_ENV)! };
    assert.equal(grant(check, ctx), 'ghu_tok');
    assert.equal(grant(check, { ...ctx, user: 'other' }), undefined);
    assert.equal(w.gh.calls(/^\/login\/oauth\/access_token$/), 1);
    assert.equal(w.f.named('record_entitlements')[0]!.args.p_minutes, 19);
  });
  it('rechecks the picker user against GitHub and renews just the matched repositories for the remaining grant time', async () => {
    const w = connectWorld();
    const now = () => NOW.getTime();
    const access = { token: 'fixture', expires: now() + 719000 };
    const renew = () => renewFromPicker(w.f.db, 'test-member', WS, access, w.gh.fetch, now);
    assert.equal(await renew(), true);
    assert.deepEqual(w.f.named('record_entitlements')[0]!.args, { p_workspace: WS, p_user: 'test-member', p_repositories: ['repo-uuid'], p_minutes: 11 });
    assert.deepEqual(w.gh.log.map(r => r.path), ['/user/installations', '/user/installations/9001/repositories']);
    access.expires = now() + 299000;
    await assert.rejects(renew, /authorize/);
    assert.equal(w.f.named('record_entitlements').length, 1);
    assert.equal(w.gh.log.length, 2);
  });
  it('revokes stale entitlements when the current picker has no matching GitHub access', async () => {
    const w = connectWorld({ userRepos: [{ id: 99 }] });
    assert.equal(await renewFromPicker(w.f.db, 'test-member', WS, { token: 'fixture', expires: Date.now()+900000 }, w.gh.fetch), false);
    assert.deepEqual(w.f.named('record_entitlements')[0]!.args.p_repositories, []);
  });
  it('clears any older picker grant when a renewal fails or no access is recorded', async () => {
    for (const opts of [{ userRepos: [] }, { suspended: true }, { expires: 30 }, { expires: 340 }, { userInstallations: [] }, { recorded: 0 }, {}]) {
      const w = connectWorld({ ...opts, user: 'renewal-test' });
      const start = await startRoute(startReq({ workspaceId: WS, purpose: 'confirm', includePicker: true }), w.deps);
      assert.equal(start.status, 200);
      const intent = cookieOf(start);
      const query = Object.keys(opts).length ? 'code=abc&state=nonce-for-tests-0123456789' : 'code=abc&state=wrong';
      const res = await callbackRoute(callbackReq(intent, query), w.deps);
      const cookies = res.headers.getSetCookie().filter(s => s.startsWith('relay_github_grant='));
      assert.equal(cookies.length, 1);
      assert.match(cookies[0]!, /^relay_github_grant=;.*Max-Age=0/);
      if ('recorded' in opts || 'suspended' in opts) assert.match(res.headers.get('location')!, /error=no-repository-access$/);
      if ('suspended' in opts) assert.deepEqual(w.f.named('record_entitlements')[0]!.args.p_repositories, []);
    }
  });
});

// ------------------------------------------------------------------------------------------ sync route and runner store
describe('sync route', () => {
  const store = (db: ServiceDb) => createRunnerStore(db);
  const base = (db: ServiceDb, over: Partial<Parameters<typeof syncRoute>[1]> = {}) => {
    const gh = fakeGitHub([{ method: 'POST', path: /access_tokens$/, reply: () => json(201, { token: 'ghs_x', expires_at: new Date(NOW.getTime() + 3600_000).toISOString() }) }, ...repoRoutes()]);
    return { store: store(db), tokens: { get: async () => 'ghs_x' }, fetch: gh.fetch, now: () => NOW, worker: 'w', syncToken: undefined, session: async () => ({ userId: 'u' }), ...over };
  };
  const req = (h: Record<string, string> = {}) => new Request(`${ORIGIN}/api/sync`, { method: 'POST', headers: h });
  const scheduled = (db: ServiceDb) => base(db, { syncToken: 't'.repeat(40) });
  const scheduleReq = () => req({ authorization: `Bearer ${'t'.repeat(40)}` });
  const job = { id: 'job-1', repository_id: 'repo-1', kind: 'refresh', attempts: 1 };
  const targetRow = { workspace_id: 'ws-1', repository_id: 'repo-1', provider_repo_id: 4242, full_name: 'parcelroom/orders-api', default_branch: 'main', content_inspection: false, status: 'active', installation_external_id: 9001, installation_status: 'active', projects: [] };

  it('needs a signed-in person or the scheduler token, compared in constant time', async () => {
    const f = fakeDb({});
    assert.equal((await syncRoute(req(), base(f.db, { session: async () => null }))).status, 401);
    assert.equal((await syncRoute(req({ authorization: 'Bearer wrong' }), base(f.db, { session: async () => null, syncToken: 't'.repeat(40) }))).status, 401);
    assert.equal((await syncRoute(req({ authorization: `Bearer ${'t'.repeat(40)}` }), base(f.db, { session: async () => null, syncToken: 't'.repeat(40) }))).status, 200);
    assert.equal((await syncRoute(req({ authorization: 'Bearer short' }), base(f.db, { session: async () => null, syncToken: 'short' }))).status, 401, 'a weak token never authorises');
    assert.equal((await syncRoute(scheduleReq(), { ...scheduled(f.db), store: null })).status, 503);
    assert.equal((await syncRoute(req(), base(f.db))).status, 403);
  });
  it('restricts interactive sync to the selected repository and verified user', async () => {
    const f = fakeDb({ claim_repository_sync_job: () => null });
    const request = new Request(`${ORIGIN}/api/sync`, { method: 'POST', headers: { origin: ORIGIN, 'content-type': 'application/json' }, body: JSON.stringify({ repositoryId: WS }) });
    const response = await syncRoute(request, base(f.db, { scopedStore: (repositoryId, userId) => createRunnerStore(f.db, { repositoryId, userId }) }));
    assert.equal(response.status, 200);
    assert.deepEqual(f.named('claim_repository_sync_job')[0]!.args, { p_worker: 'w', p_lease_seconds: 120, p_repository: WS, p_user: 'u' });
    assert.equal(f.named('claim_sync_job').length, 0);
  });
  it('runs queued jobs through the database functions and reports only statuses', async () => {
    let claims = 0;
    const f = fakeDb({
      claim_sync_job: () => (claims++ === 0 ? job : null), sync_target: () => targetRow, apply_fact: () => true, touch_sources: () => 1, save_sync_result: () => ({ saved: true }), finish_sync_job: () => 'succeeded',
    }, { resources: [{ id: 'res-1', paths: ['db/migrations/002_rename_total.sql'], archived_at: null }] });
    const res = await syncRoute(scheduleReq(), scheduled(f.db));
    assert.deepEqual(await res.json(), { ran: 1, results: [{ status: 'done' }] });
    const save = f.named('save_sync_result')[0]!.args;
    assert.equal(save.p_repository, 'repo-1');
    assert.equal(save.p_head_sha, S('b'));
    assert.equal(save.p_archive_missing, true);
    assert.ok((save.p_resources as unknown[]).length >= 6);
    assert.ok((save.p_sources as { kind: string }[]).some((s) => s.kind === 'wiki'));
    assert.deepEqual(f.named('finish_sync_job')[0]!.args, { p_job: 'job-1', p_worker: 'w', p_ok: true, p_error: null, p_cursor: null });
    const withPaths = f.named('apply_fact').filter((c) => (c.args.p_resource_ids as string[]).length > 0);
    assert.ok(withPaths.length >= 1, 'the merged pull request maps its changed migration to the resource');
  });
  it('stops a repository whose installation or status no longer allows reading', async () => {
    let claims = 0;
    const f = fakeDb({ claim_sync_job: () => (claims++ === 0 ? job : null), sync_target: () => ({ ...targetRow, status: 'access-removed' }), finish_sync_job: () => 'succeeded' });
    const res = await syncRoute(scheduleReq(), scheduled(f.db));
    assert.deepEqual((await res.json()).results, [{ status: 'skipped', reason: 'The repository is no longer connected, so nothing was read.' }]);
    assert.equal(f.named('save_sync_result').length, 0);
  });
});
