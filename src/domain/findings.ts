import type { Analysis } from './analysis.ts';
import type { DomainResource, Finding, Policy } from './types.ts';

export type FindingReview = { findingId: string; by: string; at: string; note?: string };

/**
 * Findings are derived from the analysis, never stored, so they cannot drift from it.
 * Affected resources whose kind the policy marks advisory become advisory findings: visible
 * until a person reviews them, and explicit about why they do not gate the release.
 */
export function deriveFindings(
  analysis: Pick<Analysis, 'affected'>,
  resources: readonly DomainResource[],
  policy: Policy | null,
  reviews: readonly FindingReview[],
): Finding[] {
  const advisoryKinds = new Set(policy?.advisoryKinds ?? []);
  const reviewById = new Map(reviews.map((r) => [r.findingId, r]));
  const byId = new Map(resources.map((r) => [r.id, r]));
  const out: Finding[] = [];
  for (const item of analysis.affected) {
    if (!advisoryKinds.has(item.kind)) continue;
    const resource = byId.get(item.id);
    const id = `advisory:${item.id}`;
    const review = reviewById.get(id);
    const evidence = item.steps[item.steps.length - 1]?.evidence ?? 'a dependency';
    const policyName = policy ? `Policy v${policy.version}` : 'The release policy';
    out.push({
      id,
      kind: 'advisory',
      source: item.confidence === 'inferred' ? 'inferred-impact' : 'check',
      resourceId: item.id,
      title: `Review ${resource?.label ?? item.label}`,
      detail:
        item.confidence === 'inferred'
          ? `${item.label} may describe the changed behaviour. The link is inferred from "${evidence}", not declared.`
          : `${item.label} depends on a changed resource through a confirmed link ("${evidence}").`,
      gating:
        item.confidence === 'inferred'
          ? `Does not gate: the relationship is inferred, and ${policyName} treats ${item.kind} review as advisory.`
          : `Does not gate: ${policyName} treats ${item.kind} review as advisory, even for a confirmed link.`,
      status: review ? 'reviewed' : 'open',
      ...(review ? { reviewedBy: review.by, reviewedAt: review.at, ...(review.note ? { note: review.note } : {}) } : {}),
    });
  }
  return out;
}
