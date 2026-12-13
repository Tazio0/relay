import type { Analysis } from './analysis.ts';
import type {
  Candidate,
  Evidence,
  Finding,
  Gate,
  GateState,
  Outcome,
  Policy,
  Readiness,
  Reason,
  ReadinessStatus,
  StaleReason,
} from './types.ts';
import { compareText, epoch, plural } from './util.ts';

// ---------------------------------------------------------------------------
// Policy
// ---------------------------------------------------------------------------

/** Returns the gates ordered so that every gate comes after the gates it depends on, or the cycle. */
export function orderGates(gates: readonly Gate[]): { ok: true; order: Gate[] } | { ok: false; cycle: string[] } {
  const byId = new Map(gates.map((g) => [g.id, g]));
  const order: Gate[] = [];
  const state = new Map<string, 'visiting' | 'done'>();
  const stack: string[] = [];
  let cycle: string[] | null = null;
  const visit = (id: string): void => {
    if (cycle) return;
    const mark = state.get(id);
    if (mark === 'done') return;
    if (mark === 'visiting') {
      cycle = [...stack.slice(stack.indexOf(id)), id];
      return;
    }
    const gate = byId.get(id);
    if (!gate) return;
    state.set(id, 'visiting');
    stack.push(id);
    for (const prerequisite of gate.after ?? []) visit(prerequisite);
    stack.pop();
    state.set(id, 'done');
    order.push(gate);
  };
  for (const gate of [...gates].sort((a, b) => compareText(a.id, b.id))) visit(gate.id);
  return cycle ? { ok: false, cycle } : { ok: true, order };
}

export function validatePolicy(policy: Policy): string[] {
  const problems: string[] = [];
  const ids = new Set<string>();
  for (const gate of policy.gates) {
    if (ids.has(gate.id)) problems.push(`Duplicate gate id "${gate.id}"`);
    ids.add(gate.id);
    if (!gate.check) problems.push(`Gate "${gate.id}" has no check identity`);
  }
  for (const gate of policy.gates) {
    for (const prerequisite of gate.after ?? []) {
      if (!ids.has(prerequisite)) problems.push(`Gate "${gate.id}" waits for unknown gate "${prerequisite}"`);
      if (prerequisite === gate.id) problems.push(`Gate "${gate.id}" waits for itself`);
    }
  }
  const ordered = orderGates(policy.gates);
  if (!ordered.ok) problems.push(`Gate order has a cycle: ${ordered.cycle.join(' → ')}`);
  return problems;
}

// ---------------------------------------------------------------------------
// Evidence matching
// ---------------------------------------------------------------------------

/** Latest-attempt order: when the run started, then attempt number, then run id. Never the arrival time. */
export function compareAttempts(a: Evidence, b: Evidence): number {
  return epoch(a.startedAt) - epoch(b.startedAt) || a.attempt - b.attempt || compareText(a.runId, b.runId) || compareText(a.id, b.id);
}

function whyNotCounted(e: Evidence, policy: Policy, candidate: Candidate): { reason: StaleReason; detail: string } | null {
  if (e.candidateChanged) return { reason: 'other-candidate', detail: 'the release candidate changed after this decision' };
  if (e.policyVersion !== policy.version) {
    return { reason: 'other-policy', detail: `recorded under policy v${e.policyVersion}; current policy is v${policy.version}` };
  }
  const sameRepo = candidate.revisions.filter((r) => r.repo === e.repo);
  if (sameRepo.length === 0) return { reason: 'other-repo', detail: `recorded for ${e.repo}, which is not part of this candidate` };
  const sameRef = sameRepo.filter((r) => r.ref === e.ref);
  if (sameRef.length === 0) return { reason: 'other-ref', detail: `recorded on ${e.ref}; this candidate is on ${sameRepo.map((r) => r.ref).join(', ')}` };
  if (!sameRef.some((r) => r.revision === e.revision)) {
    return { reason: 'other-revision', detail: `recorded on ${e.revision}; this candidate is ${sameRef.map((r) => r.revision).join(', ')}` };
  }
  return null;
}

function describeOutcome(outcome: Outcome): string {
  return outcome === 'success' ? 'passed' : outcome === 'failure' ? 'failed' : outcome === 'pending' ? 'is still running' : outcome === 'cancelled' ? 'was cancelled' : outcome === 'skipped' ? 'was skipped' : 'has an unknown result';
}

/**
 * Evaluate every gate against the exact candidate. Only evidence for the same repo, ref,
 * revision and policy version counts, and the latest attempt decides. A human sign-off
 * counts only while the checks it reviewed are still the current ones.
 */
export function evaluateGates(policy: Policy, candidate: Candidate, evidence: readonly Evidence[], nameOf: (personId: string) => string = (id) => id, evidenceAfter?: string): GateState[] {
  const ordered = orderGates(policy.gates);
  if (!ordered.ok) throw new Error(`Policy gates contain a cycle: ${ordered.cycle.join(' → ')}`);
  const states = new Map<string, GateState>();
  const decisive = new Map<string, Evidence>();

  for (const gate of ordered.order) {
    const mine = evidence.filter((e) => e.check === gate.check && (e.gateId === undefined || e.gateId === gate.id));
    const counted: Evidence[] = [];
    const ignored: GateState['ignored'] = [];
    for (const e of mine) {
      const why = whyNotCounted(e, policy, candidate);
      if (why) ignored.push({ evidenceId: e.id, reason: why.reason, detail: why.detail });
      else counted.push(e);
    }
    counted.sort(compareAttempts);
    const latest = counted[counted.length - 1];
    for (const e of counted) {
      if (e !== latest) ignored.push({ evidenceId: e.id, reason: 'superseded', detail: `attempt ${e.attempt} of run ${e.runId} ${describeOutcome(e.outcome)}; a later attempt decides` });
    }
    const base = { gateId: gate.id, name: gate.name, kind: gate.kind, ignored: ignored.sort((a, b) => compareText(a.evidenceId, b.evidenceId)) };

    const prerequisites = (gate.after ?? []).map((id) => states.get(id)!).filter(Boolean);
    const notReady = prerequisites.filter((p) => p.state !== 'current');

    if (!latest) {
      if (notReady.length) {
        states.set(gate.id, { ...base, state: 'waiting', reason: `Waiting for ${notReady.map((p) => p.name).join(' and ')} to pass on this revision first.` });
      } else if (ignored.length) {
        const sample = ignored[0]!;
        states.set(gate.id, { ...base, state: 'stale', reason: `Earlier evidence does not count: ${sample.detail}.` });
      } else {
        states.set(gate.id, { ...base, state: 'missing', reason: gate.kind === 'manual' ? 'No sign-off recorded for this revision.' : 'No run recorded for this revision.' });
      }
      continue;
    }

    const common = { ...base, evidenceId: latest.id, outcome: latest.outcome };
    if (latest.outcome === 'failure') {
      states.set(gate.id, { ...common, state: 'failed', reason: gate.kind === 'manual' ? `Sign-off declined${latest.reviewer ? ` by ${nameOf(latest.reviewer)}` : ''}.` : `Latest attempt failed (run ${latest.runId}, attempt ${latest.attempt}). It blocks until a later attempt passes.` });
      continue;
    }
    if (latest.outcome === 'pending') {
      states.set(gate.id, { ...common, state: 'pending', reason: `Run ${latest.runId} is still running.` });
      continue;
    }
    if (latest.outcome !== 'success') {
      states.set(gate.id, { ...common, state: 'not-satisfied', reason: `Latest attempt ${describeOutcome(latest.outcome)}, which does not satisfy the gate.` });
      continue;
    }

    // A pass that predates a relevant change is history, even on the same commit.
    // Mark it here so progress, dependent gates and sign-off controls all agree.
    if (evidenceAfter !== undefined && !(Date.parse(latest.startedAt) > Date.parse(evidenceAfter))) {
      const detail = 'it did not start after the latest relevant change';
      states.set(gate.id, {
        ...common, state: 'stale',
        reason: gate.kind === 'manual' ? 'Sign off again after the recorded change.' : 'Run this check again after the recorded change.',
        ignored: [...ignored, { evidenceId: latest.id, reason: 'before-change', detail }],
      });
      continue;
    }

    // Success. A gate that waits for others only counts if those are current and, for a
    // human sign-off, only if it reviewed exactly the evidence that is current now.
    if (notReady.length) {
      states.set(gate.id, {
        ...common,
        state: 'stale',
        reason: `Recorded before ${notReady.map((p) => p.name).join(' and ')} passed on this revision, so it does not count.`,
        ignored: [...ignored, { evidenceId: latest.id, reason: 'prerequisite-changed' as const, detail: 'prerequisite gates are not current' }].sort((a, b) => compareText(a.evidenceId, b.evidenceId)),
      });
      continue;
    }
    if (gate.kind === 'manual' && (gate.after?.length ?? 0) > 0) {
      const reviewed = latest.basedOn ?? {};
      const mismatch = (gate.after ?? []).filter((id) => reviewed[id] !== decisive.get(id)?.id);
      if (mismatch.length) {
        states.set(gate.id, {
          ...common,
          state: 'stale',
          reason: `The sign-off reviewed different evidence than what is current for ${mismatch.map((id) => states.get(id)?.name ?? id).join(' and ')}. Sign off again.`,
          ignored: [...ignored, { evidenceId: latest.id, reason: 'prerequisite-changed' as const, detail: 'it reviewed evidence that has since been replaced' }].sort((a, b) => compareText(a.evidenceId, b.evidenceId)),
        });
        continue;
      }
    }
    decisive.set(gate.id, latest);
    states.set(gate.id, { ...common, state: 'current', reason: gate.kind === 'manual' ? `Signed off${latest.reviewer ? ` by ${nameOf(latest.reviewer)}` : ''} on this revision.` : `Passed on this revision (run ${latest.runId}, attempt ${latest.attempt}).` });
  }
  return policy.gates.map((g) => states.get(g.id)!);
}

// ---------------------------------------------------------------------------
// Readiness
// ---------------------------------------------------------------------------

export type WorkItem = { id: string; title: string; done: boolean };

export type ReadinessInput = {
  policy: Policy | null;
  candidate: Candidate | null;
  evidence: readonly Evidence[];
  /** Planned work on the board for this release. */
  work: readonly WorkItem[];
  /** Tasks from the approved recovery plan that are not finished yet. */
  openPlanTasks?: number;
  analysis: Pick<Analysis, 'complete' | 'outcome' | 'counts' | 'summary'> | null;
  findings: readonly Finding[];
  /** The approved recovery plan was written before a newer event and needs a second look. */
  planStale?: boolean;
  /** Latest relevant recorded change: existing proof must be newer than this event. */
  evidenceAfter?: string;
  /** Relevant post-baseline changes without an approved current plan or attributed review. */
  uncoveredChangeCount?: number;
  /** A capped or incomplete release snapshot cannot establish readiness. */
  incompleteInputs?: boolean;
  /** Display names for people ids in messages. Defaults to the id. */
  nameOf?: (personId: string) => string;
};

const RANK: Record<ReadinessStatus, number> = { unconfigured: 0, blocked: 1, incomplete: 2, 'needs-verification': 3, ready: 4 };

/**
 * One pure function decides readiness. Nothing in the UI recomputes it, and nothing can mark
 * everything green: the only way to Ready is current evidence for every gate on this candidate.
 */
export function evaluateReadiness(input: ReadinessInput): Readiness {
  const reasons: Reason[] = [];
  const work = input.work;
  const boardDone = work.filter((w) => w.done).length;
  const blocking = input.findings.filter((f) => f.kind === 'blocking' && f.status === 'open');
  const advisory = input.findings.filter((f) => f.kind === 'advisory' && f.status === 'open');
  const empty = (gates: GateState[]): Readiness['counts'] => ({
    boardDone,
    boardTotal: work.length,
    gatesCurrent: gates.filter((g) => g.state === 'current').length,
    gatesTotal: gates.length,
    gatesFailed: gates.filter((g) => g.state === 'failed').length,
    gatesWaiting: gates.filter((g) => g.state === 'waiting').length,
    evidenceIgnored: gates.reduce((n, g) => n + g.ignored.length, 0),
    affectedNeedingReview: input.analysis?.counts.affected ?? 0,
    blockingFindings: blocking.length,
    advisoryFindings: advisory.length,
  });

  if (!input.policy || input.policy.gates.length === 0) {
    reasons.push({ code: 'no-policy', severity: 'blocker', text: 'No release policy is configured, so Relay cannot say what must be proven.' });
    return { status: 'unconfigured', headline: 'Unconfigured: no required checks are defined', reasons, counts: empty([]), gates: [] };
  }
  const problems = validatePolicy(input.policy);
  if (problems.length) {
    return {
      status: 'unconfigured',
      headline: 'Unconfigured: the release policy is invalid',
      reasons: problems.map((text) => ({ code: 'invalid-policy', severity: 'blocker' as const, text })),
      counts: empty([]),
      gates: [],
    };
  }
  if (!input.candidate || input.candidate.revisions.length === 0) {
    reasons.push({ code: 'no-candidate', severity: 'blocker', text: 'No release candidate is selected. Evidence must be tied to an exact revision.' });
    return { status: 'unconfigured', headline: 'Unconfigured: no release candidate', reasons, counts: empty([]), gates: [] };
  }

  const gates = evaluateGates(input.policy, input.candidate, input.evidence, input.nameOf, input.evidenceAfter);
  const counts = empty(gates);
  const candidateLabel = input.candidate.revisions.map((r) => r.revision).join(', ');

  const failed = gates.filter((g) => g.state === 'failed');
  for (const g of failed) reasons.push({ code: `gate-failed:${g.gateId}`, severity: 'blocker', text: `${g.name}: ${g.reason}` });
  for (const f of blocking) reasons.push({ code: `finding-open:${f.id}`, severity: 'blocker', text: `${f.title}: ${f.detail}` });

  const openWork = work.filter((w) => !w.done);
  if (openWork.length) reasons.push({ code: 'work-incomplete', severity: 'blocker', text: `${plural(openWork.length, 'planned task')} not done: ${openWork.map((w) => w.title).join(', ')}.` });
  if ((input.openPlanTasks ?? 0) > 0) {
    reasons.push({ code: 'plan-tasks-open', severity: 'blocker', text: `${plural(input.openPlanTasks ?? 0, 'recovery task')} still open.` });
  }

  const notCurrent = gates.filter((g) => g.state !== 'current' && g.state !== 'failed');
  for (const g of notCurrent) {
    reasons.push({ code: `gate-${g.state}:${g.gateId}`, severity: 'warning', text: `${g.name}: ${g.reason}` });
  }
  if (input.analysis && !input.analysis.complete) {
    reasons.push({ code: 'analysis-incomplete', severity: 'warning', text: 'Impact analysis did not finish, so some dependents are unknown rather than unaffected.' });
  }
  const uncoveredChange = gates.some((g) => g.ignored.some((item) => item.reason === 'before-change'));
  if (uncoveredChange) {
    reasons.push({ code: 'change-unverified', severity: 'warning', text: 'At least one check or sign-off needs fresh evidence after the recorded change.' });
  }
  const uncoveredCount = input.uncoveredChangeCount ?? 0;
  if (uncoveredCount > 0) {
    reasons.push({ code: 'change-coverage-open', severity: 'warning', text: `${plural(uncoveredCount, 'recorded change')} ${uncoveredCount === 1 ? 'needs' : 'need'} a current recovery plan or a lead review.` });
  }
  if (input.incompleteInputs) {
    reasons.push({ code: 'inputs-incomplete', severity: 'warning', text: 'Some release inputs are missing or the loaded data is incomplete. Relay cannot establish readiness.' });
  }
  if (input.planStale) {
    reasons.push({ code: 'plan-stale', severity: 'warning', text: 'The approved recovery plan predates a newer change. Review it before relying on it.' });
  }
  if (advisory.length) {
    reasons.push({ code: 'advisory-open', severity: 'info', text: `${plural(advisory.length, 'advisory item')} open: ${advisory.map((f) => f.title).join('; ')}. Advisory items do not gate the release.` });
  }

  let status: ReadinessStatus;
  let headline: string;
  if (failed.length || blocking.length) {
    status = 'blocked';
    headline = failed.length ? `Blocked: ${failed.map((g) => g.name).join(' and ')} failed on ${candidateLabel}` : `Blocked: ${plural(blocking.length, 'open blocking finding')}`;
  } else if (openWork.length || (input.openPlanTasks ?? 0) > 0) {
    status = 'incomplete';
    headline = `Incomplete: ${openWork.length ? plural(openWork.length, 'planned task') : plural(input.openPlanTasks ?? 0, 'recovery task')} still open`;
  } else if (counts.gatesCurrent < counts.gatesTotal || (input.analysis && !input.analysis.complete) || input.planStale || uncoveredChange || uncoveredCount > 0 || input.incompleteInputs) {
    status = 'needs-verification';
    headline = uncoveredChange ? 'Needs verification: a recorded change needs fresh evidence' :
      counts.gatesCurrent === counts.gatesTotal
        ? input.analysis && !input.analysis.complete
          ? 'Needs verification: impact analysis is incomplete'
          : input.incompleteInputs
            ? 'Needs verification: release inputs are incomplete'
            : uncoveredCount > 0 ? 'Needs verification: recorded change coverage is open' : 'Needs verification: the recovery plan needs review'
        : `Needs verification: ${counts.gatesCurrent} of ${counts.gatesTotal} required checks are current for ${candidateLabel}`;
  } else {
    status = 'ready';
    headline = `Ready for ${candidateLabel}`;
  }
  // Ready must never carry a blocker or warning.
  if (status === 'ready' && reasons.some((r) => r.severity !== 'info')) throw new Error('Invariant: Ready with open reasons');
  reasons.sort((a, b) => ({ blocker: 0, warning: 1, info: 2 })[a.severity] - ({ blocker: 0, warning: 1, info: 2 })[b.severity]);
  return { status, headline, reasons, counts, gates };
}

export function isReady(r: Readiness): boolean {
  return r.status === 'ready';
}

export function statusRank(status: ReadinessStatus): number {
  return RANK[status];
}

export const STATUS_LABEL: Record<ReadinessStatus, string> = {
  unconfigured: 'Unconfigured',
  blocked: 'Blocked',
  incomplete: 'Incomplete',
  'needs-verification': 'Needs verification',
  ready: 'Ready',
};
