import type { Analysis } from '../../domain/analysis.ts';
import type { DomainDependency, DomainResource } from '../../domain/types.ts';
import type { GraphEdgeView, GraphNodeView } from '../graph/GraphSvg.tsx';
import { layoutGraph } from '../graph/layout.ts';
import type { Layout } from '../graph/layout.ts';

export type GraphData = { nodes: GraphNodeView[]; edges: GraphEdgeView[]; layout: Layout };

/** Turn an analysis into what the graph draws. Pure, so the list and the graph cannot disagree. */
export function buildGraphData(
  resources: readonly DomainResource[],
  dependencies: readonly DomainDependency[],
  analysis: Pick<Analysis, 'roots' | 'affected' | 'excluded' | 'outcome'>,
  nameOf: (id: string | null) => string,
): GraphData {
  const roots = new Set(analysis.roots);
  const affected = new Map(analysis.affected.map((a) => [a.id, a]));
  const excluded = new Set(analysis.excluded.filter((e) => e.reason !== 'changed-root').map((e) => e.resourceId));
  const nodes: GraphNodeView[] = resources.map((r) => {
    const a = affected.get(r.id);
    const owner = r.owner ? nameOf(r.owner) : 'Unassigned';
    if (roots.has(r.id)) return { id: r.id, label: r.label, kind: r.kind, state: 'changed', stateLabel: 'Changed', ownerLabel: owner };
    if (a) return { id: r.id, label: r.label, kind: r.kind, state: a.confidence === 'confirmed' ? 'affected-confirmed' : 'affected-inferred', stateLabel: `Review · ${a.confidence}`, ownerLabel: owner };
    if (analysis.roots.length > 0 && excluded.has(r.id)) return { id: r.id, label: r.label, kind: r.kind, state: 'excluded', stateLabel: 'Excluded', ownerLabel: owner };
    return { id: r.id, label: r.label, kind: r.kind, state: 'neutral', stateLabel: 'No change', ownerLabel: owner };
  });
  const edges: GraphEdgeView[] = dependencies.map((d) => ({
    id: d.id,
    from: d.prerequisite,
    to: d.dependent,
    confidence: d.review.status === 'confirmed' ? 'confirmed' : d.confidence,
    active: d.review.status !== 'rejected' && d.review.status !== 'retired',
    evidence: d.evidence,
  }));
  const layout = layoutGraph(
    nodes.map((n) => ({ id: n.id })),
    edges.map((e) => ({ id: e.id, from: e.from, to: e.to })),
  );
  return { nodes, edges, layout };
}

/** Nodes and edges on the preferred path from the changed resource to `id`. */
export function pathFor(analysis: Pick<Analysis, 'affected'>, id: string | null): { nodes: Set<string>; edges: Set<string> } {
  const out = { nodes: new Set<string>(), edges: new Set<string>() };
  if (!id) return out;
  const a = analysis.affected.find((x) => x.id === id);
  if (!a) return out;
  for (const n of a.path) out.nodes.add(n);
  for (const s of a.steps) if (s.edgeId) out.edges.add(s.edgeId);
  return out;
}
