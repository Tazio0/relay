import { compareText } from '../engine/impact.ts';
import type { Dependency as EngineDependency } from '../engine/impact.ts';
import type { DomainDependency, EdgeDecision, DomainResource } from './types.ts';

// ---------------------------------------------------------------------------
// Review decisions are events. The current state of an edge is a fold over them, so
// confirm / reject / retire / edit / undo never lose history.
// ---------------------------------------------------------------------------

export type FoldResult = { dependencies: DomainDependency[]; unknownEdgeIds: string[] };

export function foldDecisions(base: readonly DomainDependency[], decisions: readonly EdgeDecision[]): FoldResult {
  const byId = new Map<string, DomainDependency>();
  for (const edge of base) byId.set(edge.id, { ...edge, review: { ...edge.review } });
  const unknownEdgeIds: string[] = [];
  for (const d of decisions) {
    const edge = byId.get(d.edgeId);
    if (!edge) {
      unknownEdgeIds.push(d.edgeId);
      continue;
    }
    switch (d.action) {
      case 'confirm':
        edge.review = { status: 'confirmed', by: d.by, at: d.at, ...(d.reason ? { reason: d.reason } : {}) };
        break;
      case 'reject':
        edge.review = { status: 'rejected', by: d.by, at: d.at, ...(d.reason ? { reason: d.reason } : {}) };
        break;
      case 'retire':
        edge.review = { status: 'retired', by: d.by, at: d.at, ...(d.reason ? { reason: d.reason } : {}) };
        break;
      case 'restore':
        // Undo: back to the state the edge was proposed in. The decision itself stays in the log.
        edge.review = { status: 'unreviewed' };
        break;
      case 'edit':
        if (d.patch?.evidence !== undefined) edge.evidence = d.patch.evidence;
        if (d.patch?.kind !== undefined) edge.kind = d.patch.kind;
        break;
    }
  }
  return { dependencies: [...byId.values()], unknownEdgeIds };
}

export type InactiveReason = 'rejected' | 'retired' | 'not-yet-valid' | 'expired';
export type InactiveEdge = { edge: DomainDependency; reason: InactiveReason };

/**
 * Edges that take part in propagation. A human confirmation upgrades the evidence to
 * confirmed; rejected or retired edges and edges outside their validity window do not
 * propagate, but are returned so the UI can explain exclusions honestly.
 */
export function activeDependencies(
  dependencies: readonly DomainDependency[],
  at?: string,
): { active: (EngineDependency & { id: string })[]; inactive: InactiveEdge[] } {
  const active: (EngineDependency & { id: string })[] = [];
  const inactive: InactiveEdge[] = [];
  const when = at === undefined ? null : Date.parse(at);
  for (const edge of dependencies) {
    if (edge.review.status === 'rejected') inactive.push({ edge, reason: 'rejected' });
    else if (edge.review.status === 'retired') inactive.push({ edge, reason: 'retired' });
    else if (when !== null && edge.validFrom && Date.parse(edge.validFrom) > when) inactive.push({ edge, reason: 'not-yet-valid' });
    else if (when !== null && edge.validTo && Date.parse(edge.validTo) <= when) inactive.push({ edge, reason: 'expired' });
    else {
      active.push({
        id: edge.id,
        prerequisite: edge.prerequisite,
        dependent: edge.dependent,
        evidence: edge.evidence,
        confidence: edge.review.status === 'confirmed' ? 'confirmed' : edge.confidence,
      });
    }
  }
  return { active, inactive };
}

/** Make an edge id that is stable for the same relationship, regardless of input order. */
export function edgeId(prerequisite: string, dependent: string, kind: string): string {
  return `${prerequisite}>${dependent}:${kind}`;
}

export function resourceIndex(resources: readonly DomainResource[]): Map<string, DomainResource> {
  const map = new Map<string, DomainResource>();
  for (const r of resources) {
    if (map.has(r.id)) throw new Error('Duplicate resource ID');
    map.set(r.id, r);
  }
  return map;
}

/** Degree counts per resource over all non-retired edges: used to explain "disconnected". */
export function degreeIndex(dependencies: readonly DomainDependency[]): Map<string, { incoming: number; outgoing: number }> {
  const map = new Map<string, { incoming: number; outgoing: number }>();
  const touch = (id: string) => {
    let entry = map.get(id);
    if (!entry) map.set(id, (entry = { incoming: 0, outgoing: 0 }));
    return entry;
  };
  for (const edge of dependencies) {
    touch(edge.prerequisite).outgoing++;
    touch(edge.dependent).incoming++;
  }
  return map;
}

export function sortedDependencies(deps: readonly DomainDependency[]): DomainDependency[] {
  return [...deps].sort((a, b) => compareText(a.id, b.id));
}
