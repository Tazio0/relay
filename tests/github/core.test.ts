import assert from 'node:assert/strict';
import { createVerify, generateKeyPairSync } from 'node:crypto';
import { describe, it } from 'node:test';
import { createAppJwt, createInstallationTokenProvider } from '../../src/integrations/github/appAuth.ts';
import { classifyPath, unsupportedFormats } from '../../src/integrations/github/paths.ts';
import { parseRepositoryInput } from '../../src/integrations/github/repo.ts';
import { digestBody, signBody, verifyWebhookSignature } from '../../src/integrations/github/signature.ts';
import { planRefUpdate } from '../../src/integrations/github/apply.ts';
import { fakeGitHub, json, NOW, S } from './fixtures.ts';

describe('repository identifiers', () => {
  const good: [string, string][] = [
    ['parcelroom/orders-api', 'parcelroom/orders-api'],
    ['https://github.com/parcelroom/orders-api', 'parcelroom/orders-api'],
    ['https://github.com/parcelroom/orders-api/', 'parcelroom/orders-api'],
    ['https://github.com/parcelroom/orders-api.git', 'parcelroom/orders-api'],
    ['  https://www.github.com/Parcelroom/Orders.API?tab=readme#top ', 'Parcelroom/Orders.API'],
    ['a/b', 'a/b'],
  ];
  for (const [input, full] of good) it(`accepts ${JSON.stringify(input)}`, () => {
    const r = parseRepositoryInput(input);
    assert.ok(r.ok, r.ok ? '' : r.reason);
    if (r.ok) { assert.equal(r.fullName, full); assert.equal(r.url, `https://github.com/${full}`); }
  });
  const bad = [
    '', 'orders-api', 'a/b/c', '/a/b', 'a//b', 'http://github.com/a/b', 'https://gitlab.com/a/b', 'https://github.com.evil.example/a/b', 'https://evil.example/github.com/a/b',
    'https://user:pw@github.com/a/b', 'https://github.com:8443/a/b', 'git@github.com:a/b.git', 'ssh://github.com/a/b', 'file:///etc/passwd', 'javascript:alert(1)',
    'a/b c', 'a/\nb', 'a/b\tc', '-a/b', 'a_b/c', 'a/..', 'a/.', 'https://github.com/a/b/pulls/1', 'a/b;rm -rf', `a/${'x'.repeat(101)}`, `${'x'.repeat(40)}/b`, `x/${'y'.repeat(300)}`,
  ];
  for (const input of bad) it(`refuses ${JSON.stringify(input.slice(0, 40))}`, () => assert.equal(parseRepositoryInput(input).ok, false));
  it('never returns anything that is not a github.com address', () => {
    for (const input of [...good.map((g) => g[0]), ...bad]) {
      const r = parseRepositoryInput(input);
      if (r.ok) assert.match(r.url, /^https:\/\/github\.com\/[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/);
    }
  });
});

describe('path classification', () => {
  const cases: [string, string][] = [
    ['db/migrations/002_rename.sql', 'migration'], ['migrations/20261212_x.sql', 'migration'], ['db/migrate/1.sql', 'migration'], ['openapi.yaml', 'api-spec'], ['api/swagger.json', 'api-spec'],
    ['.github/workflows/ci.yml', 'workflow'], ['README.md', 'docs'], ['docs/orders.md', 'docs'], ['CHANGELOG.md', 'docs'], ['tests/orders.test.ts', 'test'], ['src/a.spec.js', 'test'],
    ['src/orders.ts', 'source'], ['assets/logo.svg', 'other'], ['schema.prisma', 'unsupported-schema'], ['db/changelog-master.xml', 'unsupported-schema'],
  ];
  for (const [p, k] of cases) it(`${p} is ${k}`, () => assert.equal(classifyPath(p), k));
  it('reports unsupported schema formats instead of ignoring them', () => assert.deepEqual(unsupportedFormats(['a.ts', 'schema.prisma', 'schema.prisma', 'x/db.changelog-1.yaml']), ['schema.prisma', 'x/db.changelog-1.yaml']));
});

describe('webhook signatures', () => {
  const body = Buffer.from(JSON.stringify({ zen: 'Keep it logically awesome.' }), 'utf8');
  const secret = 'It\'s a Secret to Everybody';
  const good = signBody(body, secret);
  it('accepts the signature of the exact raw bytes', () => assert.equal(verifyWebhookSignature(body, good, secret), true));
  it('refuses a different secret, a changed byte, a missing header and a wrong scheme', () => {
    assert.equal(verifyWebhookSignature(body, good, 'other'), false);
    assert.equal(verifyWebhookSignature(Buffer.from(body.toString().replace('Keep', 'Keap')), good, secret), false);
    assert.equal(verifyWebhookSignature(body, null, secret), false);
    assert.equal(verifyWebhookSignature(body, undefined, secret), false);
    assert.equal(verifyWebhookSignature(body, good.replace('sha256=', 'sha1='), secret), false);
    assert.equal(verifyWebhookSignature(body, good.toUpperCase(), secret), false);
    assert.equal(verifyWebhookSignature(body, good.slice(0, -2), secret), false);
    assert.equal(verifyWebhookSignature(body, good, ''), false);
  });
  it('is computed over bytes, not over re-serialised JSON', () => {
    const spaced = Buffer.from('{ "a" : 1 }');
    assert.equal(verifyWebhookSignature(spaced, signBody(spaced, secret), secret), true);
    assert.equal(verifyWebhookSignature(Buffer.from('{"a":1}'), signBody(spaced, secret), secret), false);
  });
  it('keeps only a digest of the payload', () => assert.match(digestBody(body), /^[0-9a-f]{64}$/));
});

describe('GitHub App authentication', () => {
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const now = Math.floor(NOW.getTime() / 1000);

  it('builds an RS256 token issued a minute in the past that lives under ten minutes', () => {
    const jwt = createAppJwt({ appId: '123456', privateKeyPem: pem, nowSeconds: now });
    const [h, p, sig] = jwt.split('.') as [string, string, string];
    assert.deepEqual(JSON.parse(Buffer.from(h, 'base64url').toString()), { alg: 'RS256', typ: 'JWT' });
    const claims = JSON.parse(Buffer.from(p, 'base64url').toString());
    assert.equal(claims.iss, '123456');
    assert.equal(claims.iat, now - 60);
    assert.ok(claims.exp - now < 600 && claims.exp > now);
    const v = createVerify('RSA-SHA256');
    v.update(`${h}.${p}`);
    assert.equal(v.verify(publicKey, Buffer.from(sig, 'base64url')), true);
  });
  it('refuses a non-numeric app id', () => assert.throws(() => createAppJwt({ appId: 'abc', privateKeyPem: pem, nowSeconds: now }), /numeric/));

  it('mints installation tokens narrowed to the approved repositories, caches them, and refreshes before expiry', async () => {
    let minted = 0;
    let t = NOW.getTime();
    const gh = fakeGitHub([{ method: 'POST', path: /^\/app\/installations\/9001\/access_tokens$/, reply: () => { minted += 1; return json(201, { token: `ghs_${minted}`, expires_at: new Date(t + 3600_000).toISOString() }); } }]);
    const tokens = createInstallationTokenProvider({ appId: '1', privateKeyPem: pem, fetch: gh.fetch, now: () => new Date(t) });
    assert.equal(await tokens.get({ installationId: 9001, repositoryIds: [2, 1] }), 'ghs_1');
    assert.equal(await tokens.get({ installationId: 9001, repositoryIds: [1, 2] }), 'ghs_1', 'same selection, same token');
    assert.equal(await tokens.get({ installationId: 9001, repositoryIds: [1] }), 'ghs_2', 'a different selection is a different token');
    const req = gh.log[0]!;
    assert.deepEqual(JSON.parse(req.body ?? ''), { repository_ids: [2, 1] });
    assert.match(req.headers.authorization ?? '', /^Bearer ey/);
    assert.equal(req.headers['x-github-api-version'], '2022-11-28');
    t += 3600_000 - 30_000;
    assert.equal(await tokens.get({ installationId: 9001, repositoryIds: [1, 2] }), 'ghs_3', 'refreshed with under a minute left');
    await assert.rejects(tokens.get({ installationId: 9001, repositoryIds: [] }), /at least one approved repository/);
  });
  it('fails loudly when GitHub refuses to mint a token', async () => {
    const gh = fakeGitHub([{ method: 'POST', path: /access_tokens$/, reply: () => json(403, { message: 'nope' }) }]);
    const tokens = createInstallationTokenProvider({ appId: '1', privateKeyPem: pem, fetch: gh.fetch, now: () => NOW });
    await assert.rejects(tokens.get({ installationId: 9001, repositoryIds: [1] }), /HTTP 403/);
  });
});

describe('what a branch event means (mirrors record_ref_update in SQL)', () => {
  const u = (o: Partial<{ before: string | null; after: string | null; forced: boolean; deleted: boolean }>) =>
    ({ type: 'ref-update', factKey: 'k', occurredAt: '', installationId: 1, repoId: 1, repoFullName: 'a/b', ref: 'main', refKind: 'branch', before: S('b'), after: S('c'), created: false, deleted: false, forced: false, paths: [], pathsTruncated: false, summary: '', ...o }) as Parameters<typeof planRefUpdate>[1];
  const cases: [string, { monitored: boolean; head: string | null }, Parameters<typeof u>[0], string][] = [
    ['a branch nobody monitors', { monitored: false, head: null }, {}, 'ignore'],
    ['first sight, no baseline', { monitored: true, head: null }, {}, 'resync'],
    ['a contiguous update', { monitored: true, head: S('b') }, {}, 'record'],
    ['the same revision twice', { monitored: true, head: S('c') }, {}, 'ignore'],
    ['a gap or out-of-order event', { monitored: true, head: S('b') }, { before: S('x') }, 'resync'],
    ['a force-push', { monitored: true, head: S('b') }, { forced: true }, 'resync'],
    ['a force-push to the same head', { monitored: true, head: S('c') }, { forced: true }, 'resync'],
    ['a deleted ref', { monitored: true, head: S('b') }, { deleted: true, after: null }, 'drop'],
  ];
  for (const [name, stored, ev, want] of cases) it(name, () => assert.equal(planRefUpdate(stored, u(ev)).action, want));
});
