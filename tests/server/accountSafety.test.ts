import { it } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { authLimit } from '../../src/server/handlers/authLimit.ts';
import { sharedLimits } from '../../src/server/requestLimits.ts';
import type { ServiceDb } from '../../src/server/serviceDb.ts';
import { compromised } from '../../src/live/accountSafety.ts';
import { POST as range } from '../../src/app/api/security/password/route.ts';

const origin = 'https://relay.example';
function post(data: unknown, headers = {}) {
  return new Request(origin + '/api/security/attempt', {
    method: 'POST', headers: { origin, 'content-type': 'application/json', ...headers }, body: JSON.stringify(data),
  });
}

it('returns shared retry delays, hashes subjects and fails safely during a database outage', async () => {
  const args: Record<string, unknown>[] = [];
  const db = { rpc: async (_: string, data: Record<string, unknown>) => {
    args.push(data);
    return { data: 37, error: null };
  } } as unknown as ServiceDb;
  const email = 'a'.repeat(64);
  const attempt = { action: 'registration', digest: email };
  const header = { 'cloudfront-viewer-address': '192.0.2.1:443' };
  const response = await authLimit(post(attempt, header), db, true);
  assert.equal(response.status, 429);
  assert.equal(response.headers.get('Retry-After'), '37');
  assert.equal(args[0]?.p_subject, createHash('sha256').update('registration:192.0.2.1').digest('hex'));
  const fallback = await authLimit(post(attempt, header), db, false);
  assert.match(fallback.headers.get('set-cookie') ?? '', /HttpOnly; SameSite=Lax/);
  assert.notEqual(args[0]?.p_subject, args[1]?.p_subject);
  assert.equal((await authLimit(post({ ...attempt, action: 'admin' }), db, false)).status, 400);
  assert.equal((await authLimit(post(attempt, { origin: 'https://other.example' }), db, false)).status, 403);
  const limits = sharedLimits(() => { throw new Error('private diagnostic'); });
  for (let i = 0; i < 2; i++) {
    const failed = await limits.admit('any', 'assistant');
    assert.ok(failed instanceof Response);
    assert.equal(failed.status, 503);
    assert.doesNotMatch(await failed.text(), /private diagnostic/);
  }
});

it('screens locally and shares only a padded lookup prefix with the fixed range service', async t => {
  const sample = 'a synthetic test passphrase';
  const digest = createHash('sha1').update(sample).digest('hex').toUpperCase();
  const prefix = digest.slice(0, 5);
  const suffix = digest.slice(5);
  let requests = 0;
  t.mock.method(globalThis, 'fetch', async (url: string, options: RequestInit) => {
    requests++;
    assert.equal(options.credentials, 'omit');
    assert.equal(options.redirect, 'error');
    if (url === '/api/security/password') {
      assert.deepEqual(JSON.parse(String(options.body)), { prefix });
      return range(post({ prefix }));
    }
    assert.equal(url, 'https://api.pwnedpasswords.com/range/' + prefix);
    assert.equal(new Headers(options.headers).get('Add-Padding'), 'true');
    return new Response(suffix + ':8\r\n' + 'B'.repeat(35) + ':0\r\n');
  });
  assert.equal(await compromised('x'.repeat(13), true), true);
  assert.equal(requests, 0);
  assert.equal(await compromised(sample, true), true);
  assert.equal(requests, 2);
  assert.equal((await range(post({ prefix: digest }))).status, 400);
});
