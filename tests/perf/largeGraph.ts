import type { Change, DomainDependency, DomainResource, ResourceKind } from '../../src/domain/types.ts';

/** A small deterministic generator so every run, machine and CI job sees the same graph. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const KINDS: ResourceKind[] = ['file', 'component', 'migration', 'api', 'consumer', 'test', 'workflow', 'docs', 'issue', 'pull-request'];

export type LargeGraph = { resources: DomainResource[]; dependencies: DomainDependency[]; changes: Change[] };

/**
 * `resources` nodes and exactly `edges` edges. Edges mostly point from earlier to later nodes
 * (like a real prerequisite graph); about 1 in 50 points backwards, so there are real cycles.
 * About a third are inferred. A few nodes are left isolated on purpose.
 */
export function buildLargeGraph(resources = 2000, edges = 6000, seed = 20261212): LargeGraph {
  const rnd = mulberry32(seed);
  const pad = (n: number) => String(n).padStart(5, '0');
  const rs: DomainResource[] = Array.from({ length: resources }, (_, i) => ({ id: `r${pad(i)}`, label: `Resource ${pad(i)}`, kind: KINDS[i % KINDS.length] as ResourceKind, owner: i % 7 === 0 ? null : `p${i % 12}` }));
  const isolated = new Set(Array.from({ length: 20 }, (_, i) => resources - 1 - i));
  const seen = new Set<string>();
  const deps: DomainDependency[] = [];
  while (deps.length < edges) {
    const a = Math.floor(rnd() * resources);
    // Most dependents are "nearby": a window of up to 80 positions ahead. Some jump far.
    const span = rnd() < 0.85 ? 1 + Math.floor(rnd() * 80) : 1 + Math.floor(rnd() * resources);
    let b = rnd() < 0.02 ? a - span : a + span;
    if (b < 0 || b >= resources) b = (a + span) % resources;
    if (a === b || isolated.has(a) || isolated.has(b)) continue;
    const key = `${a}>${b}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const confidence = rnd() < 0.34 ? 'inferred' : 'confirmed';
    deps.push({
      id: `e${pad(deps.length)}`, prerequisite: rs[a]!.id, dependent: rs[b]!.id, evidence: `generated edge ${deps.length}`, confidence, kind: 'references',
      source: 'profile', review: { status: confidence === 'confirmed' ? 'confirmed' : 'unreviewed' },
    });
  }
  const changes: Change[] = [{
    id: 'c1', origin: 'sample', summary: 'Five early resources changed', type: 'code', resources: ['r00003', 'r00040', 'r00111', 'r00400', 'r00900'], head: 'abc1234', observedAt: '2026-12-12T10:00:00Z', coverage: 'complete',
  }];
  return { resources: rs, dependencies: deps, changes };
}

/** Sorted timings → min / median / max. */
export function summarise(ms: readonly number[]): { runs: number; min: number; median: number; max: number } {
  const s = [...ms].sort((a, b) => a - b);
  const r = (n: number) => Math.round(n * 10) / 10;
  return { runs: s.length, min: r(s[0]!), median: r(s[Math.floor(s.length / 2)]!), max: r(s[s.length - 1]!) };
}

export function timeRuns<T>(runs: number, fn: () => T): { result: T; ms: number[] } {
  let result = fn(); // warm-up, not counted
  const ms: number[] = [];
  for (let i = 0; i < runs; i += 1) {
    const t0 = performance.now();
    result = fn();
    ms.push(performance.now() - t0);
  }
  return { result, ms };
}
