import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { authorizeUrl, completeConnection, confirmMemberAccess, createIntent, installUrl, readIntent, type ConnectionDeps } from '../../src/integrations/github/connection.ts';
import { fakeGitHub, json, NOW, ok, type Route } from './fixtures.ts';

const SECRET = 's'.repeat(40);
const intentFor = (o: Partial<{ kind: 'connect' | 'confirm'; userId: string; workspaceId: string; nonce: string }> = {}, at = NOW, ttl?: number) =>
  createIntent(SECRET, { kind: 'connect', userId: 'user-alice', workspaceId: 'ws-1', nonce: 'n'.repeat(24), ...o }, at, ttl);
const q = (o: Record<string, string>) => ({ get: (k: string) => o[k] ?? (k === 'state' ? 'n'.repeat(24) : null) });

type Setup = { userInstallations?: number[]; exchange?: () => ReturnType<Route['reply']>; instStatus?: number; suspended?: boolean; userRepos?: unknown[] };
function setup(o: Setup = {}) {
  const gh = fakeGitHub([
    { method: 'POST', path: /^github\.com\/login\/oauth\/access_token$/, reply: o.exchange ?? (() => ok({ access_token: 'ghu_user_token', token_type: 'bearer' })) },
    { path: /^\/user\/installations$/, reply: () => ok({ total_count: 1, installations: (o.userInstallations ?? [9001]).map((id) => ({ id })) }) },
    { path: /^\/user\/installations\/9001\/repositories$/, reply: () => ok({ repositories: o.userRepos ?? [{ id: 4242, full_name: 'parcelroom/orders-api', private: true, visibility: 'private', default_branch: 'main' }] }) },
    { path: /^\/app\/installations\/9001$/, reply: () => (o.instStatus ? json(o.instStatus, {}) : ok({ account: { login: 'parcelroom' }, repository_selection: 'selected', permissions: { contents: 'read', metadata: 'read' }, suspended_at: o.suspended ? '2026-12-01T00:00:00Z' : null })) },
  ]);
  const deps: ConnectionDeps = { stateSecret: SECRET, clientId: 'Iv1.abc', clientSecret: 'client-secret', redirectUri: 'https://relay.example/api/github/callback', fetch: gh.fetch, appJwt: () => 'app.jwt.signed', now: () => NOW, sleep: async () => undefined };
  return { gh, deps };
}
const base: { sessionUserId: string | null; intentToken: string | null; query: ReturnType<typeof q> } = { sessionUserId: 'user-alice', intentToken: '', query: q({ installation_id: '9001', code: 'abc123', setup_action: 'install' }) };
const fails = async (o: Setup, req: Partial<typeof base>) => completeConnection(setup(o).deps, { ...base, intentToken: intentFor(), ...req });

describe('connection intent (the signed, expiring cookie)', () => {
  it('round-trips and carries only what it should', () => {
    const r = readIntent(SECRET, intentFor(), NOW);
    assert.ok(r.ok);
    assert.deepEqual(r.ok && { ...r.intent, exp: 0 }, { v: 1, kind: 'connect', userId: 'user-alice', workspaceId: 'ws-1', nonce: 'n'.repeat(24), exp: 0 });
    assert.ok(r.ok && r.intent.exp === Math.floor(NOW.getTime() / 1000) + 600);
  });
  it('rejects missing, malformed, tampered, mis-keyed, oversized and expired tokens', () => {
    const t = intentFor();
    const [p, s] = t.split('.') as [string, string];
    const forged = Buffer.from(JSON.stringify({ v: 1, kind: 'connect', userId: 'user-mallory', workspaceId: 'ws-1', nonce: 'x', exp: 9999999999 })).toString('base64url');
    const reasons = [
      [undefined, 'missing'], ['', 'missing'], ['nodot', 'malformed'], ['a.b.c', 'malformed'], [`${'x'.repeat(2500)}.${s}`, 'malformed'],
      [`${forged}.${s}`, 'bad-signature'], [`${p}.${s.slice(0, -2)}AA`, 'bad-signature'], [`${p}x.${s}`, 'bad-signature'],
    ] as const;
    for (const [tok, why] of reasons) assert.deepEqual(readIntent(SECRET, tok, NOW), { ok: false, reason: why }, String(tok).slice(0, 20));
    assert.deepEqual(readIntent('t'.repeat(40), t, NOW), { ok: false, reason: 'bad-signature' });
    assert.deepEqual(readIntent(SECRET, t, new Date(NOW.getTime() + 600_000)), { ok: false, reason: 'expired' }, 'valid for exactly ten minutes');
    assert.equal(readIntent(SECRET, t, new Date(NOW.getTime() + 599_000)).ok, true);
  });
  it('refuses a weak signing secret', () => assert.throws(() => createIntent('short', { kind: 'connect', userId: 'u', workspaceId: 'w', nonce: 'n' }, NOW), /32/));
  it('builds only the two GitHub addresses it needs', () => {
    assert.equal(installUrl('relay-app', 'abc 123'), 'https://github.com/apps/relay-app/installations/new?state=abc%20123');
    assert.throws(() => installUrl('../evil', 'x'));
    assert.throws(() => installUrl('a/b', 'x'));
    const u = new URL(authorizeUrl('Iv1.abc', 'https://relay.example/api/github/callback', 'n1', SECRET));
    assert.deepEqual([u.origin, u.pathname, u.searchParams.get('client_id'), u.searchParams.get('state')], ['https://github.com', '/login/oauth/authorize', 'Iv1.abc', 'n1']);
  });
});

describe('completing a connection (trusted provider data, never a pasted id)', () => {
  it('succeeds only after GitHub lists the installation for this person, using the right token for each question', async () => {
    const { gh, deps } = setup();
    const r = await completeConnection(deps, { ...base, intentToken: intentFor() });
    assert.ok(r.ok);
    if (!r.ok) return;
    assert.deepEqual([r.workspaceId, r.userId], ['ws-1', 'user-alice']);
    assert.deepEqual(r.installation, { id: 9001, account: 'parcelroom', repositorySelection: 'selected', permissions: { contents: 'read', metadata: 'read' }, suspended: false });
    assert.deepEqual(r.repositories, [{ id: 4242, fullName: 'parcelroom/orders-api', visibility: 'private', defaultBranch: 'main', archived: false }]);
    const by = (p: RegExp) => gh.log.find((x) => p.test(x.path))!;
    assert.equal(by(/access_token$/).headers.accept, 'application/json');
    assert.deepEqual(JSON.parse(by(/access_token$/).body ?? ''), { client_id: 'Iv1.abc', client_secret: 'client-secret', code: 'abc123', redirect_uri: 'https://relay.example/api/github/callback' });
    assert.equal(by(/^\/user\/installations$/).headers.authorization, 'Bearer ghu_user_token', 'the person\'s own authorization decides what they may connect');
    assert.equal(by(/^\/app\/installations\/9001$/).headers.authorization, 'Bearer app.jwt.signed', 'installation details come from the app\'s own credentials');
    assert.ok(!gh.log.some((x) => x.body?.includes('ghu_user_token')), 'the user token is never sent anywhere but as a header to GitHub');
  });
  it('takes the workspace and the person from the signed intent and the session, never from the query string', async () => {
    const { deps } = setup();
    const r = await completeConnection(deps, { ...base, intentToken: intentFor(), query: q({ installation_id: '9001', code: 'c', workspace_id: 'ws-evil', user_id: 'user-mallory' }) });
    assert.ok(r.ok && r.workspaceId === 'ws-1' && r.userId === 'user-alice');
  });
  it('accepts the OAuth default form-encoded token response too', async () => {
    const { deps } = setup({ exchange: () => ({ status: 200, text: 'access_token=ghu_form&token_type=bearer' }) });
    assert.equal((await completeConnection(deps, { ...base, intentToken: intentFor() })).ok, true);
  });
  it('accepts a returned state only if it is the nonce', async () => {
    assert.equal((await fails({}, { query: q({ installation_id: '9001', code: 'c', state: 'n'.repeat(24) }) })).ok, true);
    const absent = await fails({}, { query: { get: key => key === 'state' ? null : 'unused' } });
    assert.equal(!absent.ok && absent.code, 'state-mismatch');
    const bad = await fails({}, { query: q({ installation_id: '9001', code: 'c', state: 'wrong' }) });
    assert.deepEqual(!bad.ok && bad.code, 'state-mismatch');
  });
  const refusals: [string, Setup, Partial<typeof base>, string][] = [
    ['no session', {}, { sessionUserId: null }, 'no-session'],
    ['no intent', {}, { intentToken: null }, 'missing-intent'],
    ['garbled intent', {}, { intentToken: 'abc.def' }, 'bad-intent'],
    ['expired intent', {}, { intentToken: intentFor({}, new Date(NOW.getTime() - 3600_000)) }, 'expired-intent'],
    ['intent for another purpose', {}, { intentToken: intentFor({ kind: 'confirm' }) }, 'bad-intent'],
    ['a different person signed in', {}, { sessionUserId: 'user-mallory' }, 'user-mismatch'],
    ['non-numeric installation', {}, { query: q({ installation_id: '9001; drop', code: 'c' }) }, 'bad-installation-id'],
    ['no installation id', {}, { query: q({ code: 'c' }) }, 'bad-installation-id'],
    ['no authorization code', {}, { query: q({ installation_id: '9001' }) }, 'authorization-required'],
    ['code rejected by GitHub', { exchange: () => ok({ error: 'bad_verification_code' }) }, {}, 'not-authorised'],
    ['exchange failure', { exchange: () => json(500, {}) }, {}, 'not-authorised'],
    ['installation the person cannot access (a pasted or forged id)', { userInstallations: [1234] }, {}, 'not-authorised'],
    ['GitHub refuses the app credentials', { instStatus: 401 }, {}, 'not-authorised'],
    ['GitHub outage', { instStatus: 503 }, {}, 'provider-error'],
  ];
  for (const [name, s, req, code] of refusals) it(`refuses: ${name}`, async () => {
    const r = await fails(s, req);
    assert.equal(r.ok, false);
    assert.equal(!r.ok && r.code, code);
    assert.ok(!r.ok && r.message.length > 20 && !/ghu_|client-secret|stack|undefined/.test(r.message), 'the message is plain and leaks nothing');
  });
  it('never asks GitHub about an installation the person cannot access, and never calls GitHub without a session', async () => {
    const forged = setup({ userInstallations: [1234] });
    await completeConnection(forged.deps, { ...base, intentToken: intentFor() });
    assert.equal(forged.gh.calls(/^\/app\/installations/), 0, 'no installation details are fetched for someone else\'s installation');
    const none = setup();
    await completeConnection(none.deps, { ...base, sessionUserId: null, intentToken: intentFor() });
    assert.equal(none.gh.log.length, 0);
  });
  it('reports a suspended installation as suspended', async () => {
    const r = await fails({ suspended: true }, {});
    assert.ok(r.ok && r.installation.suspended);
  });
});

describe('confirming a member\'s own repository access', () => {
  const req = (o: Partial<{ sessionUserId: string | null; intentToken: string | null; query: ReturnType<typeof q>; approvedInstallationIds: number[] }> = {}) => ({ sessionUserId: 'user-sam', intentToken: intentFor({ kind: 'confirm', userId: 'user-sam' }), query: q({ code: 'c' }), approvedInstallationIds: [9001, 9002], ...o });
  it('returns exactly what GitHub says this person can reach, and nothing for installations they cannot', async () => {
    const r = await confirmMemberAccess(setup().deps, req());
    assert.ok(r.ok);
    if (r.ok) assert.deepEqual([...r.reachable.entries()].map(([k, v]) => [k, [...v]]), [[9001, [4242]], [9002, []]]);
  });
  it('refuses a missing session, another person, the wrong kind of intent and a missing code', async () => {
    const d = setup().deps;
    for (const [o, code] of [[{ sessionUserId: null }, 'no-session'], [{ sessionUserId: 'user-x' }, 'user-mismatch'], [{ intentToken: intentFor() }, 'bad-intent'], [{ query: q({}) }, 'authorization-required']] as const) {
      const r = await confirmMemberAccess(d, req(o));
      assert.equal(!r.ok && r.code, code);
    }
  });
});
