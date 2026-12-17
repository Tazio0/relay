import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { sourceState, summariseSources, COVERAGE_TABLE, STATE_WORDS, STALE_AFTER_MS, type CoverageRow, type SourceState } from '../../src/domain/coverage.ts';
import { CALLBACK_PATH, EVENTS, MAX_PAYLOAD_BYTES, PERMISSIONS, WEBHOOK_PATH } from '../../src/integrations/github/constants.ts';
import { ENV_VARS, buildAppManifest } from '../../src/integrations/github/manifest.ts';
import { NOW } from './fixtures.ts';

const file = (p: string) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');

describe('GitHub App settings template', () => {
  const m = buildAppManifest('https://your-app.example') as { default_permissions: Record<string, string>; default_events: string[]; callback_urls: string[]; hook_attributes: { url: string; active: boolean }; [k: string]: unknown };
  it('matches the committed template exactly, so docs and code cannot drift', () => assert.deepEqual(JSON.parse(file('docs/github-app.manifest.json')), m));
  it('asks for read access only, and only for what a documented feature uses', () => {
    assert.ok(Object.values(m.default_permissions).every((v) => v === 'read'));
    assert.deepEqual(Object.keys(m.default_permissions).sort(), Object.keys(PERMISSIONS).sort());
    for (const p of Object.values(PERMISSIONS)) assert.ok(p.why.length > 20, 'each permission says why it is needed');
  });
  it('uses the exact callback and webhook paths, the install callback first, and a private app', () => {
    assert.deepEqual(m.callback_urls, [`https://your-app.example${CALLBACK_PATH}`, 'https://your-app.example/api/providers/github']);
    assert.equal(m.hook_attributes.url, `https://your-app.example${WEBHOOK_PATH}`);
    assert.equal(m.hook_attributes.active, true);
    assert.equal(m.request_oauth_on_install, true);
    assert.equal(m.public, false);
    assert.deepEqual(m.default_events, [...EVENTS]);
    assert.ok(MAX_PAYLOAD_BYTES <= 25 * 1024 * 1024, 'we never accept more than the provider would send');
  });
  it('keeps the local homepage and both callbacks without registering a webhook', () => {
    for (const origin of ['http://localhost:3150', 'http://127.0.0.1:3000']) {
      const local = buildAppManifest(origin);
      assert.equal(local.url, origin);
      assert.equal(local.public, false);
      assert.equal('hook_attributes' in local, false);
      assert.deepEqual(local.default_events, []);
      assert.deepEqual(local.callback_urls, [origin + CALLBACK_PATH, origin + '/api/providers/github']);
      assert.deepEqual(local.default_permissions, m.default_permissions);
    }
  });
  it('supports installation on other accounts without changing read permissions', () => {
    const external = buildAppManifest('https://relay.example.org', undefined, true);
    assert.equal(external.public, true);
    assert.deepEqual(external.default_permissions, m.default_permissions);
    for (const url of ['http://localhost:3000', 'https://your-app.example', 'https://host/path', 'https://me@host']) {
      assert.throws(() => buildAppManifest(url, undefined, true));
    }
  });
  it('requires https, except for localhost', () => {
    assert.throws(() => buildAppManifest('http://relay.example'));
    assert.throws(() => buildAppManifest('ftp://relay.example'));
    assert.doesNotThrow(() => buildAppManifest('http://localhost:3000'));
  });
  it('lists every environment variable by name only, and the example file holds no values', () => {
    const example = file('.env.example');
    for (const v of ENV_VARS) assert.match(example, new RegExp(`^${v.name}=$`, 'm'), `${v.name} is in .env.example, empty`);
    for (const name of ['AMPLIFY_BACKEND_URL', 'AMPLIFY_BACKEND_PUBLISHABLE_KEY']) assert.match(example, new RegExp(`^${name}=$`, 'm'));
    assert.ok(!/^[A-Z_]+=\S+/m.test(example.replace(/^#.*$/gm, '')), 'no variable has a value');
    assert.ok(!/BEGIN (RSA |EC )?PRIVATE KEY/.test(example + JSON.stringify(m)));
  });
});

describe('source states', () => {
  const row = (status: CoverageRow['status'], extra: Partial<CoverageRow> = {}): CoverageRow => ({ kind: 'issues', label: 'Issues and milestones', status, counted: 3, detail: 'detail', ...extra });
  const at = (ms: number) => new Date(NOW.getTime() + ms).toISOString();
  const base = { repoStatus: 'active' as const, syncing: false, lastSuccessAt: at(-3600_000), now: NOW };
  const cases: [string, Parameters<typeof sourceState>[0], SourceState][] = [
    ['disconnected beats everything', { ...base, row: row('covered'), repoStatus: 'disconnected', syncing: true }, 'disconnected'],
    ['access removed', { ...base, row: row('covered'), repoStatus: 'access-removed' }, 'permission-required'],
    ['installation removed', { ...base, row: row('covered'), installationStatus: 'removed' }, 'permission-required'],
    ['installation suspended', { ...base, row: row('covered'), installationStatus: 'suspended' }, 'permission-required'],
    ['permission refused', { ...base, row: row('permission-required', { needs: 'Issues: read' }) }, 'permission-required'],
    ['unsupported', { ...base, row: row('unsupported') }, 'unsupported'],
    ['syncing', { ...base, row: row('covered'), syncing: true }, 'syncing'],
    ['never read', { ...base, row: row('covered'), lastSuccessAt: null }, 'stale'],
    ['not read for over a day', { ...base, row: row('covered'), lastSuccessAt: at(-STALE_AFTER_MS - 1000) }, 'stale'],
    ['limited', { ...base, row: row('limited') }, 'limited'],
    ['current', { ...base, row: row('covered') }, 'current'],
  ];
  for (const [name, input, want] of cases) it(name, () => {
    const v = sourceState(input);
    assert.equal(v.state, want);
    assert.ok(v.nextAction.length > 10);
    if (want === 'current') assert.deepEqual(v.omissions, []);
    if (['limited', 'permission-required', 'unsupported'].includes(want) && input.repoStatus === 'active' && !input.installationStatus) assert.ok(v.omissions.length > 0, 'an omission is always stated');
  });
  it('tells the person which permission to approve', () => {
    assert.match(sourceState({ ...base, row: row('permission-required', { needs: 'Issues: read' }) }).nextAction, /Approve the .* permission/);
    assert.match(sourceState({ ...base, row: row('limited', { needs: 'Actions: read' }) }).nextAction, /Approve the Actions: read permission/);
  });
  it('summarises a repository by its worst source', () => {
    assert.equal(summariseSources(['current', 'limited', 'stale']), 'stale');
    assert.equal(summariseSources(['current', 'permission-required', 'stale']), 'permission-required');
    assert.equal(summariseSources(['current', 'current']), 'current');
    assert.equal(summariseSources([]), 'stale');
  });
  it('shows every state with a distinct word and a distinct shape, never colour alone', () => {
    const w = Object.values(STATE_WORDS);
    assert.equal(w.length, 7);
    assert.equal(new Set(w.map((x) => x.label)).size, 7);
    assert.equal(new Set(w.map((x) => x.shape)).size, 7);
  });
  it('keeps the coverage table, the database check constraints and the state names in step', () => {
    const sql = file('migrations/20261212170100_sources_and_graph.sql');
    const sources = /create table public\.sources \(([\s\S]*?)\n\);/.exec(sql)?.[1] ?? '';
    const kinds = [...(/kind text not null check \(kind in \(([^)]*)\)/.exec(sources)?.[1] ?? '').matchAll(/'([a-z_]+)'/g)].map((m) => m[1]!).sort();
    const states = [...(/state text not null check \(state in \(([^)]*)\)/.exec(sources)?.[1] ?? '').matchAll(/'([a-z-]+)'/g)].map((m) => m[1]!).sort();
    assert.deepEqual(COVERAGE_TABLE.map((r) => r.kind).sort(), kinds);
    assert.deepEqual(Object.keys(STATE_WORDS).sort(), states);
    for (const r of COVERAGE_TABLE) for (const f of ['reads', 'permission', 'events', 'bounds'] as const) assert.ok(r[f].length >= 4, `${r.kind}.${f}`);
  });
});
