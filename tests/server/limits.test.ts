import assert from 'node:assert/strict';
import { it } from 'node:test';
import { createRequestLimits, retrySeconds } from '../../src/server/requestLimits.ts';
import { readCookie, readObject, sameSiteRequest } from '../../src/server/http.ts';
import { DELETE as disconnect } from '../../src/app/api/providers/route.ts';

const origin = 'https://relay.example';
const submit = (body: string, type = 'application/json', from = origin) =>
  new Request(origin + '/api/providers', { method: 'POST', headers: { origin: from, 'content-type': type }, body });

it('accepts bounded same-site JSON objects and only loopback HTTP', async () => {
  const good = submit('{"page":2}', 'application/json; charset=UTF-8');
  assert.ok(sameSiteRequest(good));
  assert.deepEqual(await readObject(good), { page: 2 });
  assert.equal(sameSiteRequest(submit('{}', 'application/json', 'https://other.example')), false);
  assert.equal(sameSiteRequest(new Request(origin)), false);
  const local = (host: string, origin: string) =>
    sameSiteRequest(new Request('http://localhost:3150/api/providers', { headers: { host, origin } }));
  assert.equal(local('127.0.0.1:3150', 'http://127.0.0.1:3150'), true);
  assert.equal(local('127.0.0.1:3150', 'http://localhost:3150'), false);
  assert.equal(local('127.0.0.1:3151', 'http://127.0.0.1:3151'), false);
  assert.equal(local('relay.example', 'https://relay.example'), false);
  for (const [site, ok] of [
    ['http://localhost:3150', true],
    ['http://127.0.0.1:3150', true],
    ['http://relay.example', false],
  ] as const) {
    assert.equal(sameSiteRequest(new Request(site, { headers: { origin: site } })), ok);
  }
  for (const [req, status] of [
    [submit('null'), 400],
    [submit('[]'), 400],
    [submit('{"x":false}'), 413],
    [submit('{}', 'text/plain'), 415],
  ] as const) {
    const response = await readObject(req, 10);
    assert.ok(response instanceof Response);
    assert.equal(response.status, status);
  }
});

it('checks browser origin metadata when present and still requires a matching Origin', () => {
  for (const site of ['same-origin', 'same-site', 'cross-site', 'none']) {
    const req = submit('{}');
    req.headers.set('sec-fetch-site', site);
    assert.equal(sameSiteRequest(req), site === 'same-origin');
    req.headers.delete('origin');
    assert.equal(sameSiteRequest(req), false);
  }
});

it('reads a single provider cookie and rejects ambiguous or malformed values', () => {
  const read = (cookie: string) => readCookie(new Request(origin, { headers: { cookie } }), 'grant');
  assert.equal(read('other=x; grant=valid%3D; y=z'), 'valid=');
  assert.equal(read('grant=first; other=x; grant=second'), null);
  assert.equal(read('grant=; grant=second'), null);
  assert.equal(read('grant=%'), null);
});

it('sign-out expires the GitHub grant, consent state and installation intent', () => {
  const req = new Request(origin + '/api/providers', { method: 'DELETE', headers: { origin } });
  const response = disconnect(req);
  const cookies = response.headers.getSetCookie();
  assert.equal(cookies.length, 3);
  for (const name of [
    'relay_github_state',
    'relay_github_grant',
    'relay_github_intent',
  ]) {
    const cookie = cookies.find((c) => c.startsWith(name + '='))!;
    assert.match(cookie, /Max-Age=0/);
    assert.match(cookie, /HttpOnly; SameSite=Lax.*Secure/);
    assert.ok(
      cookie.includes(
        'Path=/api/' +
          (name.endsWith('intent') ? 'github' : 'providers/github'),
      ),
    );
  }
  assert.equal(disconnect(new Request(origin + '/api/providers', { method: 'DELETE' })).status, 403);
});

it('applies rolling windows per verified user and operation and reclaims expired entries', () => {
  let now = 1000;
  const limits = createRequestLimits(() => now, 3);
  for (let i = 0; i < 15; i++) assert.ok(!(limits.admit('first', 'consent') instanceof Response));
  now += 1550;
  const wait = limits.admit('first', 'consent');
  assert.ok(wait instanceof Response);
  assert.equal(wait.status, 429);
  assert.equal(wait.headers.get('retry-after'), '59');
  assert.ok(!(limits.admit('first', 'sync') instanceof Response));
  assert.ok(!(limits.admit('second', 'consent') instanceof Response));
  assert.ok(limits.admit('third', 'consent') instanceof Response);
  now += 60_000;
  assert.ok(!(limits.admit('third', 'consent') instanceof Response));
  assert.ok(!(limits.admit('first', 'consent') instanceof Response));
});

it('normalizes retry seconds and HTTP dates with a bounded fallback', () => {
  const now = Date.UTC(2026, 11, 15);
  assert.equal(retrySeconds('11'), 11);
  assert.equal(retrySeconds('0'), 1);
  assert.equal(retrySeconds('invalid'), 60);
  assert.equal(retrySeconds(null), 60);
  assert.equal(retrySeconds('864000'), 86400);
  assert.equal(retrySeconds(new Date(now + 70_000).toUTCString(), now), 70);
});
