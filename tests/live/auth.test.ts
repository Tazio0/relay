import assert from 'node:assert/strict';
import { it } from 'node:test';
import { browserClient } from '../../src/live/auth.ts';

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
    return Response.json({ url, redirect: false });
  });
  const { auth } = browserClient({ configured: true, url: 'http://localhost:4555', key: 'test' });
  const params = { provider, callbackURL };
  assert.equal((await auth.signIn.social(params)).data.url, url);
  assert.equal((await auth.linkAccount(params)).data?.url, url);
  assert.deepEqual(visited, ['/auth/sign-in/social', '/auth/link-social']);
});
