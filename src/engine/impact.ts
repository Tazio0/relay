export type Resource = { id: string; label: string; kind: 'file' | 'issue' | 'test' | 'docs' | 'release' };
export type Dependency = { prerequisite: string; dependent: string; evidence: string; confidence: 'confirmed' | 'inferred' };
export type Impact = { id: string; path: string[]; edges: Dependency[]; confidence: 'confirmed' | 'inferred' };
export type ImpactResult = { affected: Impact[]; complete: boolean; examinedEdges: number };

/** Traverses prerequisite -> dependent relationships; never claims a dependent is broken. */
export function analyzeImpact(resources: readonly Resource[], dependencies: readonly Dependency[], changed: readonly string[], maxEdges = 10000): ImpactResult {
  if (!Number.isSafeInteger(maxEdges) || maxEdges < 0) throw new Error('Invalid edge budget');
  const ids = new Set(resources.map(r => r.id));
  if (ids.size !== resources.length) throw new Error('Duplicate resource ID');
  const outgoing = new Map<string, Dependency[]>();
  for (const edge of dependencies) {
    if (!ids.has(edge.prerequisite) || !ids.has(edge.dependent)) throw new Error('Unknown dependency endpoint');
    const list = outgoing.get(edge.prerequisite) ?? [];
    list.push(edge); outgoing.set(edge.prerequisite, list);
  }
  for (const list of outgoing.values()) list.sort((a,b) => Number(a.confidence === 'inferred') - Number(b.confidence === 'inferred') || a.dependent.localeCompare(b.dependent) || a.evidence.localeCompare(b.evidence));
  const roots = [...new Set(changed)].sort();
  for (const root of roots) if (!ids.has(root)) throw new Error('Unknown changed resource');
  const rootSet = new Set(roots);
  const found = new Map<string, Impact>();
  const queue: Impact[] = roots.map(id => ({ id, path: [id], edges: [], confidence: 'confirmed' }));
  const seen = new Set(queue.map(x => `${x.id}:confirmed`));
  let examinedEdges = 0;
  for (let i = 0; i < queue.length; i++) {
    const current = queue[i]!;
    for (const edge of outgoing.get(current.id) ?? []) {
      if (examinedEdges === maxEdges) return { affected: [...found.values()].sort((a,b) => a.id.localeCompare(b.id)), complete: false, examinedEdges };
      examinedEdges++;
      const confidence = current.confidence === 'confirmed' && edge.confidence === 'confirmed' ? 'confirmed' : 'inferred';
      const next: Impact = { id: edge.dependent, path: [...current.path, edge.dependent], edges: [...current.edges, edge], confidence };
      const key = `${next.id}:${confidence}`;
      if (seen.has(key)) continue;
      seen.add(key); queue.push(next);
      if (rootSet.has(next.id)) continue;
      const prior = found.get(next.id);
      if (!prior || (prior.confidence === 'inferred' && confidence === 'confirmed')) found.set(next.id, next);
    }
  }
  return { affected: [...found.values()].sort((a,b) => a.id.localeCompare(b.id)), complete: true, examinedEdges };
}
