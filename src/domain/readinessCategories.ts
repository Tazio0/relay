import type { Gate, GateState } from './types.ts';

export const READINESS_CATEGORIES = [
  'Build',
  'Testing',
  'Security',
  'Dependencies',
  'Issues',
  'Pull requests',
  'Documentation',
  'Configuration',
  'Deployment',
  'Requirements',
] as const;

export type ReadinessCategory = (typeof READINESS_CATEGORIES)[number];
export type CategoryMode = 'mandatory' | 'optional' | 'off';
export type CategoryVerdict = 'Passed' | 'Failed' | 'Unverified' | 'Unavailable' | 'Stale';
export type CategoryEvidence = {
  category: ReadinessCategory;
  verdict: CategoryVerdict;
  detail: string;
  repository: string;
  branch: string;
  revision: string;
  observedAt: string;
};
export type CategoryPolicy = Record<ReadinessCategory, CategoryMode>;

export function defaultCategoryPolicy(): CategoryPolicy {
  return {
    Build: 'mandatory',
    Testing: 'mandatory',
    Security: 'optional',
    Dependencies: 'optional',
    Issues: 'optional',
    'Pull requests': 'optional',
    Documentation: 'optional',
    Configuration: 'optional',
    Deployment: 'optional',
    Requirements: 'optional',
  };
}

export function evaluateCategoryPolicy(
  policy: CategoryPolicy,
  evidence: readonly CategoryEvidence[],
): {
  verdict: 'Ready' | 'Not ready' | 'In progress' | 'Unknown';
  categories: Record<ReadinessCategory, { mode: CategoryMode; evidence: CategoryEvidence[] }>;
} {
  const categories = {} as Record<ReadinessCategory, { mode: CategoryMode; evidence: CategoryEvidence[] }>;
  for (const category of READINESS_CATEGORIES) {
    categories[category] = {
      mode: policy[category],
      evidence: evidence.filter((item) => item.category === category),
    };
  }

  const mandatory = READINESS_CATEGORIES.filter((category) => policy[category] === 'mandatory');
  if (mandatory.length === 0) {
    return { verdict: 'Unknown', categories };
  }
  const relevant = mandatory.flatMap((category) => categories[category].evidence);
  if (relevant.some((item) => item.verdict === 'Failed')) return { verdict: 'Not ready', categories };
  if (relevant.some((item) => item.verdict === 'Stale')) return { verdict: 'Unknown', categories };
  if (relevant.some((item) => item.verdict === 'Unavailable' || item.verdict === 'Unverified')) {
    return { verdict: 'Unknown', categories };
  }
  if (relevant.length === 0 || !mandatory.every((category) => categories[category].evidence.some((item) => item.verdict === 'Passed'))) {
    return { verdict: 'In progress', categories };
  }
  return { verdict: 'Ready', categories };
}

// Reuse the candidate evaluator's decisions. Never infer a result from arbitrary workspace runs.
export function categoryVerdict(
  category: ReadinessCategory,
  checks: readonly Pick<Gate, 'id' | 'kind' | 'check'>[],
  decisions: readonly Pick<GateState, 'gateId' | 'state'>[],
): CategoryVerdict {
  const aliases = category === 'Testing' ? ['test', 'tests', 'testing'] : [category.toLowerCase()];
  const matching = checks.filter(g => g.kind === 'check' && aliases.includes(g.check.trim().toLowerCase()));
  const states = matching.map(g => decisions.find(d => d.gateId === g.id)?.state);
  if (states.includes('failed')) return 'Failed';
  if (states.includes('stale')) return 'Stale';
  return states.length && states.every(state => state === 'current') ? 'Passed' : 'Unverified';
}
