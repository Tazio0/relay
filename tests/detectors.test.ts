import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { detectImports, detectMigrationReferences, detectRouteReferences, extractApiRoutes, extractMigrationObjects, relationsToEdges } from '../src/domain/detectors.ts';
import { parseManifest } from '../src/domain/manifest.ts';
import { analyze } from '../src/domain/analysis.ts';
import { manifestToGraph } from '../src/domain/manifest.ts';

const f = (path: string, content: string) => ({ path, content });

test('imports: relative specifiers resolve to files in the snapshot; packages and aliases do not', () => {
  const r = detectImports([
    f('src/a.ts', "import { b } from './b';\nimport x from 'react';\nimport y from '@/alias/z';\nexport * from './dir';\nconst c = await import('../lib/c.js');"),
    f('src/b.ts', 'export const b = 1;'),
    f('src/dir/index.tsx', 'export {}'),
    f('lib/c.ts', 'export {}'),
  ]);
  assert.deepEqual(r.relations.map((x) => `${x.from} -> ${x.to}`), ['lib/c.ts -> src/a.ts', 'src/b.ts -> src/a.ts', 'src/dir/index.tsx -> src/a.ts']);
  assert.equal(r.unresolved, 2);
  assert.equal(r.relations[0]!.line, 5);
  assert.match(r.relations[1]!.evidence, /^src\/a\.ts:1 imports src\/b\.ts$/);
});

test('imports: comments are ignored, self-imports and escapes from the repository are not edges', () => {
  const r = detectImports([
    f('a.ts', "// import './b'\n/* import './b' */\n/*\nimport './b'\n*/\nimport './self';\nimport '../outside';"),
    f('b.ts', ''),
    f('self.ts', "import './self'"),
  ]);
  // only the real, uncommented import of ./self counts; self.ts importing itself and ../outside do not
  assert.deepEqual(r.relations.map((x) => `${x.from}->${x.to}`), ['self.ts->a.ts']);
  assert.equal(r.unresolved, 1);
});

test('imports: cycles produce edges both ways and never loop', () => {
  const r = detectImports([f('a.ts', "import './b'"), f('b.ts', "import './a'")]);
  assert.deepEqual(r.relations.map((x) => `${x.from}->${x.to}`).sort(), ['a.ts->b.ts', 'b.ts->a.ts']);
});

test('imports: oversize, binary, duplicate and unsafe files are reported, never silently dropped', () => {
  const r = detectImports([
    f('big.ts', 'x'.repeat(600 * 1024)),
    f('bin.ts', 'a\u0000b'),
    f('../evil.ts', "import './a'"),
    f('a.ts', ''),
    f('a.ts', 'duplicate'),
  ]);
  assert.deepEqual(r.skipped.map((s) => s.reason).sort(), ['binary file', 'file is larger than 512 KiB', 'unusable path']);
  assert.equal(r.filesRead, 1);
});

test('route references: exact paths and operation ids only', () => {
  const spec = `openapi: 3.0.0\npaths:\n  /orders:\n    get:\n      operationId: listOrders\n  /orders/{id}:\n    get:\n      operationId: getOrder\n  /:\n    get: {}\n`;
  assert.deepEqual(extractApiRoutes(spec), [{ path: '/orders', operationId: 'listOrders' }, { path: '/orders/{id}', operationId: 'getOrder' }]);
  const r = detectRouteReferences('openapi/orders.yaml', spec, [
    f('tests/orders.test.ts', "it('lists', () => get('/orders'))"),
    f('docs/a.md', 'Call `getOrder` to read one.'),
    f('docs/b.md', 'The path /ordersheet is unrelated and /my/orders too.'),
    f('openapi/orders.yaml', '/orders'),
  ]);
  assert.deepEqual(r.relations.map((x) => x.to).sort(), ['docs/a.md', 'tests/orders.test.ts']);
  assert.ok(r.relations.every((x) => x.from === 'openapi/orders.yaml'));
});

test('migration objects: renames, adds and drops are found; short and noisy names are not', () => {
  const sql = `-- ALTER TABLE ghost RENAME COLUMN nope TO nada;\nALTER TABLE orders RENAME COLUMN total_cents TO amount_cents;\nALTER TABLE public.orders ADD COLUMN IF NOT EXISTS note text;\nCREATE TABLE refunds (id int);\n/* DROP TABLE hidden; */`;
  assert.deepEqual(extractMigrationObjects(sql), ['amount_cents', 'note', 'orders', 'refunds', 'total_cents']);
  const r = detectMigrationReferences('db/migrations/0007.sql', sql, [
    f('src/orders/serializer.ts', 'return { totalCents: row.total_cents };'),
    f('src/other.ts', 'const unrelated = 1; // total_cents_old is not a match'),
    f('db/migrations/0006.sql', 'select total_cents'),
  ]);
  assert.deepEqual(r.relations.map((x) => x.to), ['src/orders/serializer.ts']);
  assert.match(r.relations[0]!.evidence, /mentions total_cents, changed by db\/migrations\/0007\.sql/);
});

test('relations lift to resource edges that are inferred, never confirmed, and never self-edges', () => {
  const m = parseManifest(readFileSync(new URL('../tests/fixtures/manifests/parcelroom.relay.json', import.meta.url), 'utf8'));
  assert.ok(m.ok);
  if (!m.ok) return;
  const files = [
    f('db/migrations/0007_rename_order_total.sql', 'ALTER TABLE orders RENAME COLUMN total_cents TO amount_cents;'),
    f('src/orders/serializer.ts', 'return { totalCents: row.total_cents };'),
    f('web/checkout/total.tsx', "import { fmt } from '../../src/orders/serializer';"),
    f('src/orders/helper.ts', "import './serializer';"),
  ];
  const rel = [
    ...detectMigrationReferences('db/migrations/0007_rename_order_total.sql', files[0]!.content, files).relations,
    ...detectImports(files).relations,
  ];
  const edges = relationsToEdges(rel, m.manifest);
  assert.ok(edges.length >= 2);
  assert.ok(edges.every((e) => e.confidence === 'inferred' && e.review.status === 'unreviewed' && e.prerequisite !== e.dependent));
  const keys = edges.map((e) => `${e.prerequisite}>${e.dependent}`);
  assert.ok(keys.includes('schema>api'));
  assert.ok(keys.includes('api>ui'));
  // detector edges propagate impact as inferred only, with the evidence line available to inspect
  const g = manifestToGraph(m.manifest);
  const a = analyze({
    resources: g.resources,
    dependencies: edges,
    changes: [{ id: 'c', origin: 't', summary: 's', type: 'schema', resources: ['schema'], head: 'h', observedAt: '2026-12-12T10:00:00Z', coverage: 'complete' }],
  });
  assert.deepEqual(a.affected.map((x) => x.id).sort(), ['api', 'ui']);
  assert.ok(a.affected.every((x) => x.confidence === 'inferred'));
});

test('detectors stay fast on a large snapshot (3,000 files)', () => {
  const files = Array.from({ length: 3000 }, (_, i) => f(`src/m${i}.ts`, `import './m${(i + 1) % 3000}';\nexport const v${i} = ${i};\n`));
  const t0 = performance.now();
  const r = detectImports(files);
  const ms = performance.now() - t0;
  assert.equal(r.relations.length, 3000);
  assert.ok(ms < 3000, `took ${ms.toFixed(0)} ms`);
});
