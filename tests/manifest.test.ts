import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import Ajv2020 from 'ajv/dist/2020.js';
import { parseJson } from '../src/domain/json.ts';
import { globMatches, normalizePath, patternProblem } from '../src/domain/glob.ts';
import { LIMITS, mapChangedPaths, manifestToGraph, parseManifest } from '../src/domain/manifest.ts';
import { analyze } from '../src/domain/analysis.ts';
import { evaluateReadiness } from '../src/domain/readiness.ts';
import type { Change } from '../src/domain/types.ts';

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const parcelroom = read('tests/fixtures/manifests/parcelroom.relay.json');
const webApp = read('tests/fixtures/manifests/web-app.relay.json');
const schema = JSON.parse(read('schemas/relay.manifest.v1.schema.json'));

function mutate(fn: (m: Record<string, unknown>) => void): string {
  const m = JSON.parse(parcelroom) as Record<string, unknown>;
  fn(m);
  return JSON.stringify(m, null, 2);
}
const errorsOf = (text: string) => {
  const r = parseManifest(text);
  assert.equal(r.ok, false, 'expected the manifest to be rejected');
  return r.ok ? [] : r.errors;
};

test('JSON: positions are line and column, 1-based', () => {
  const r = parseJson('{\n  "a": [1,\n    true]\n}');
  assert.ok(r.ok);
  if (!r.ok) return;
  assert.deepEqual(r.positions.get('/a'), { line: 2, column: 8 });
  assert.deepEqual(r.positions.get('/a/1'), { line: 3, column: 5 });
  assert.deepEqual(r.positions.get('/a#key'), { line: 2, column: 3 });
});

test('JSON: syntax errors say where and what', () => {
  const cases: [string, RegExp, number, number][] = [
    ['{"a": 1,}', /Expected a property name/, 1, 9],
    ['{"a" 1}', /Expected ":" after "a"/, 1, 6],
    ['[1, 2', /Expected "," or "\]" but found end of file/, 1, 6],
    ['{"a": "x\ny"}', /Control characters/, 1, 9],
    ['{"a": tru}', /Unexpected/, 1, 7],
    ['{"a": 1} x', /after the end/, 1, 10],
    ['{"a": "\\q"}', /Invalid escape/, 1, 8],
    ['{"a": 1e999}', /out of range/, 1, 7],
    ['', /Unexpected end of file/, 1, 1],
  ];
  for (const [text, message, line, column] of cases) {
    const r = parseJson(text);
    assert.equal(r.ok, false, text);
    if (!r.ok) {
      assert.match(r.error.message, message, text);
      assert.equal(r.error.line, line, `${text} line`);
      assert.equal(r.error.column, column, `${text} column`);
    }
  }
});

test('JSON: duplicate keys, prototype keys and deep nesting are refused', () => {
  const dupe = parseJson('{"a":1,"a":2}');
  assert.ok(!dupe.ok && /Duplicate property "a"/.test(dupe.error.message));
  const proto = parseJson('{"__proto__":{"x":1}}');
  assert.ok(!proto.ok && /not allowed/.test(proto.error.message));
  const deep = parseJson('['.repeat(40) + ']'.repeat(40));
  assert.ok(!deep.ok && /deeper than 16/.test(deep.error.message));
  assert.ok(parseJson('﻿{"ok":true}').ok);
  // a million-character array of numbers is parsed without recursion problems
  assert.ok(parseJson(`[${'1,'.repeat(200000)}1]`).ok);
});

test('both shipped examples are valid against the JSON Schema and against the validator', () => {
  const ajv = new Ajv2020({ allErrors: true, strict: false });
  const validate = ajv.compile(schema);
  for (const [name, text] of [['parcelroom', parcelroom], ['web-app', webApp]] as const) {
    assert.equal(validate(JSON.parse(text)), true, `${name}: ${JSON.stringify(validate.errors)}`);
    const r = parseManifest(text);
    assert.equal(r.ok, true, `${name}: ${JSON.stringify(r.ok ? [] : r.errors)}`);
  }
});

test('the repository root manifest is valid and keeps architectural links proposed', () => {
  const text = read('.relay.json');
  const parsed = parseManifest(text);
  assert.ok(parsed.ok, parsed.ok ? '' : JSON.stringify(parsed.errors));
  if (!parsed.ok) return;
  assert.ok(parsed.manifest.resources.some((r) => r.paths.includes('src/live/**')));
  assert.ok(parsed.manifest.dependencies.length > 0);
  assert.ok(parsed.manifest.dependencies.every((d) => d.confidence === 'inferred'));
});

test('the schema and the validator agree on a set of broken manifests', () => {
  const ajv = new Ajv2020({ allErrors: true, strict: false });
  const validate = ajv.compile(schema);
  const broken: Record<string, (m: Record<string, unknown>) => void> = {
    'wrong version': (m) => { m.relay = 2; },
    'missing project': (m) => { delete m.project; },
    'unknown top-level key': (m) => { m.extra = true; },
    'empty resources': (m) => { m.resources = []; },
    'bad id': (m) => { (m.resources as { id: string }[])[0]!.id = 'Bad Id'; },
    'bad kind': (m) => { (m.resources as { kind: string }[])[0]!.kind = 'banana'; },
    'absolute path pattern': (m) => { (m.resources as { paths: string[] }[])[0]!.paths = ['/etc/passwd']; },
    'dot-dot path pattern': (m) => { (m.resources as { paths: string[] }[])[0]!.paths = ['../x']; },
    'bad confidence': (m) => { (m.dependencies as { confidence: string }[])[0]!.confidence = 'sure'; },
    'dependency without evidence': (m) => { delete (m.dependencies as Record<string, unknown>[])[0]!.evidence; },
    'bad gate kind': (m) => { (m.gates as { kind: string }[])[0]!.kind = 'magic'; },
  };
  for (const [name, fn] of Object.entries(broken)) {
    const text = mutate(fn);
    assert.equal(validate(JSON.parse(text)), false, `schema should reject: ${name}`);
    assert.equal(parseManifest(text).ok, false, `validator should reject: ${name}`);
  }
});

test('semantic errors name the path, the line and the column', () => {
  const text = mutate((m) => {
    (m.dependencies as { to: string }[])[1]!.to = 'nowhere';
  });
  const e = errorsOf(text).find((x) => x.path === '/dependencies/1/to')!;
  assert.match(e.message, /"nowhere", which is not a listed resource/);
  assert.equal(text.split('\n')[e.line - 1]!.includes('"nowhere"'), true);
  assert.ok(e.column > 1);
});

test('duplicates, self-dependencies, unknown properties and gate cycles are all caught', () => {
  assert.ok(errorsOf(mutate((m) => { (m.resources as { id: string }[])[1]!.id = 'schema'; })).some((x) => /Duplicate resource id/.test(x.message)));
  assert.ok(errorsOf(mutate((m) => { (m.dependencies as { to: string }[])[0]!.to = 'schema'; })).some((x) => /depend on itself/.test(x.message)));
  assert.ok(errorsOf(mutate((m) => { (m.dependencies as unknown[]).push({ from: 'schema', to: 'api', evidence: 'again', kind: 'declares' }); })).some((x) => /Duplicate dependency/.test(x.message)));
  assert.ok(errorsOf(mutate((m) => { (m.resources as Record<string, unknown>[])[0]!.colour = 'red'; })).some((x) => /Unknown property "colour"/.test(x.message)));
  assert.ok(errorsOf(mutate((m) => { (m.gates as { after?: string[] }[])[0]!.after = ['lead-signoff']; })).some((x) => /cycle/.test(x.message)));
  assert.ok(errorsOf(mutate((m) => { (m.gates as { covers: string[] }[])[0]!.covers = ['ghost']; })).some((x) => /"ghost"/.test(x.message)));
});

test('size, count and length limits hold', () => {
  const huge = ' '.repeat(LIMITS.bytes + 1);
  assert.match(errorsOf(huge)[0]!.message, /limit is 256 KiB/);
  const many = mutate((m) => {
    m.resources = Array.from({ length: LIMITS.resources + 1 }, (_, i) => ({ id: `r${i}`, label: 'x', kind: 'file' }));
    m.dependencies = [];
    m.gates = [];
  });
  assert.ok(errorsOf(many).some((x) => /At most 1000 resources/.test(x.message)));
  assert.ok(errorsOf(mutate((m) => { (m.resources as { label: string }[])[0]!.label = 'x'.repeat(121); })).some((x) => /label/.test(x.path)));
  assert.ok(errorsOf(mutate((m) => { (m.resources as { paths: string[] }[])[0]!.paths = Array.from({ length: 21 }, (_, i) => `p${i}/**`); })).some((x) => /At most 20 path patterns/.test(x.message)));
  assert.ok(errorsOf(mutate((m) => { (m.dependencies as { evidence: string }[])[0]!.evidence = 'e'.repeat(201); })).some((x) => /evidence/.test(x.path)));
});

test('warnings do not block: unmapped resources and disconnected resources are called out', () => {
  const r = parseManifest(parcelroom);
  assert.ok(r.ok);
  const messages = r.warnings.map((w) => w.message).join('\n');
  assert.match(messages, /"release" has no "paths"/);
  assert.match(messages, /"brand" has no dependencies in either direction/);
});

test('the Parcelroom manifest reproduces the demo numbers: changed schema path -> five affected', () => {
  const r = parseManifest(parcelroom);
  assert.ok(r.ok);
  if (!r.ok) return;
  const map = mapChangedPaths(r.manifest, ['db/migrations/0007_rename_order_total.sql']);
  assert.deepEqual(map.roots, ['schema']);
  const g = manifestToGraph(r.manifest);
  const change: Change = { id: 'c1', origin: 'manifest-import', summary: 'imported paths', type: 'unknown', resources: map.roots, head: 'upload', observedAt: '2026-12-12T10:00:00Z', coverage: 'complete' };
  const a = analyze({ resources: g.resources, dependencies: g.dependencies, changes: [change] });
  assert.deepEqual(a.affected.map((x) => x.id).sort(), ['api', 'docs', 'release', 'tests', 'ui']);
  assert.equal(a.counts.confirmed, 4);
  assert.equal(a.counts.inferred, 1);
  assert.equal(g.policy?.gates.length, 3);
  // readiness for an uploaded manifest has no candidate and no evidence: it can say so, never "ready"
  const ready = evaluateReadiness({ policy: g.policy, candidate: null, evidence: [], work: [], analysis: a, findings: [] });
  assert.equal(ready.status, 'unconfigured');
});

test('changed paths: unmapped paths are reported, bad paths are rejected, duplicates collapse', () => {
  const r = parseManifest(parcelroom);
  assert.ok(r.ok);
  if (!r.ok) return;
  const map = mapChangedPaths(r.manifest, ['web/checkout/total.tsx', 'web/checkout/total.tsx', 'README.md', './src/orders/serializer.ts', '/etc/passwd', '../escape', 'a\u0000b', '']);
  assert.deepEqual(map.roots, ['api', 'ui']);
  assert.deepEqual(map.unmapped, ['README.md']);
  assert.deepEqual(map.rejected, ['/etc/passwd', '../escape', 'a\u0000b']);
  assert.equal(map.mapped.length, 2);
  assert.equal(map.tooMany, false);
  assert.equal(mapChangedPaths(r.manifest, Array.from({ length: LIMITS.changedPaths + 1 }, (_, i) => `x/${i}`)).tooMany, true);
  // an analysis of only-unmapped changes must say so rather than "nothing affected"
  const none = mapChangedPaths(r.manifest, ['README.md']);
  assert.deepEqual(none.roots, []);
  assert.deepEqual(none.unmapped, ['README.md']);
});

test('glob: *, ?, ** and directory prefixes', () => {
  const yes: [string, string][] = [
    ['src/**', 'src/a/b/c.ts'], ['src/**', 'src/a.ts'], ['**/*.ts', 'a/b/c.ts'], ['**/*.ts', 'c.ts'], ['src/*.ts', 'src/a.ts'],
    ['src/a?.ts', 'src/ab.ts'], ['docs/', 'docs/x/y.md'], ['a/**/z', 'a/z'], ['a/**/z', 'a/b/c/z'], ['*.md', 'README.md'], ['assets/brand/**', 'assets/brand/logo.svg'],
  ];
  const no: [string, string][] = [
    ['src/*.ts', 'src/a/b.ts'], ['src/a?.ts', 'src/a.ts'], ['*.md', 'docs/README.md'], ['src/**', 'srcx/a.ts'], ['a/**/z', 'a/b/y'], ['docs/', 'docs'],
  ];
  for (const [p, f] of yes) assert.equal(globMatches(p, f), true, `${p} should match ${f}`);
  for (const [p, f] of no) assert.equal(globMatches(p, f), false, `${p} should not match ${f}`);
  assert.equal(normalizePath('./a//b/c'), 'a/b/c');
  assert.equal(normalizePath('a/../b'), null);
});

test('glob: hostile patterns cannot cause catastrophic backtracking', () => {
  const pattern = `${'*a'.repeat(30)}*b`; // 61 characters, classic exponential trap for naive matchers
  const path = `${'a'.repeat(400)}`;
  const t0 = performance.now();
  assert.equal(globMatches(pattern, path), false);
  assert.equal(globMatches('**/'.repeat(30) + 'z', `${'a/'.repeat(120)}y`), false);
  assert.ok(performance.now() - t0 < 1000, `took ${performance.now() - t0} ms`);
  for (const bad of ['', '/abs', 'a\\b', '../x', 'a/**b', 'a/{x,y}', 'a/[x]', 'x'.repeat(201), '!neg']) assert.notEqual(patternProblem(bad), null, JSON.stringify(bad));
  assert.equal(patternProblem('src/**/*.test.ts'), null);
});
