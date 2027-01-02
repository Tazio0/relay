import { traverse } from '../engine/impact.ts';
import type { Dependency as EngineDependency, Reach, StopReason } from '../engine/impact.ts';
import { activeDependencies, degreeIndex, resourceIndex } from './graph.ts';
import type { InactiveEdge } from './graph.ts';
import type { Change, Confidence, DomainDependency, DomainResource, ResourceKind } from './types.ts';
import { compareText, epoch, fingerprint, plural } from './util.ts';

export const ALGORITHM_VERSION = 'impact-2';

// ---------------------------------------------------------------------------
// Which resources are the roots of an analysis?
// ---------------------------------------------------------------------------

export type NetRoots = {
  roots: string[];
  /** Changes that still count (not reverted, not reverts themselves). */
  active: Change[];
  /** Ids of changes cancelled by a later revert. */
  reverted: string[];
  /** Paths or names that were changed but map to no resource. */
  unmapped: string[];
  limitedCoverage: string[];
};

/**
 * Open changes accumulate as roots. A change with `reverts` cancels the earlier change it
 * names, so a reverted migration leaves no net roots.
 */
export function netRoots(changes: readonly Change[]): NetRoots {
  const ordered = [...changes].sort((a, b) => epoch(a.observedAt) - epoch(b.observedAt) || compareText(a.id, b.id));
  const live = new Map<string, Change>();
  const reverted: string[] = [];
  for (const change of ordered) {
    if (change.reverts) {
      if (live.delete(change.reverts)) reverted.push(change.reverts);
      continue;
    }
    live.set(change.id, change);
  }
  const active = [...live.values()];
  const roots = [...new Set(active.flatMap((c) => c.resources))].sort(compareText);
  const unmapped = [...new Set(active.flatMap((c) => c.unmapped ?? []))].sort(compareText);
  const limitedCoverage = active.filter((c) => c.coverage === 'limited').map((c) => c.id);
  return { roots, active, reverted, unmapped, limitedCoverage };
}

// ---------------------------------------------------------------------------
// Analysis result
// ---------------------------------------------------------------------------

export type Step = { from: string; to: string; evidence: string; confidence: Confidence; edgeId?: string };

export type AffectedResource = {
  id: string;
  label: string;
  kind: ResourceKind;
  owner: string | null;
  confidence: Confidence;
  /** Direct = one hop from a changed resource. Independent of which path is preferred. */
  direct: boolean;
  hops: number;
  /** The one preferred path, changed resource first. */
  path: string[];
  steps: Step[];
  /** One sentence for the list view. */
  reason: string;
};

export type ExclusionReason = 'changed-root' | 'no-path' | 'disconnected' | 'link-rejected' | 'link-retired' | 'link-not-valid';

export type Exclusion = { resourceId: string; label: string; reason: ExclusionReason; detail: string };

export type Outcome = 'affected' | 'none-found' | 'no-changes' | 'incomplete';

export type Analysis = {
  /** Identity of this analysis: graph + roots + algorithm. Plans record it to detect staleness. */
  key: string;
  /** Exact source events included in a live analysis; absent in sample analyses. */
  changeIds?: readonly string[];
  graphFingerprint: string;
  algorithmVersion: string;
  roots: string[];
  rootLabels: string[];
  affected: AffectedResource[];
  counts: { affected: number; confirmed: number; inferred: number; direct: number; transitive: number };
  excluded: Exclusion[];
  complete: boolean;
  stoppedBy: StopReason;
  examinedEdges: number;
  edgeBudget: number;
  /** Measured with the injected clock. `null` when no clock was given. */
  elapsedMs: number | null;
  outcome: Outcome;
  /** User-facing sentence for the summary line. */
  summary: string;
  unmapped: string[];
  limitedCoverage: string[];
  revertedChanges: string[];
};

export type AnalyzeInput = {
  resources: readonly DomainResource[];
  dependencies: readonly DomainDependency[];
  changes: readonly Change[];
  /** Evaluate validity windows at this instant. Omit to ignore windows. */
  at?: string;
  maxEdges?: number;
  /** Monotonic millisecond clock, injected so the domain stays deterministic. */
  clock?: () => number;
  shouldStop?: () => boolean;
};

export const NO_DEPENDENT_TEXT = 'No dependent found in the mapped scope';

function describeStep(from: string, to: string, labels: Map<string, DomainResource>, evidence: string, confidence: Confidence): string {
  const a = labels.get(from)?.label ?? from;
  const b = labels.get(to)?.label ?? to;
  return `${b} depends on ${a} (${confidence}: ${evidence})`;
}

export function graphFingerprint(resources: readonly DomainResource[], active: readonly EngineDependency[]): string {
  return fingerprint({
    r: resources.map((r) => [r.id, r.kind]).sort((a, b) => compareText(a[0]!, b[0]!)),
    e: active.map((e) => [e.prerequisite, e.dependent, e.confidence, e.evidence]).sort((a, b) => compareText(a.join('\u0000'), b.join('\u0000'))),
  });
}

export function analyze(input: AnalyzeInput): Analysis {
  const index = resourceIndex(input.resources);
  const { active, inactive } = activeDependencies(input.dependencies, input.at);
  const net = netRoots(input.changes);
  const edgeBudget = input.maxEdges ?? 10000;
  const started = input.clock?.() ?? null;

  const unknownRoots = net.roots.filter((id) => !index.has(id));
  if (unknownRoots.length) throw new Error('Unknown changed resource');

  const t = traverse(
    input.resources,
    active,
    net.roots,
    input.shouldStop ? { maxEdges: edgeBudget, shouldStop: input.shouldStop } : { maxEdges: edgeBudget },
  );
  const elapsedMs = started === null || !input.clock ? null : Math.max(0, Math.round((input.clock() - started) * 10) / 10);

  const edgeByPair = new Map<string, string>();
  for (const e of active) edgeByPair.set(`${e.prerequisite}\u0000${e.dependent}\u0000${e.evidence}`, e.id);

  const rootSet = new Set(net.roots);
  const affected: AffectedResource[] = t.reaches.map((reach: Reach) => {
    const resource = index.get(reach.id)!;
    const route = t.pathTo(reach.id) ?? { path: [reach.id], edges: [] };
    const steps: Step[] = route.edges.map((edge, i) => {
      const id = edgeByPair.get(`${edge.prerequisite}\u0000${edge.dependent}\u0000${edge.evidence}`);
      const step: Step = { from: route.path[i]!, to: route.path[i + 1]!, evidence: edge.evidence, confidence: edge.confidence };
      if (id) step.edgeId = id;
      return step;
    });
    const last = route.edges[route.edges.length - 1];
    const reason = last
      ? describeStep(last.prerequisite, last.dependent, index, last.evidence, reach.confidence)
      : `${resource.label} depends on a changed resource`;
    return {
      id: reach.id,
      label: resource.label,
      kind: resource.kind,
      owner: resource.owner ?? null,
      confidence: reach.confidence,
      direct: reach.hops === 1,
      hops: reach.hops,
      path: route.path,
      steps,
      reason,
    };
  });
  // Stable presentation order: nearest first, confirmed before inferred, then code-unit id.
  affected.sort((a, b) => a.hops - b.hops || Number(a.confidence === 'inferred') - Number(b.confidence === 'inferred') || compareText(a.id, b.id));

  const affectedIds = new Set(affected.map((a) => a.id));
  const excluded = explainExclusions(input.resources, input.dependencies, inactive, net.roots, affectedIds, rootSet, t.complete);

  const counts = {
    affected: affected.length,
    confirmed: affected.filter((a) => a.confidence === 'confirmed').length,
    inferred: affected.filter((a) => a.confidence === 'inferred').length,
    direct: affected.filter((a) => a.direct).length,
    transitive: affected.filter((a) => !a.direct).length,
  };

  let outcome: Outcome;
  let summary: string;
  if (!t.complete) {
    outcome = 'incomplete';
    summary = `Analysis incomplete (${t.stoppedBy === 'edge-budget' ? `stopped at the ${edgeBudget}-edge budget` : 'interrupted'}): ${plural(counts.affected, 'dependent')} found so far; the rest is unknown, not unaffected.`;
  } else if (net.roots.length === 0) {
    outcome = 'no-changes';
    summary = net.reverted.length ? 'No net changes: every change was reverted. Fresh proof is still required for the new revision.' : 'No open changes to propagate.';
  } else if (counts.affected === 0) {
    outcome = 'none-found';
    summary = NO_DEPENDENT_TEXT + (net.unmapped.length ? `. ${plural(net.unmapped.length, 'changed path')} not mapped to any resource.` : '.');
  } else {
    outcome = 'affected';
    summary = `${plural(counts.affected, 'resource')} need${counts.affected === 1 ? 's' : ''} review: ${counts.confirmed} confirmed, ${counts.inferred} inferred.`;
  }
  if (outcome !== 'incomplete' && net.limitedCoverage.length) summary += ' Change coverage is limited, so this may undercount.';

  const gf = graphFingerprint(input.resources, active);
  return {
    key: fingerprint({ g: gf, roots: net.roots, a: ALGORITHM_VERSION }),
    graphFingerprint: gf,
    algorithmVersion: ALGORITHM_VERSION,
    roots: net.roots,
    rootLabels: net.roots.map((id) => index.get(id)!.label),
    affected,
    counts,
    excluded,
    complete: t.complete,
    stoppedBy: t.stoppedBy,
    examinedEdges: t.examinedEdges,
    edgeBudget,
    elapsedMs,
    outcome,
    summary,
    unmapped: net.unmapped,
    limitedCoverage: net.limitedCoverage,
    revertedChanges: net.reverted,
  };
}

function explainExclusions(
  resources: readonly DomainResource[],
  dependencies: readonly DomainDependency[],
  inactive: readonly InactiveEdge[],
  roots: readonly string[],
  affectedIds: ReadonlySet<string>,
  rootSet: ReadonlySet<string>,
  complete: boolean,
): Exclusion[] {
  const degrees = degreeIndex(dependencies);
  const inactiveByDependent = new Map<string, InactiveEdge[]>();
  for (const item of inactive) {
    const list = inactiveByDependent.get(item.edge.dependent);
    if (list) list.push(item);
    else inactiveByDependent.set(item.edge.dependent, [item]);
  }
  const out: Exclusion[] = [];
  for (const r of [...resources].sort((a, b) => compareText(a.id, b.id))) {
    if (affectedIds.has(r.id)) continue;
    if (rootSet.has(r.id)) {
      out.push({ resourceId: r.id, label: r.label, reason: 'changed-root', detail: `${r.label} is itself part of the change, so it is reported as changed, not as affected.` });
      continue;
    }
    if (!complete) continue; // never claim exclusion when the walk did not finish
    if (roots.length === 0) continue;
    const blocked = inactiveByDependent.get(r.id) ?? [];
    const first = blocked[0];
    if (first) {
      const reason: ExclusionReason = first.reason === 'rejected' ? 'link-rejected' : first.reason === 'retired' ? 'link-retired' : 'link-not-valid';
      const who = first.edge.review.by ? ` by ${first.edge.review.by}` : '';
      const label = resources.find((x) => x.id === first.edge.prerequisite)?.label ?? first.edge.prerequisite;
      const verb = first.reason === 'rejected' ? `rejected${who}` : first.reason === 'retired' ? `retired${who}` : first.reason === 'not-yet-valid' ? 'not yet valid' : 'expired';
      out.push({
        resourceId: r.id,
        label: r.label,
        reason,
        detail: `${r.label} is excluded: its link from ${label} was ${verb}, and no other dependency path leads here from a changed resource.`,
      });
      continue;
    }
    const d = degrees.get(r.id);
    if (!d || d.incoming + d.outgoing === 0) {
      out.push({
        resourceId: r.id,
        label: r.label,
        reason: 'disconnected',
        detail: `Dependencies are not mapped yet for ${r.label}, so Relay cannot tell whether a change could reach it. Map its dependencies to include it in impact analysis.`,
      });
    } else {
      out.push({
        resourceId: r.id,
        label: r.label,
        reason: 'no-path',
        detail: `${r.label} is linked to other resources, but no dependency path leads to it from a changed resource.`,
      });
    }
  }
  return out;
}

/** Plain explanation of why one resource is in the list, one line per hop, changed resource first. */
export function explainPath(analysis: Analysis, resourceId: string, labelOf: (id: string) => string): string[] | null {
  const item = analysis.affected.find((a) => a.id === resourceId);
  if (!item) return null;
  return item.steps.map((s) => `${labelOf(s.from)} → ${labelOf(s.to)}: ${s.evidence} (${s.confidence})`);
}
