import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { GitHubClient, nextLink, ProviderError } from '../../src/integrations/github/client.ts';
import { fakeGitHub, json, ok, NOW, type Route } from './fixtures.ts';

/** A client on a fake clock whose sleeps are recorded instead of waited. */
function make(routes: Route[], o: Partial<ConstructorParameters<typeof GitHubClient>[0]> = {}) {
  const gh = fakeGitHub(routes);
  const sleeps: number[] = [];
  let t = NOW.getTime();
  const client = new GitHubClient({ fetch: gh.fetch, token: async () => 'tok', sleep: async (ms) => { sleeps.push(ms); t += ms; }, now: () => t, ...o });
  return { client, gh, sleeps, clock: () => t };
}
const resetIn = (s: number) => String(Math.floor(NOW.getTime() / 1000) + s);
const kind = (p: Promise<unknown>) => p.then(() => 'resolved', (e) => (e instanceof ProviderError ? e.kind : `other:${(e as Error).message}`));

describe('GitHub client', () => {
  it('sends the documented headers, pins the API version, and never leaks the token into the URL', async () => {
    const { client, gh } = make([{ path: /^\/repos\/a\/b$/, reply: () => ok({ id: 1 }, { 'x-ratelimit-remaining': '4999', 'x-ratelimit-reset': resetIn(3000) }) }]);
    await client.get('/repos/a/b', { x: 1, y: undefined });
    const r = gh.log[0]!;
    assert.equal(r.headers.authorization, 'Bearer tok');
    assert.equal(r.headers.accept, 'application/vnd.github+json');
    assert.equal(r.headers['x-github-api-version'], '2022-11-28');
    assert.equal(r.headers['user-agent'], 'relay-release-readiness');
    assert.equal(r.url, 'https://api.github.com/repos/a/b?x=1');
    assert.equal(r.headers['content-type'], undefined);
    assert.deepEqual(client.rate, { remaining: 4999, resetAtMs: (Number(resetIn(3000))) * 1000 });
  });
  it('lets the API version be overridden in one place', async () => {
    const { client, gh } = make([{ path: /./, reply: () => ok({}) }], { apiVersion: '2026-03-10' });
    await client.get('/rate_limit');
    assert.equal(gh.log[0]!.headers['x-github-api-version'], '2026-03-10');
  });
  it('refuses unsafe paths instead of building a request', async () => {
    const { client, gh } = make([{ path: /./, reply: () => ok({}) }]);
    for (const p of ['repos/a/b', '/repos/a b', '/repos/../admin', '/repos/a?x=1', '/repos/a#f', 'https://evil.example/x', '/repos/a\n/b']) assert.equal(await kind(client.get(p)), 'invalid', p);
    assert.equal(gh.log.length, 0);
  });
  it('returns null for 204 and reads JSON for 200', async () => {
    const { client } = make([{ path: /\/none$/, reply: () => ({ status: 204, text: '' }) }, { path: /\/some$/, reply: () => ok({ a: 1 }) }]);
    assert.equal(await client.get('/none'), null);
    assert.deepEqual(await client.get('/some'), { a: 1 });
  });

  describe('pagination', () => {
    const pages = (n: number): Route => ({ path: /^\/things$/, reply: (_m, req) => {
      const page = Number(req.query.get('page') ?? '1');
      const link = page < n ? `<https://api.github.com/things?per_page=100&page=${page + 1}>; rel="next", <https://api.github.com/things?page=${n}>; rel="last"` : '';
      return ok([{ page }], link ? { link } : undefined);
    } });
    it('follows Link rel="next" to the end and asks for full pages', async () => {
      const { client, gh } = make([pages(3)]);
      const r = await client.paginate<{ page: number }>('/things');
      assert.deepEqual([r.items.map((i) => i.page), r.pages, r.truncated], [[1, 2, 3], 3, false]);
      assert.equal(gh.log[0]!.query.get('per_page'), '100');
    });
    it('stops at the page budget and says it did', async () => {
      const { client } = make([pages(9)]);
      const r = await client.paginate('/things', {}, undefined, 2);
      assert.deepEqual([r.items.length, r.pages, r.truncated], [2, 2, true]);
    });
    it('reads envelopes such as { check_runs: [...] }', async () => {
      const { client } = make([{ path: /runs$/, reply: () => ok({ total_count: 2, check_runs: [1, 2] }) }]);
      assert.deepEqual((await client.paginate('/runs', {}, (b) => (b as { check_runs: number[] }).check_runs)).items, [1, 2]);
    });
    it('refuses to follow a next link that leaves api.github.com, and sends nothing there', async () => {
      const { client, gh } = make([{ path: /^\/things$/, reply: () => ok([1], { link: '<https://evil.example/steal?page=2>; rel="next"' }) }]);
      assert.equal(await kind(client.paginate('/things')), 'unexpected');
      assert.equal(gh.log.length, 1);
    });
    it('rejects a list that is not a list', async () => {
      const { client } = make([{ path: /./, reply: () => ok({ nope: true }) }]);
      assert.equal(await kind(client.paginate('/x')), 'unexpected');
    });
    it('parses Link headers', () => {
      assert.equal(nextLink('<https://api.github.com/a?page=2>; rel="next", <https://api.github.com/a?page=9>; rel="last"'), 'https://api.github.com/a?page=2');
      assert.equal(nextLink('<https://api.github.com/a?page=1>; rel="prev"'), null);
      assert.equal(nextLink(null), null);
    });
  });

  describe('rate limits (documented behaviour)', () => {
    it('primary limit: waits for x-ratelimit-reset, then retries', async () => {
      let calls = 0;
      const { client, sleeps } = make([{ path: /./, reply: () => (++calls === 1 ? json(403, { message: 'API rate limit exceeded' }, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': resetIn(5) }) : ok({ done: true })) }]);
      assert.deepEqual(await client.get('/x'), { done: true });
      assert.deepEqual(sleeps, [6000], 'reset time plus a second of margin');
    });
    it('primary limit with a distant reset is not slept through: the caller re-queues with a retry time', async () => {
      const { client, sleeps } = make([{ path: /./, reply: () => json(429, {}, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': resetIn(3600) }) }]);
      const err = await client.get('/x').catch((e) => e as ProviderError);
      assert.ok(err instanceof ProviderError);
      assert.equal(err.kind, 'rate-limited');
      assert.equal(err.retryAt, NOW.getTime() + 3601_000);
      assert.deepEqual(sleeps, []);
    });
    it('secondary limit: retry-after wins, and repeated failure backs off then gives up', async () => {
      let calls = 0;
      const first = make([{ path: /./, reply: () => (++calls === 1 ? json(403, { message: 'You have exceeded a secondary rate limit.' }, { 'retry-after': '3' }) : ok({ ok: 1 })) }]);
      assert.deepEqual(await first.client.get('/x'), { ok: 1 });
      assert.deepEqual(first.sleeps, [3000]);
      const stuck = make([{ path: /./, reply: () => json(403, { message: 'secondary rate limit' }, { 'retry-after': '2' }) }], { maxRetries: 3 });
      assert.equal(await kind(stuck.client.get('/x')), 'rate-limited');
      assert.deepEqual(stuck.sleeps, [2000, 2000, 4000], 'at least doubling the wait each time');
    });
    it('secondary limit without hints waits at least a minute, or defers if that is too long', async () => {
      const route: Route = { path: /./, reply: () => json(403, { message: 'secondary rate limit' }) };
      const short = make([route], { maxWaitMs: 30_000 });
      assert.equal(await kind(short.client.get('/x')), 'rate-limited');
      assert.deepEqual(short.sleeps, []);
      let n = 0;
      const long = make([{ path: /./, reply: () => (++n === 1 ? json(403, { message: 'secondary rate limit' }) : ok({})) }], { maxWaitMs: 120_000 });
      await long.client.get('/x');
      assert.deepEqual(long.sleeps, [60_000]);
    });
    it('a plain 403 is a permission problem, not a rate limit', async () => {
      const { client, sleeps } = make([{ path: /./, reply: () => json(403, { message: 'Resource not accessible by integration' }, { 'x-ratelimit-remaining': '4000' }) }]);
      assert.equal(await kind(client.get('/x')), 'forbidden');
      assert.deepEqual(sleeps, []);
    });
  });

  describe('failures', () => {
    it('retries server errors with growing waits, then reports the provider as unavailable', async () => {
      let n = 0;
      const flaky = make([{ path: /./, reply: () => (++n <= 2 ? json(502, {}) : ok({ fine: 1 })) }]);
      assert.deepEqual(await flaky.client.get('/x'), { fine: 1 });
      assert.deepEqual(flaky.sleeps, [500, 1000]);
      const down = make([{ path: /./, reply: () => json(503, {}) }]);
      assert.equal(await kind(down.client.get('/x')), 'unavailable');
      assert.deepEqual(down.sleeps, [500, 1000, 2000]);
    });
    it('retries a network error, then gives up', async () => {
      const sleeps: number[] = [];
      let calls = 0;
      const client = new GitHubClient({ fetch: async () => { calls += 1; throw new Error('ECONNRESET'); }, token: async () => 't', sleep: async (ms) => { sleeps.push(ms); } });
      assert.equal(await kind(client.get('/x')), 'unavailable');
      assert.equal(calls, 4);
    });
    it('maps statuses to typed errors that carry no response body', async () => {
      const table: [number, string][] = [[401, 'unauthorized'], [404, 'not-found'], [410, 'not-found'], [409, 'invalid'], [422, 'invalid'], [451, 'forbidden'], [418, 'unexpected']];
      for (const [status, want] of table) {
        const { client } = make([{ path: /./, reply: () => json(status, { message: 'secret detail xyz' }) }]);
        const err = await client.get('/x').catch((e) => e as ProviderError);
        assert.equal((err as ProviderError).kind, want, String(status));
        assert.ok(!String((err as Error).message).includes('secret detail'));
      }
    });
    it('treats a non-JSON success as unexpected', async () => {
      const { client } = make([{ path: /./, reply: () => ({ status: 200, text: '<html>' }) }]);
      assert.equal(await kind(client.get('/x')), 'unexpected');
    });
  });

  describe('GraphQL', () => {
    const gql = (reply: unknown) => make([{ method: 'POST', path: /^\/graphql$/, reply: () => ok(reply) }]);
    it('posts a query with variables and returns data', async () => {
      const { client, gh } = gql({ data: { viewer: { login: 'x' } } });
      assert.deepEqual(await client.graphql('query($a:Int){viewer{login}}', { a: 1 }), { viewer: { login: 'x' } });
      assert.deepEqual(JSON.parse(gh.log[0]!.body ?? ''), { query: 'query($a:Int){viewer{login}}', variables: { a: 1 } });
      assert.equal(gh.log[0]!.headers['content-type'], 'application/json');
    });
    it('maps GraphQL errors to typed ones', async () => {
      const cases: [unknown, string][] = [
        [{ errors: [{ type: 'RATE_LIMITED', message: 'x' }] }, 'rate-limited'], [{ errors: [{ type: 'FORBIDDEN' }] }, 'forbidden'],
        [{ errors: [{ message: 'Resource not accessible by integration' }] }, 'forbidden'], [{ errors: [{ type: 'NOT_FOUND' }] }, 'not-found'], [{ errors: [{ type: 'OTHER' }] }, 'unexpected'], [{}, 'unexpected'],
      ];
      for (const [reply, want] of cases) assert.equal(await kind(gql(reply).client.graphql('q', {})), want);
    });
  });
});
