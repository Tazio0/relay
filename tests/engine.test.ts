import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyzeImpact, traverse } from '../src/engine/impact.ts';
import type { Dependency, Resource, Confidence } from '../src/engine/impact.ts';

const res = (...ids: string[]): Resource[] => ids.map((id) => ({ id, label: id.toUpperCase(), kind: 'file' }));
const dep = (prerequisite: string, dependent: string, confidence: Confidence = 'confirmed', evidence = `${prerequisite}->${dependent}`): Dependency => ({
  prerequisite,
  dependent,
  evidence,
  confidence,
});
const ids = (r: ReturnType<typeof analyzeImpact>) => r.affected.map((x) => x.id);
const get = (r: ReturnType<typeof analyzeImpact>, id: string) => r.affected.find((x) => x.id === id)!;

// Small deterministic PRNG so shuffles are repeatable.
function mulberry32(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function shuffled<T>(items: readonly T[], rnd: () => number): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

test('multiple roots: every root is excluded and shared dependents appear once', () => {
  const r = analyzeImpact(res('a', 'b', 'c', 'd'), [dep('a', 'c'), dep('b', 'c'), dep('c', 'd')], ['b', 'a']);
  assert.deepEqual(ids(r), ['c', 'd']);
  assert.deepEqual(get(r, 'd').path.length, 3);
  const withRootInside = analyzeImpact(res('a', 'b', 'c', 'd'), [dep('a', 'c'), dep('b', 'c'), dep('c', 'd')], ['a', 'c']);
  assert.deepEqual(ids(withRootInside), ['d']);
});

test('direct and indirect dependents are told apart by hop count', () => {
  const t = traverse(res('a', 'b', 'c', 'd'), [dep('a', 'b'), dep('b', 'c'), dep('a', 'd')], ['a']);
  const hops = Object.fromEntries(t.reaches.map((x) => [x.id, x.hops]));
  assert.deepEqual(hops, { b: 1, c: 2, d: 1 });
});

test('repeated edges are examined once each and the stable evidence wins', () => {
  const edges = [dep('a', 'b', 'confirmed', 'z second'), dep('a', 'b', 'confirmed', 'a first'), dep('a', 'b', 'confirmed', 'a first')];
  const r = analyzeImpact(res('a', 'b'), edges, ['a']);
  assert.equal(r.examinedEdges, 3);
  assert.deepEqual(ids(r), ['b']);
  assert.equal(get(r, 'b').edges[0]!.evidence, 'a first');
});

test('diamond: converging paths give one dependent with a stable preferred path', () => {
  const r = analyzeImpact(res('a', 'b', 'c', 'd'), [dep('a', 'c'), dep('a', 'b'), dep('c', 'd'), dep('b', 'd')], ['a']);
  assert.deepEqual(ids(r), ['b', 'c', 'd']);
  assert.deepEqual(get(r, 'd').path, ['a', 'b', 'd']);
});

test('cycle with mixed confidence terminates; one inferred edge taints everything after it', () => {
  const r = analyzeImpact(
    res('a', 'b', 'c', 'd'),
    [dep('a', 'b'), dep('b', 'c', 'inferred'), dep('c', 'a'), dep('c', 'd')],
    ['a'],
  );
  assert.equal(r.complete, true);
  assert.deepEqual(ids(r), ['b', 'c', 'd']);
  assert.equal(get(r, 'b').confidence, 'confirmed');
  assert.equal(get(r, 'c').confidence, 'inferred');
  assert.equal(get(r, 'd').confidence, 'inferred');
});

test('a longer confirmed path beats a short inferred one and strengthens descendants', () => {
  const edges = [dep('a', 'x', 'inferred'), dep('a', 'p'), dep('p', 'q'), dep('q', 'x'), dep('x', 'y')];
  const r = analyzeImpact(res('a', 'p', 'q', 'x', 'y'), edges, ['a']);
  assert.equal(get(r, 'x').confidence, 'confirmed');
  assert.deepEqual(get(r, 'x').path, ['a', 'p', 'q', 'x']);
  assert.equal(get(r, 'y').confidence, 'confirmed');
  assert.deepEqual(get(r, 'y').path, ['a', 'p', 'q', 'x', 'y']);
});

test('without a confirmed alternative the shorter inferred path is kept', () => {
  const edges = [dep('a', 'x', 'inferred'), dep('a', 'p', 'inferred'), dep('p', 'q'), dep('q', 'x')];
  const r = analyzeImpact(res('a', 'p', 'q', 'x'), edges, ['a']);
  assert.equal(get(r, 'x').confidence, 'inferred');
  assert.deepEqual(get(r, 'x').path, ['a', 'x']);
});

test('alternate edges between the same pair: the confirmed one is reported', () => {
  const r = analyzeImpact(res('a', 'b'), [dep('a', 'b', 'inferred', 'guess'), dep('a', 'b', 'confirmed', 'declared')], ['a']);
  assert.equal(get(r, 'b').confidence, 'confirmed');
  assert.equal(get(r, 'b').edges[0]!.evidence, 'declared');
});

test('an inferred edge from a root stays inferred downstream even through confirmed edges', () => {
  const r = analyzeImpact(res('a', 'x', 'y'), [dep('a', 'x', 'inferred'), dep('x', 'y')], ['a']);
  assert.equal(get(r, 'x').confidence, 'inferred');
  assert.equal(get(r, 'y').confidence, 'inferred');
});

test('self-loops and loops through a root do not add affected resources', () => {
  const r = analyzeImpact(res('a', 'b'), [dep('a', 'a'), dep('a', 'b'), dep('b', 'a', 'inferred')], ['a']);
  assert.deepEqual(ids(r), ['b']);
  assert.equal(r.complete, true);
  const loop = analyzeImpact(res('a', 'b'), [dep('b', 'b'), dep('a', 'b')], ['a']);
  assert.deepEqual(ids(loop), ['b']);
});

test('shuffled input never changes the result (50 seeded permutations of a 120-node graph)', () => {
  const rnd = mulberry32(42);
  const nodes = Array.from({ length: 120 }, (_, i) => `n${String(i).padStart(3, '0')}`);
  const edges: Dependency[] = [];
  for (let i = 0; i < 360; i++) {
    const a = nodes[Math.floor(rnd() * nodes.length)]!;
    const b = nodes[Math.floor(rnd() * nodes.length)]!;
    edges.push(dep(a, b, rnd() < 0.3 ? 'inferred' : 'confirmed', `e${i % 7}`));
  }
  const roots = ['n003', 'n041', 'n099'];
  const snapshot = (r: ReturnType<typeof analyzeImpact>) => JSON.stringify({ r: r.affected.map((x) => [x.id, x.confidence, x.path, x.edges.map((e) => e.evidence)]), c: r.complete, n: r.examinedEdges });
  const baseline = snapshot(analyzeImpact(res(...nodes), edges, roots));
  for (let i = 0; i < 50; i++) {
    assert.equal(snapshot(analyzeImpact(shuffled(res(...nodes), rnd), shuffled(edges, rnd), shuffled(roots, rnd))), baseline);
  }
});

test('invalid input is rejected at the boundary', () => {
  assert.throws(() => analyzeImpact(res('a'), [dep('a', 'zzz')], ['a']), /Unknown dependency endpoint/);
  assert.throws(() => analyzeImpact(res('a'), [dep('zzz', 'a')], ['a']), /Unknown dependency endpoint/);
  assert.throws(() => analyzeImpact(res('a'), [], ['nope']), /Unknown changed resource/);
  assert.throws(() => analyzeImpact(res('a', 'a'), [], ['a']), /Duplicate resource ID/);
  for (const bad of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, 2 ** 60]) {
    assert.throws(() => analyzeImpact(res('a'), [], ['a'], bad), /Invalid edge budget/, `budget ${String(bad)}`);
  }
  assert.throws(() => analyzeImpact(res('a', 'b'), [{ prerequisite: 'a', dependent: 'b', evidence: 'x', confidence: 'maybe' as Confidence }], ['a']), /Invalid dependency confidence/);
});

test('exact budget boundary: enough is complete, one short is explicitly incomplete', () => {
  const resources = res('a', 'b', 'c', 'd');
  const edges = [dep('a', 'b'), dep('b', 'c'), dep('b', 'd', 'inferred'), dep('c', 'd')];
  const full = analyzeImpact(resources, edges, ['a'], 1000);
  assert.equal(full.complete, true);
  const need = full.examinedEdges;
  assert.ok(need >= 3);
  const exact = analyzeImpact(resources, edges, ['a'], need);
  assert.equal(exact.complete, true);
  assert.deepEqual(ids(exact), ids(full));
  const short = analyzeImpact(resources, edges, ['a'], need - 1);
  assert.equal(short.complete, false);
  assert.equal(short.examinedEdges, need - 1);
  const zero = analyzeImpact(resources, edges, ['a'], 0);
  assert.equal(zero.complete, false);
  assert.equal(zero.examinedEdges, 0);
  // nothing to examine: even a zero budget is a complete answer
  assert.deepEqual(analyzeImpact(resources, edges, ['d'], 0), { affected: [], complete: true, examinedEdges: 0 });
});

test('an incomplete result is a subset of the complete one (never invents impact)', () => {
  const resources = res('a', 'b', 'c', 'd', 'e');
  const edges = [dep('a', 'b'), dep('b', 'c'), dep('c', 'd'), dep('d', 'e')];
  const full = new Set(ids(analyzeImpact(resources, edges, ['a'])));
  for (let budget = 0; budget < 4; budget++) {
    const partial = analyzeImpact(resources, edges, ['a'], budget);
    assert.equal(partial.complete, false);
    for (const id of ids(partial)) assert.ok(full.has(id));
  }
});

test('interruption stops the traversal and says so', () => {
  const nodes = Array.from({ length: 2000 }, (_, i) => `n${i}`);
  const edges = nodes.slice(1).map((n, i) => dep(nodes[i]!, n));
  let polls = 0;
  const t = traverse(res(...nodes), edges, ['n0'], { maxEdges: 100000, stopCheckEvery: 100, shouldStop: () => ++polls >= 3 });
  assert.equal(t.complete, false);
  assert.equal(t.stoppedBy, 'interrupted');
  assert.equal(t.examinedEdges, 300);
  assert.equal(t.reaches.length, 300);
});

test('deep chains do not overflow the stack or allocate quadratic paths up front', () => {
  const n = 50000;
  const nodes = Array.from({ length: n }, (_, i) => `n${i}`);
  const edges = nodes.slice(1).map((id, i) => dep(nodes[i]!, id, i === 25000 ? 'inferred' : 'confirmed'));
  const t0 = performance.now();
  const r = analyzeImpact(res(...nodes), edges, ['n0'], 100000);
  const ms = performance.now() - t0;
  assert.equal(r.complete, true);
  assert.equal(r.affected.length, n - 1);
  const last = r.affected.find((x) => x.id === `n${n - 1}`)!;
  assert.equal(last.confidence, 'inferred');
  assert.equal(last.path.length, n);
  assert.equal(last.edges.length, n - 1);
  assert.ok(ms < 5000, `deep chain took ${ms.toFixed(0)} ms`);
});

test('tie-breaks use code-unit order, not the machine locale', () => {
  // 'B' < 'a' in code-unit order; localeCompare would put 'a' first.
  const r = analyzeImpact(res('root', 'B', 'a', 'sink'), [dep('root', 'a'), dep('root', 'B'), dep('a', 'sink'), dep('B', 'sink')], ['root']);
  assert.deepEqual(get(r, 'sink').path, ['root', 'B', 'sink']);
  assert.deepEqual(ids(r), ['B', 'a', 'sink']);
});

test('results can be structured-cloned and serialized (lazy paths included)', () => {
  const r = analyzeImpact(res('a', 'b', 'c'), [dep('a', 'b'), dep('b', 'c', 'inferred')], ['a']);
  const cloned = structuredClone(r);
  assert.deepEqual(cloned.affected.find((x) => x.id === 'c')!.path, ['a', 'b', 'c']);
  assert.equal(JSON.parse(JSON.stringify(r)).affected.length, 2);
});
