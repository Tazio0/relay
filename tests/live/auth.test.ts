import assert from 'node:assert/strict';
import { it } from 'node:test';
import { browserClient } from '../../src/live/auth.ts';

it('lets Relay validate and follow GitHub redirects once, for both sign-in and linking', async t => {
  const callbackURL = 'http://localhost:3150/app?pick=github';
  const url = 'https://github.com/login/oauth/authorize';
  const visited: string[] = [];
  t.mock.method(globalThis, 'fetch', async (input: string, init: RequestInit) => {
    visited.push(new URL(input).pathname);
    assert.deepEqual(JSON.parse(String(init.body)), { provider: 'github', callbackURL, disableRedirect: true });
    assert.ok(init.signal);
    return Response.json({ url, redirect: false });
  });
  const { auth } = browserClient({ configured: true, url: 'http://localhost:4555', key: 'test' });
  const params = { provider: 'github', callbackURL };
  assert.equal((await auth.signIn.social(params)).data.url, url);
  assert.equal((await auth.linkAccount(params)).data?.url, url);
  assert.deepEqual(visited, ['/auth/sign-in/social', '/auth/link-social']);
});
