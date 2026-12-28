// A branch report contains observations only. A policy or a cached verdict cannot assert success.
export type BranchPolicy = {
  checks: string[];
  requireReview: boolean;
  requireProtection: boolean;
  blocker: string;
};
export const defaultPolicy: BranchPolicy = {
  checks: [],
  requireReview: false,
  requireProtection: false,
  blocker: 'release-blocker',
};
export type Outcome = 'pass' | 'fail' | 'pending' | 'unknown' | 'skipped';
export type Check = { name: string; outcome: Outcome; source: string; app?: number };
export type Observation = {
  head: string;
  protected: boolean | null;
  required: { name: string; app?: number }[];
  checks: Check[];
  reviews: Check[];
  blockers: number | null;
  gaps: string[];
};
export type Monitor = {
  repository_id: string;
  branch: string;
  policy: BranchPolicy;
  version: number;
  evidence: Observation | null;
  observed_at: string | null;
};
export type BranchState = 'Ready' | 'Not ready' | 'In progress' | 'Unknown' | 'Not configured';
export const maxAge = 5 * 60_000;
export const validHead = (v: unknown): v is string =>
  typeof v === 'string' && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(v);
const controls = (s: string) => [...s].some((c) => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127);
export function isBranch(v: unknown): v is string {
  return (
    typeof v === 'string' &&
    v.length > 0 &&
    v.length <= 250 &&
    v !== '@' &&
    !controls(v) &&
    !/[\s~^:?*[\]\\]|\.\.|@\{|^-|[.]$/.test(v) &&
    v.split('/').every((part) => !!part && !part.startsWith('.') && !part.endsWith('.lock'))
  );
}
export function validPolicy(p: unknown): p is BranchPolicy {
  if (!p || typeof p !== 'object') return false;
  const { checks, requireReview, requireProtection, blocker } = p as BranchPolicy;
  return (
    Object.keys(p).length === 4 &&
    typeof requireReview === 'boolean' &&
    typeof requireProtection === 'boolean' &&
    typeof blocker === 'string' &&
    /^[\w .:/-]{1,64}$/.test(blocker) &&
    blocker.trim() === blocker &&
    !['none', 'any'].includes(blocker.toLowerCase()) &&
    Array.isArray(checks) &&
    checks.length <= 30 &&
    new Set(checks).size === checks.length &&
    checks.every((x) => typeof x === 'string' && x.trim() === x && x.length > 0 && x.length <= 128 && !controls(x))
  );
}
export function assess(
  m: Monitor | undefined,
  now: number,
  candidate?: { ref: string; head_sha: string | null },
): { state: BranchState; reasons: string[] } {
  if (!m) return { state: 'Not configured', reasons: ['Choose a branch and save release requirements.'] };
  const e = m.evidence;
  const unknown = (reason: string) => ({ state: 'Unknown' as const, reasons: [reason] });
  if (!isBranch(m.branch) || !validPolicy(m.policy)) return unknown('Invalid branch or policy.');
  if (!e || !validHead(e.head) || !m.observed_at) return unknown('No current observation. Refresh the branch.');
  if (candidate && (candidate.ref !== m.branch || candidate.head_sha !== e.head))
    return unknown('The selected branch or commit differs from the release candidate.');
  const age = now - Date.parse(m.observed_at);
  if (!Number.isFinite(age) || age < -30_000 || age >= maxAge)
    return unknown('Evidence is stale or its timestamp is invalid.');
  if (![e.gaps, e.required, e.checks, e.reviews].every(Array.isArray)) return unknown('Incomplete report.');
  const gaps = [...e.gaps],
    failures: string[] = [],
    pending: string[] = [];
  if (typeof e.protected !== 'boolean') gaps.push('Branch protection unavailable.');
  else if (m.policy.requireProtection && !e.protected) failures.push('Branch protection is required.');
  if (!Number.isSafeInteger(e.blockers) || e.blockers === null || e.blockers < 0)
    gaps.push('Blocking issues unavailable.');
  else if (e.blockers) failures.push(e.blockers + ' open issue(s) labelled ' + m.policy.blocker + '.');
  if (!e.checks.length) gaps.push('No CI results on this commit.');
  const required: Observation['required'] = [...e.required, ...m.policy.checks.map((name) => ({ name }))];
  for (const r of required) {
    const matching = e.checks.filter((c) => c.name === r.name && (r.app === undefined || c.app === r.app));
    if (!matching.length) gaps.push('Missing required check ' + r.name + (r.app ? ' from app ' + r.app : '') + '.');
  }
  if (m.policy.requireReview && !e.reviews.length) gaps.push('An approved request for this branch head is required.');
  const optional = new Set<string>();
  const passed = e.checks.filter(c => c.outcome === 'pass').length;
  const revision = e.head.slice(0, 12);
  for (const [i, c] of [...e.checks, ...e.reviews].entries()) {
    const reason = c.name + ' · ' + c.source;
    const ci = i < e.checks.length;
    if (!c.name || !c.source) gaps.push('Unidentified check.');
    else if (c.outcome === 'fail') failures.push(ci
      ? reason + ' failed on ' + revision + '. Review the failure and rerun the check.'
      : reason + '. Resolve the review on ' + revision + ' and refresh evidence.');
    else if (c.outcome === 'pending') pending.push(reason + ' is pending. Refresh evidence after it finishes.');
    else if (c.outcome === 'skipped') {
      if (!ci || required.some(r => r.name === c.name && (r.app === undefined || r.app === c.app)))
        gaps.push(reason + ' was skipped. Run the required check before release.');
      else optional.add(c.name);
    } else if (c.outcome !== 'pass') gaps.push(reason);
  }
  if (optional.size && !passed && !pending.length) gaps.push('No CI check passed on ' + revision + '.');
  const notes = optional.size ? ['Optional checks (' + [...optional].join(', ') + ') were skipped.'] : [];
  const reasons = [...new Set([...failures, ...gaps, ...pending])];
  if (reasons.length)
    return { state: failures.length ? 'Not ready' : gaps.length ? 'Unknown' : 'In progress', reasons: [...reasons, ...notes] };
  return {
    state: 'Ready',
    reasons: [
      passed +
        ' CI result(s) passed on ' +
        revision +
        '. ' +
        e.reviews.length +
        ' request(s) checked. No open issues labelled ' +
        m.policy.blocker +
        '.',
      ...notes,
    ],
  };
}
