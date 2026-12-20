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
  const user = { id: 'one', email: 'fresh@example.org' };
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
  assert.deepEqual(await confirmedUser(reader), user);
  response = null;
  assert.equal(await confirmedUser(reader), null);
  response = { user: { id: 'two' } };
  assert.equal(await confirmedUser(reader), null);
});
