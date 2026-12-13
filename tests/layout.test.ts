import { test } from 'node:test';
import assert from 'node:assert/strict';
import { boundedSelection, layoutGraph } from '../src/features/graph/layout.ts';
import { DEPENDENCIES, RESOURCES } from './fixtures/scenario/parcelroom.ts';

const nodes = RESOURCES.map((r) => ({ id: r.id }));
const edges = DEPENDENCIES.map((d) => ({ id: d.id, from: d.prerequisite, to: d.dependent }));

const overlaps = (a: { x: number; y: number; w: number; h: number }, b: { x: number; y: number; w: number; h: number }) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

test('Parcelroom lays out left to right in four layers with no overlapping nodes', () => {
  const l = layoutGraph(nodes, edges);
  const layer = Object.fromEntries(l.nodes.map((n) => [n.id, n.layer]));
  assert.deepEqual(layer, { api: 1, brand: 0, docs: 2, release: 3, schema: 0, tests: 2, ui: 2 });
  assert.equal(l.layers, 4);
  for (let i = 0; i < l.nodes.length; i++) for (let j = i + 1; j < l.nodes.length; j++) assert.equal(overlaps(l.nodes[i]!, l.nodes[j]!), false, `${l.nodes[i]!.id} overlaps ${l.nodes[j]!.id}`);
  for (const n of l.nodes) {
    assert.ok(n.x >= 0 && n.y >= 0 && n.x + n.w <= l.width && n.y + n.h <= l.height, n.id);
  }
  for (const e of l.edges) assert.equal(e.back, false);
});

test('layout is deterministic and independent of input order', () => {
  const a = layoutGraph(nodes, edges);
  const b = layoutGraph([...nodes].reverse(), [...edges].reverse());
  assert.deepEqual(a, b);
});

test('cycles, self-loops, unknown endpoints and duplicate nodes are tolerated', () => {
  const l = layoutGraph(
    [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'a' }, { id: 'lonely' }],
    [{ id: '1', from: 'a', to: 'b' }, { id: '2', from: 'b', to: 'c' }, { id: '3', from: 'c', to: 'a' }, { id: '4', from: 'a', to: 'a' }, { id: '5', from: 'a', to: 'ghost' }],
  );
  assert.equal(l.nodes.length, 4);
  assert.equal(l.edges.length, 3);
  assert.equal(l.edges.filter((e) => e.back).length, 1);
  assert.ok(l.edges.every((e) => /^M /.test(e.path)));
  const empty = layoutGraph([], []);
  assert.deepEqual([empty.nodes.length, empty.layers], [0, 0]);
});

test('a 2,000-node, 6,000-edge graph lays out quickly and without overlap in a column', () => {
  const n = 2000;
  const ns = Array.from({ length: n }, (_, i) => ({ id: `n${String(i).padStart(4, '0')}` }));
  const es = Array.from({ length: 6000 }, (_, i) => {
    const from = (i * 7) % (n - 1);
    return { id: `e${i}`, from: ns[from]!.id, to: ns[from + 1 + (i % Math.min(30, n - from - 1))]!.id };
  });
  const t0 = performance.now();
  const l = layoutGraph(ns, es);
  const ms = performance.now() - t0;
  assert.equal(l.nodes.length, n);
  assert.ok(ms < 4000, `layout took ${ms.toFixed(0)} ms`);
  const byLayer = new Map<number, typeof l.nodes>();
  for (const node of l.nodes) byLayer.set(node.layer, [...(byLayer.get(node.layer) ?? []), node]);
  for (const col of byLayer.values()) {
    const sorted = [...col].sort((a, b) => a.y - b.y);
    for (let i = 1; i < sorted.length; i++) assert.ok(sorted[i]!.y >= sorted[i - 1]!.y + sorted[i - 1]!.h, 'column overlap');
  }
});

test('bounded selection keeps priority nodes first and counts what it hides', () => {
  const r = boundedSelection(['root'], ['a', 'b', 'c', 'root', 'd'], 3);
  assert.deepEqual(r.shown, ['root', 'a', 'b']);
  assert.equal(r.hidden, 2);
  assert.deepEqual(boundedSelection([], ['x'], 5), { shown: ['x'], hidden: 0 });
});
