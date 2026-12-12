// Pure impact engine. No I/O, no clock, no framework imports.
//
// Edges point from a prerequisite to a dependent. Traversal starts at the changed
// resources and walks prerequisite -> dependent. A dependent is "affected": it needs
// revalidation, which is different from being broken.
//
// Evidence rules (kept in one place so the UI, list, handoff and tests agree):
//   * A path is `confirmed` only if every edge on it is confirmed; one inferred edge
//     anywhere makes the whole path inferred.
//   * For each resource we return ONE best path: fully confirmed first, then fewer
//     hops, then a stable locale-independent tie-break (sorted adjacency, FIFO order).
//   * A stronger (confirmed) alternate path is discovered even if an inferred one was
//     found first, and it propagates to descendants.
//   * Changed roots are never reported as affected, even when a cycle leads back to them.
//   * A budget or an interruption returns `complete: false`. Callers must never turn an
//     incomplete result into "nothing is affected".

export type ResourceKind =
  | 'file'
  | 'component'
  | 'migration'
  | 'api'
  | 'consumer'
  | 'test'
  | 'workflow'
  | 'docs'
  | 'wiki'
  | 'issue'
  | 'pull-request'
  | 'board-item'
  | 'milestone'
  | 'release';

export type Confidence = 'confirmed' | 'inferred';

export type Resource = { id: string; label: string; kind: ResourceKind };
export type Dependency = { prerequisite: string; dependent: string; evidence: string; confidence: Confidence };
export type Impact = { id: string; path: string[]; edges: Dependency[]; confidence: Confidence };
export type ImpactResult = { affected: Impact[]; complete: boolean; examinedEdges: number };

/** A reached resource without its materialized path (cheap, safe for deep graphs). */
export type Reach = { id: string; confidence: Confidence; hops: number; from: string; via: Dependency };

export type StopReason = 'none' | 'edge-budget' | 'interrupted';

export type TraversalOptions = {
  /** Maximum number of edges to examine. Default 10000. */
  maxEdges?: number;
  /** Polled every `stopCheckEvery` edges; returning true ends the traversal incomplete. */
  shouldStop?: () => boolean;
  stopCheckEvery?: number;
};

export type Traversal = {
  reaches: Reach[];
  complete: boolean;
  stoppedBy: StopReason;
  examinedEdges: number;
  /** Rebuild the preferred path for one reached resource (root first). */
  pathTo(id: string): { path: string[]; edges: Dependency[] } | null;
};

const DEFAULT_MAX_EDGES = 10000;

/** Locale-independent code-unit comparison. Never use localeCompare for tie-breaks. */
export function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function compareEdges(a: Dependency, b: Dependency): number {
  return (
    Number(a.confidence === 'inferred') - Number(b.confidence === 'inferred') ||
    compareText(a.dependent, b.dependent) ||
    compareText(a.evidence, b.evidence)
  );
}

type Pred = { from: string; fromConfidence: Confidence; edge: Dependency; hops: number };

/**
 * Breadth-first traversal over (resource, confidence) states. Each state is expanded at
 * most once, so work is bounded by twice the edge count; paths are rebuilt on demand from
 * predecessor pointers instead of copied at every step.
 */
export function traverse(
  resources: readonly Resource[],
  dependencies: readonly Dependency[],
  changed: readonly string[],
  options: TraversalOptions = {},
): Traversal {
  const maxEdges = options.maxEdges ?? DEFAULT_MAX_EDGES;
  if (!Number.isSafeInteger(maxEdges) || maxEdges < 0) throw new Error('Invalid edge budget');
  const ids = new Set<string>();
  for (const r of resources) ids.add(r.id);
  if (ids.size !== resources.length) throw new Error('Duplicate resource ID');
  const outgoing = new Map<string, Dependency[]>();
  for (const edge of dependencies) {
    if (!ids.has(edge.prerequisite) || !ids.has(edge.dependent)) throw new Error('Unknown dependency endpoint');
    if (edge.confidence !== 'confirmed' && edge.confidence !== 'inferred') throw new Error('Invalid dependency confidence');
    const list = outgoing.get(edge.prerequisite);
    if (list) list.push(edge);
    else outgoing.set(edge.prerequisite, [edge]);
  }
  for (const list of outgoing.values()) list.sort(compareEdges);
  const roots = [...new Set(changed)].sort(compareText);
  for (const root of roots) if (!ids.has(root)) throw new Error('Unknown changed resource');
  const rootSet = new Set(roots);

  const predC = new Map<string, Pred>();
  const predI = new Map<string, Pred>();
  const visitedC = new Set<string>(roots);
  const visitedI = new Set<string>();
  const queue: { id: string; confidence: Confidence; hops: number }[] = roots.map((id) => ({ id, confidence: 'confirmed', hops: 0 }));
  const checkEvery = Math.max(1, options.stopCheckEvery ?? 256);
  let examinedEdges = 0;
  let stoppedBy: StopReason = 'none';

  scan: for (let i = 0; i < queue.length; i++) {
    const current = queue[i]!;
    // A confirmed visit of the same resource already expands every edge with equal or
    // stronger confidence, so an inferred visit adds nothing.
    if (current.confidence === 'inferred' && visitedC.has(current.id)) continue;
    for (const edge of outgoing.get(current.id) ?? []) {
      if (examinedEdges === maxEdges) {
        stoppedBy = 'edge-budget';
        break scan;
      }
      if (options.shouldStop && examinedEdges % checkEvery === 0 && examinedEdges > 0 && options.shouldStop()) {
        stoppedBy = 'interrupted';
        break scan;
      }
      examinedEdges++;
      const confidence: Confidence = current.confidence === 'confirmed' && edge.confidence === 'confirmed' ? 'confirmed' : 'inferred';
      const visited = confidence === 'confirmed' ? visitedC : visitedI;
      if (visited.has(edge.dependent)) continue;
      visited.add(edge.dependent);
      const hops = current.hops + 1;
      (confidence === 'confirmed' ? predC : predI).set(edge.dependent, { from: current.id, fromConfidence: current.confidence, edge, hops });
      queue.push({ id: edge.dependent, confidence, hops });
    }
  }

  const reaches: Reach[] = [];
  for (const id of [...new Set([...visitedC, ...visitedI])].sort(compareText)) {
    if (rootSet.has(id)) continue;
    const confident = visitedC.has(id);
    const pred = (confident ? predC : predI).get(id);
    if (!pred) continue;
    reaches.push({ id, confidence: confident ? 'confirmed' : 'inferred', hops: pred.hops, from: pred.from, via: pred.edge });
  }

  const pathTo = (target: string): { path: string[]; edges: Dependency[] } | null => {
    let confidence: Confidence | null = visitedC.has(target) && !rootSet.has(target) ? 'confirmed' : visitedI.has(target) ? 'inferred' : null;
    if (confidence === null || rootSet.has(target)) return null;
    const path: string[] = [target];
    const edges: Dependency[] = [];
    let node = target;
    for (let guard = 0; guard <= ids.size * 2 + 2; guard++) {
      const pred: Pred | undefined = (confidence === 'confirmed' ? predC : predI).get(node);
      if (!pred) break;
      edges.push(pred.edge);
      path.push(pred.from);
      node = pred.from;
      confidence = pred.fromConfidence;
    }
    path.reverse();
    edges.reverse();
    return { path, edges };
  };

  return { reaches, complete: stoppedBy === 'none', stoppedBy, examinedEdges, pathTo };
}

/**
 * Compatibility entry point used by the starter prototype and its regression tests.
 * Returns exactly { affected, complete, examinedEdges }. `path` and `edges` are
 * materialized lazily so a deep graph does not allocate quadratic memory up front.
 */
export function analyzeImpact(
  resources: readonly Resource[],
  dependencies: readonly Dependency[],
  changed: readonly string[],
  maxEdges = DEFAULT_MAX_EDGES,
  options: Pick<TraversalOptions, 'shouldStop' | 'stopCheckEvery'> = {},
): ImpactResult {
  const t = traverse(resources, dependencies, changed, { maxEdges, ...options });
  const affected: Impact[] = t.reaches.map((reach) => {
    let cache: { path: string[]; edges: Dependency[] } | undefined;
    const materialize = () => (cache ??= t.pathTo(reach.id) ?? { path: [reach.id], edges: [] });
    const impact = { id: reach.id, confidence: reach.confidence } as Impact;
    Object.defineProperty(impact, 'path', { enumerable: true, configurable: true, get: () => materialize().path });
    Object.defineProperty(impact, 'edges', { enumerable: true, configurable: true, get: () => materialize().edges });
    return impact;
  });
  return { affected, complete: t.complete, examinedEdges: t.examinedEdges };
}
