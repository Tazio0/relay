import assert from 'node:assert/strict';
import { it } from 'node:test';
import { browserClient, confirmedUser } from '../../src/live/auth.ts';

for (const [provider, url] of [
  ['github', 'https://github.com/login/oauth/authorize'],
  ['google', 'https://accounts.google.com/o/oauth2/v2/auth'],
  ['linkedin', 'https://www.linkedin.com/oauth/v2/authorization'],
] as const) it('lets Relay follow one ' + provider + ' redirect for sign-in and linking', async t => {
  const callbackURL = 'http://localhost:3150/app';
  const visited: string[] = [];
  t.mock.method(globalThis, 'fetch', async (input: string, init: RequestInit) => {
    visited.push(new URL(input).pathname);
    assert.deepEqual(JSON.parse(String(init.body)), { provider, callbackURL, disableRedirect: true });
    assert.ok(init.signal);
    assert.equal(init.cache, 'no-store');
    assert.equal(init.redirect, 'error');
    return Response.json({ url, redirect: false });
  });
  const { auth } = browserClient({ configured: true, url: 'http://localhost:4555', key: 'test' });
  const params = { provider, callbackURL };
  assert.equal((await auth.signIn.social(params)).data.url, url);
  assert.equal((await auth.linkAccount(params)).data?.url, url);
  assert.deepEqual(visited, ['/auth/sign-in/social', '/auth/link-social']);
});

it('checks the cookie session through Amplify before trusting a cached identity', async t => {
  const cached = { id: 'one', email: 'old@example.org' };
  const user = { id: 'one', email: 'fresh@example.org', twoFactorEnabled: true };
  let response: unknown = { user };
  t.mock.method(globalThis, 'fetch', async (input: string, init: RequestInit) => {
    assert.equal(new URL(input).pathname, '/auth/get-session');
    assert.equal(init.method, 'GET');
    assert.equal(init.cache, 'no-store');
    assert.equal(init.redirect, 'error');
    return Response.json(response);
  });
  const { auth } = browserClient({ configured: true, url: 'http://localhost:4555', key: 'test' });
  const reader = { $fetch: auth.$fetch, getSession: async () => ({ data: { session: { user: cached } }, error: null }) };
  assert.deepEqual(await confirmedUser(reader), { ...user, emailVerified: false, signedInAt: 0 });
  let expired = 0;
  response = null;
  assert.equal(await confirmedUser(reader, () => expired++), null);
  assert.equal(expired, 1);
  response = { user: { id: 'two' } };
  assert.equal(await confirmedUser(reader, () => expired++), null);
  assert.equal(expired, 1);
});

it('Amplify returns a second step without a session and sends codes only to the verification endpoint', async t => {
  const paths: string[] = [];
  t.mock.method(globalThis, 'fetch', async (input: string, init: RequestInit) => {
    const url = new URL(input);
    assert.equal(url.search, '');
    assert.equal(init.cache, 'no-store');
    assert.equal(init.redirect, 'error');
    assert.equal(init.method, 'POST');
    paths.push(url.pathname);
    if (url.pathname === '/auth/sign-in/email') {
      return Response.json({ twoFactorRedirect: true, twoFactorMethods: ['totp'] });
    }
    const backup = url.pathname.endsWith('verify-backup-code');
    assert.deepEqual(JSON.parse(String(init.body)), { code: backup ? 'backup-test' : '001234', trustDevice: false });
    return Response.json({ code: backup ? 'INVALID_BACKUP_CODE' : 'INVALID_CODE', message: 'Invalid code' }, { status: 401 });
  });
  const { auth } = browserClient({ configured: true, url: 'http://localhost:4555', key: 'test' });
  const result = await auth.signIn.email({ email: 'test@example.org', password: 'example-password' });
  assert.equal(result.error, null);
  assert.equal(result.data.twoFactorRedirect, true);
  assert.deepEqual(result.data.twoFactorMethods, ['totp']);
  assert.equal(result.data.session, null);
  const app = await auth.twoFactor.verifyTotp({ code: '001234', trustDevice: false });
  assert.equal(app.error?.status, 401);
  assert.equal(app.data.session, null);
  const backup = await auth.twoFactor.verifyBackupCode({ code: 'backup-test', trustDevice: false });
  assert.equal(backup.error?.status, 401);
  assert.equal(backup.data.session, null);
  assert.deepEqual(paths, ['/auth/sign-in/email', '/auth/two-factor/verify-totp', '/auth/two-factor/verify-backup-code']);
});

it('keeps a transport failure distinct from a revoked session', async () => {
  const reader = {
    getSession: async () => ({ data: { session: null }, error: { status: 503 } }),
    $fetch: async () => null,
  };
  await assert.rejects(confirmedUser(reader), /unavailable/);
  assert.equal(await confirmedUser({ ...reader, getSession: async () => ({ data: { session: null }, error: { status: 401 } }) }), null);
  await assert.rejects(confirmedUser({
    getSession: async () => ({ data: { session: { user: { id: 'one' } } }, error: null }),
    $fetch: async () => { throw new TypeError('Network unavailable'); },
  }), /unavailable/);
});

it('the real SDK requires a server enrollment check before an administrative RPC', async t => {
  const calls: string[] = [];
  t.mock.method(globalThis, 'fetch', async (input: string) => {
    const path = new URL(input, 'https://relay.example').pathname;
    calls.push(path);
    if (path === '/auth/get-session') return Response.json(null);
    return Response.json({}, { status: 403 });
  });
  const client = browserClient({ configured: true, url: 'http://localhost:4555', key: 'test' });
  const res = await client.rpc('create_join_link', {});
  assert.equal(res.error?.code, '42501');
  assert.ok(calls.includes('/api/security/access'));
  assert.ok(!calls.includes('/rest/rpc/create_join_link'));
});

it('caps only the Amplify jar for the configured host and clears every chunk on expiry', async () => {
  const { capSessionCookies, idleMs } = await import('../../src/live/sessionActivity.ts');
  const writes: string[] = [];
  const old = Object.getOwnPropertyDescriptor(globalThis, 'document');
  Object.defineProperty(globalThis, 'document', { configurable: true, value: {
    get cookie() { return '__Host-backend-sample-auth-token.session.0=a; unrelated=1; __Host-backend-sample-auth-token.session.1=b'; },
    set cookie(value: string) { writes.push(value); },
  } });
  try {
    capSessionCookies('https://sample.example.org', idleMs);
    capSessionCookies('https://sample.example.org', 0);
    assert.equal(writes.length, 4);
    for (const value of writes.slice(0, 2)) assert.match(value, /Path=\/; SameSite=Lax; Max-Age=2592000; Secure/);
    for (const value of writes.slice(2)) assert.match(value, /[01]=; Path=\/; SameSite=Lax; Max-Age=0; Secure/);
  } finally {
    if (old) Object.defineProperty(globalThis, 'document', old);
    else Reflect.deleteProperty(globalThis, 'document');
  }
});

it('warns about another browser and about bursts of recent sign-ins', async () => {
  const { signInAlert } = await import('../../src/live/securityHistory.ts');
  const now = Date.now();
  const current = { browser: 'Firefox', started_at: new Date(now - 60000).toISOString(), current_browser: true };
  const other = { browser: 'Chrome', started_at: new Date(now).toISOString(), current_browser: false };
  assert.equal(signInAlert([current], now), '');
  assert.match(signInAlert([current, other], now), /Another browser/);
  assert.match(signInAlert([current, other, other], now), /15 minutes/);
});
