import { assess } from '../domain/branch.ts';
// Pure functions that turn database rows into the domain model, so the same impact, recovery and
// readiness rules run on every snapshot. Nothing here reads a clock or the network.

import { analyze, type Analysis } from '../domain/analysis.ts';
import { RESOURCE_KINDS } from '../domain/manifest.ts';
import { evaluateReadiness, type ReadinessInput } from '../domain/readiness.ts';
import { compareText, fingerprint } from '../domain/util.ts';
import type { Person } from '../domain/recovery.ts';
import type { Candidate, Change, ChangeType, DomainDependency, DomainResource, Evidence, Finding, Gate, Outcome, Policy, Readiness, ResourceKind, ReviewStatus } from '../domain/types.ts';
import { STALE_AFTER_MS, STATE_WORDS, summariseSources, type SourceState } from '../domain/coverage.ts';
import type { ChangeRow, DependencyRow, FindingRow, PlanRow, RecordRow, ReleaseRow, RepoRow, ResourceRow, SignoffRow, Snapshot, SourceRow, TaskRow } from './types.ts';

const KNOWN_KINDS = new Set<string>(RESOURCE_KINDS);
const kindOf = (k: string): ResourceKind => (KNOWN_KINDS.has(k) ? (k as ResourceKind) : 'file');

export const OPEN_CHANGE_DAYS = 14;
export const MAX_OPEN_CHANGES = 50;

export function memberName(s: Pick<Snapshot, 'members'>, userId: string | null | undefined): string {
  if (!userId) return 'Unassigned';
  return s.members.find((m) => m.user_id === userId)?.display_name ?? 'Someone who left this workspace';
}

export function people(s: Pick<Snapshot, 'members'>): Person[] {
  return s.members.map((m) => ({ id: m.user_id, name: m.display_name, role: m.role }));
}

export function repoName(s: Pick<Snapshot, 'repositories'>, repoId: string | null): string | null {
  return repoId ? (s.repositories.find((r) => r.id === repoId)?.full_name ?? null) : null;
}

// ------------------------------------------------------------------ graph

const reviewOf = (d: DependencyRow): ReviewStatus =>
  d.status === 'rejected' ? 'rejected' : d.status === 'retired' ? 'retired' : d.status === 'proposed' ? 'unreviewed' : d.confidence === 'confirmed' ? 'confirmed' : 'unreviewed';

export type DomainModel = {
  resources: DomainResource[];
  dependencies: DomainDependency[];
  changes: Change[];
  /** Links whose endpoint is archived or hidden: they are not drawn or traversed, and are counted. */
  hiddenLinks: number;
  /** True when a query hit its row cap: the graph is a part, so an analysis over it is not complete. */
  partial: boolean;
};

function changeType(kinds: readonly ResourceKind[]): ChangeType {
  if (kinds.includes('migration')) return 'schema';
  if (kinds.includes('api')) return 'api';
  if (kinds.length > 0 && kinds.every((k) => k === 'docs' || k === 'wiki')) return 'docs';
  return 'code';
}

export function toDomain(s: Snapshot, changeRows: readonly ChangeRow[] = s.changes): DomainModel {
  const live = s.resources.filter((r) => r.archived_at === null);
  const ids = new Set(live.map((r) => r.id));
  const byId = new Map(live.map((r) => [r.id, r]));
  const resources: DomainResource[] = live.map((r) => {
    const repo = repoName(s, r.repository_id);
    const base: DomainResource = { id: r.id, label: r.label, kind: kindOf(r.kind), owner: r.owner_user_id };
    if (repo) base.scope = repo;
    if (r.paths[0]) base.locator = r.paths[0];
    return base;
  });
  let hiddenLinks = 0;
  const dependencies: DomainDependency[] = [];
  for (const d of s.dependencies) {
    if (!ids.has(d.from_resource) || !ids.has(d.to_resource)) {
      hiddenLinks += 1;
      continue;
    }
    dependencies.push({
      id: d.id, prerequisite: d.from_resource, dependent: d.to_resource, evidence: d.evidence, confidence: d.confidence, kind: d.kind, source: 'workspace', review: { status: reviewOf(d) },
    });
  }
  const changes: Change[] = changeRows.map((c) => {
    const touched = c.resource_ids.filter((id) => ids.has(id));
    const kinds = touched.map((id) => kindOf(byId.get(id)!.kind));
    const repo = repoName(s, c.repository_id);
    const repoSources = s.sources.filter((x) => x.repository_id === c.repository_id && (x.kind === 'git' || x.kind === 'pull_requests'));
    const limited = c.repository_id !== null && repoSources.some((x) => x.state !== 'current');
    const label = c.summary ?? c.kind;
    const out: Change = {
      id: c.id, origin: c.kind === 'manual' ? 'manual' : 'github', summary: label, type: changeType(kinds), resources: touched, head: c.head_sha ?? '', observedAt: c.occurred_at,
      coverage: limited || touched.length === 0 ? 'limited' : 'complete',
    };
    if (repo) out.repo = repo;
    if (touched.length === 0) {
      out.unmapped = [label];
      out.coverageNote = 'This change touched nothing Relay has mapped to a resource.';
    }
    return out;
  });
  return { resources, dependencies, changes, hiddenLinks, partial: s.truncated.some((t) => t === 'resources' || t === 'dependencies') };
}

/** Changes from the last OPEN_CHANGE_DAYS days, newest first, at most MAX_OPEN_CHANGES. */
export function openChangeRows(s: Pick<Snapshot, 'changes'>, now: Date): ChangeRow[] {
  const from = now.getTime() - OPEN_CHANGE_DAYS * 86_400_000;
  return s.changes
    .filter((c) => ['manual', 'ref-update', 'pull-request', 'push', 'wiki'].includes(c.kind) && Date.parse(c.occurred_at) >= from)
    .sort((a, b) => Date.parse(b.occurred_at) - Date.parse(a.occurred_at) || (a.id < b.id ? -1 : 1))
    .slice(0, MAX_OPEN_CHANGES);
}

/** Runs the engine over the live graph. A capped read makes the result incomplete rather than wrong. */
export function analyzeLive(s: Snapshot, changeRows: readonly ChangeRow[], opts: { maxEdges?: number; clock?: () => number } = {}): { analysis: Analysis; model: DomainModel } {
  const model = toDomain(s, changeRows);
  const result = analyze({ resources: model.resources, dependencies: model.dependencies, changes: model.changes, ...(opts.maxEdges ? { maxEdges: opts.maxEdges } : {}), ...(opts.clock ? { clock: opts.clock } : {}) });
  // Include event identity: a new event touching the same roots is still new work.
  const events = changeRows.filter(c => ['manual', 'ref-update', 'pull-request', 'push', 'wiki'].includes(c.kind))
    .map(c => [c.id, c.occurred_at]).sort((a,b) => compareText(a[0]!, b[0]!));
  const analysis = { ...result, key: fingerprint({ graphAndRoots: result.key, events }), changeIds: changeRows.map(c => c.id) };
  if (model.partial && analysis.complete) {
    return {
      model,
      analysis: { ...analysis, complete: false, outcome: 'incomplete', summary: 'Relay loaded only part of this graph (a read hit its row limit), so what is not listed is unknown, not unaffected.' },
    };
  }
  return { analysis, model };
}

// ------------------------------------------------------------------ sources

export type EffectiveSource = { kind: string; state: SourceState; lastSuccessAt: string | null; scope: string; omissions: string[]; nextAction: string };
export type RepoSources = { repo: RepoRow; sources: EffectiveSource[]; summary: SourceState };

const STATES = new Set<string>(Object.keys(STATE_WORDS));

export function effectiveSources(s: Pick<Snapshot, 'repositories' | 'sources'>, now: Date): RepoSources[] {
  return s.repositories.map((repo) => {
    const rows = s.sources.filter((x) => x.repository_id === repo.id);
    const sources = rows.map((r: SourceRow): EffectiveSource => {
      let state = (STATES.has(r.state) ? r.state : 'stale') as SourceState;
      let nextAction = r.next_action ?? 'Nothing to do.';
      if (repo.status === 'disconnected') {
        state = 'disconnected';
        nextAction = 'Reconnect the repository to resume. Nothing from it is read while it is disconnected.';
      } else if (repo.status === 'access-removed' && state !== 'unsupported') {
        state = 'permission-required';
        nextAction = 'Add this repository back to the GitHub App installation, then press Sync now.';
      } else if (state === 'current' && (r.last_success_at === null || now.getTime() - Date.parse(r.last_success_at) > STALE_AFTER_MS)) {
        state = 'stale';
        nextAction = 'No updates have arrived for a while. Press Sync now, and check that the webhook is delivering.';
      }
      return { kind: r.kind, state, lastSuccessAt: r.last_success_at, scope: r.scope_note ?? '', omissions: r.omissions, nextAction };
    });
    const summary = sources.length ? summariseSources(sources.map((x) => x.state)) : repo.status === 'disconnected' ? 'disconnected' : 'stale';
    return { repo, sources, summary };
  });
}

/** Limit automatic catch-up to visible stale repositories and roles allowed to sync. */
export function catchUpRepositories(s: Snapshot, now: Date, preferred?: string | null): string[] {
  if (s.me.role !== 'owner' && s.me.role !== 'lead') return [];
  return effectiveSources(s, now)
    .filter(({ repo, sources }) => repo.status === 'active' && (!sources.length || sources.some(x => x.state === 'stale')))
    .sort((a, b) => Number(b.repo.id === preferred) - Number(a.repo.id === preferred) || (a.repo.last_sync_at ?? '').localeCompare(b.repo.last_sync_at ?? ''))
    .slice(0, 3).map(x => x.repo.id);
}

// ------------------------------------------------------------------ releases

const OUTCOME: Record<string, Outcome> = { success: 'success', failure: 'failure', pending: 'pending', cancelled: 'cancelled', skipped: 'skipped', neutral: 'unknown' };

export type ReleaseModel =
  | { restricted: true; release: ReleaseRow }
  | { restricted: false; release: ReleaseRow; policy: Policy | null; candidate: Candidate | null; analysis: Analysis | null; changes: Change[]; readiness: Readiness; plan: PlanRow | null; tasks: TaskRow[]; planStale: boolean; truncated: boolean; unreviewedChanges: ChangeRow[] };

export const checkNameOf = (g: { key: string; check_identity: Record<string, unknown> }): string => (typeof g.check_identity?.name === 'string' && g.check_identity.name ? (g.check_identity.name as string) : g.key);

/**
 * Prerequisites first, then by key. Rows arrive in no particular order, and two people looking at the same
 * release must see the same order of gates, so the order is derived from the gates themselves.
 */
export function orderGateRows<T extends { key: string; depends_on: readonly string[] }>(rows: readonly T[]): T[] {
  const keys = new Set(rows.map((r) => r.key));
  const done = new Set<string>();
  const out: T[] = [];
  let rest = [...rows].sort((a, b) => compareText(a.key, b.key));
  while (rest.length) {
    const wave = rest.filter((r) => r.depends_on.every((k) => done.has(k) || !keys.has(k)));
    // A cycle leaves nothing ready: take what is left in key order rather than looping forever.
    const take = wave.length ? wave : rest;
    for (const r of take) { out.push(r); done.add(r.key); }
    rest = rest.filter((r) => !take.includes(r));
  }
  return out;
}

/** The approved plan of a release if there is one, otherwise the newest proposed one. */
export function currentPlan(s: Pick<Snapshot, 'plans'>, releaseId: string): PlanRow | null {
  const mine = s.plans.filter((p) => p.release_id === releaseId);
  const approved = mine.filter((p) => p.status === 'approved').sort((a, b) => Date.parse(b.approved_at ?? b.created_at) - Date.parse(a.approved_at ?? a.created_at))[0];
  return approved ?? mine.filter((p) => p.status === 'proposed').sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))[0] ?? null;
}

/** The release scope includes shared resources and upstream dependencies. Use all loaded
 * changes, not the 14-day Impact view, so an unresolved change cannot expire into Ready.
 * Status/CI activity is not a code change. Unknown refs remain relevant conservatively. */
export function relevantReleaseChanges(s: Snapshot, releaseId: string): ChangeRow[] {
  const releaseRepos = s.releaseRepos.filter((r) => r.release_id === releaseId);
  const repoIds = new Set(releaseRepos.map((r) => r.repository_id));
  const releaseRefs = new Map(releaseRepos.map((r) => [r.repository_id, r.ref]));
  const resources = s.resources.filter((r) => r.archived_at === null);
  const activeIds = new Set(resources.map((r) => r.id));
  const scoped = new Set(resources.filter((r) => r.repository_id === null || repoIds.has(r.repository_id)).map((r) => r.id));
  const upstream = new Map<string, string[]>();
  for (const edge of s.dependencies) {
    if (edge.status === 'rejected' || edge.status === 'retired' || !activeIds.has(edge.from_resource) || !activeIds.has(edge.to_resource)) continue;
    const list = upstream.get(edge.to_resource) ?? [];
    list.push(edge.from_resource);
    upstream.set(edge.to_resource, list);
  }
  const queue = [...scoped];
  for (let i = 0; i < queue.length; i += 1) {
    for (const parent of upstream.get(queue[i]!) ?? []) {
      if (!scoped.has(parent)) { scoped.add(parent); queue.push(parent); }
    }
  }
  const upstreamRepos = new Set(resources.filter((r) => scoped.has(r.id) && r.repository_id !== null).map((r) => r.repository_id));
  const matches: ChangeRow[] = [];
  for (const change of s.changes) {
    if (!['manual', 'ref-update', 'pull-request', 'push', 'wiki'].includes(change.kind)) continue;
    const candidateRef = change.repository_id ? releaseRefs.get(change.repository_id) : undefined;
    if (change.ref !== null && candidateRef && !refsMatch(change.ref, candidateRef)) continue;
    const relevant = change.resource_ids.some((id) => scoped.has(id) || !activeIds.has(id))
      || (change.repository_id !== null && repoIds.has(change.repository_id))
      || (change.resource_ids.length === 0 && (change.repository_id === null || upstreamRepos.has(change.repository_id)));
    if (relevant) matches.push(change);
  }
  return matches.sort((a,b) => Date.parse(b.occurred_at) - Date.parse(a.occurred_at) || compareText(a.id,b.id));
}

function refsMatch(eventRef: string, candidateRef: string): boolean {
  if (eventRef === candidateRef) return true;
  const prefix = /^refs\/(?:heads|tags)\//;
  const eventIsQualified = prefix.test(eventRef);
  const candidateIsQualified = prefix.test(candidateRef);
  if (eventIsQualified && candidateIsQualified) return false;
  const eventName = eventRef.replace(prefix, '');
  const candidateName = candidateRef.replace(prefix, '');
  return eventName === candidateName;
}

export function latestRelevantChange(s: Snapshot, releaseId: string): string | undefined {
  return relevantReleaseChanges(s, releaseId)[0]?.occurred_at;
}

const RELEASE_INPUT_TABLES = new Set(['branch_monitors', 'repositories', 'resources', 'dependencies', 'change_events', 'release_change_reviews', 'release_repositories', 'release_gates', 'verification_records', 'signoffs', 'recovery_plans', 'plan_tasks', 'findings']);

export function releaseModel(s: Snapshot, releaseId: string, analysis: Analysis | null, now = Date.parse(s.fetchedAt)): ReleaseModel | null {
  const release = s.releases.find((r) => r.id === releaseId);
  if (!release) return null;
  // Hidden inputs mean no verdict at all: a partial verdict could be read as a clean one.
  if (s.restricted.includes(releaseId)) return { restricted: true, release };

  const gateRows = orderGateRows(s.gates.filter((g) => g.release_id === releaseId && g.policy_version === release.policy_version));
  const policy: Policy | null = gateRows.length === 0 ? null : {
    version: release.policy_version, name: release.name,
    gates: gateRows.map((g): Gate => ({ id: g.key, name: g.name, kind: g.kind, check: checkNameOf(g), after: g.depends_on, covers: [], description: '' })),
  };
  const tuples = s.releaseRepos.filter((r) => r.release_id === releaseId).flatMap((r) => {
    const repo = repoName(s, r.repository_id);
    return repo && r.head_sha ? [{ repo, ref: r.ref, revision: r.head_sha }] : [];
  });
  const candidate: Candidate | null = tuples.length ? { release: release.name, revisions: tuples } : null;

  const gateById = new Map(s.gates.filter((g) => g.release_id === releaseId).map((g) => [g.id, g]));
  const tupleFor = (repo: string | null, revision: string) => tuples.find((t) => (repo === null || t.repo === repo) && t.revision === revision) ?? tuples.find((t) => repo === null || t.repo === repo) ?? tuples[0];
  const evidence: Evidence[] = [];
  for (const r of s.records.filter((x) => x.release_id === releaseId)) {
    const gate = gateById.get(r.gate_id);
    if (!gate) continue;
    const repo = repoName(s, r.repository_id);
    const t = tupleFor(repo, r.revision);
    evidence.push({
      id: r.id, candidateChanged: !!r.recorded_by && release.candidate_version !== r.candidate_version, gateId: gate.key, check: checkNameOf(gate), source: r.recorded_by ? 'recorded' : 'ci', repo: repo ?? t?.repo ?? '', ref: r.provider_ref ?? t?.ref ?? '', revision: r.revision, policyVersion: r.policy_version,
      runId: r.run_id, attempt: r.attempt, startedAt: r.started_at, observedAt: r.created_at, outcome: OUTCOME[r.outcome] ?? 'unknown',
      ...(r.recorded_by ? { reviewer: r.recorded_by } : {}), ...(r.source_url ? { url: r.source_url } : {}),
    });
  }
  // A sign-off may rest on a check result or on another sign-off, so both are looked up by id.
  const recordGate = new Map<string, string | undefined>([...s.records.map((r) => [r.id, gateById.get(r.gate_id)?.key] as const), ...s.signoffs.map((x) => [x.id, gateById.get(x.gate_id)?.key] as const)]);
  for (const so of s.signoffs.filter((x) => x.release_id === releaseId)) {
    const gate = gateById.get(so.gate_id);
    if (!gate) continue;
    const t = tupleFor(null, so.revision);
    const basedOn: Record<string, string> = {};
    for (const id of so.based_on) {
      const key = recordGate.get(id);
      if (key) basedOn[key] = id;
    }
    evidence.push({
      id: so.id, candidateChanged: release.candidate_version !== so.candidate_version, gateId: gate.key, check: checkNameOf(gate), source: 'human', repo: t?.repo ?? '', ref: t?.ref ?? '', revision: so.revision, policyVersion: so.policy_version, runId: so.id, attempt: 1,
      startedAt: so.created_at, observedAt: so.created_at, outcome: so.decision === 'approve' ? 'success' : 'failure', reviewer: so.user_id, basedOn,
    });
  }

  const findings: Finding[] = s.findings.filter((f) => f.release_id === releaseId).map((f: FindingRow) => ({
    id: f.id, kind: f.gating ? 'blocking' : 'advisory', source: 'recorded', title: f.title, detail: '', gating: f.gating ? 'Blocks the release until a lead reviews it.' : 'Advisory: visible until reviewed, never a gate.',
    status: f.reviewed_by ? 'reviewed' : 'open', ...(f.reviewed_by ? { reviewedBy: f.reviewed_by } : {}), ...(f.reviewed_at ? { reviewedAt: f.reviewed_at } : {}),
  }));

  for (const tuple of s.releaseRepos.filter(x => x.release_id === releaseId)) {
    const repo = s.repositories.find(r=>r.id===tuple.repository_id);
    const monitor = s.monitors?.find(m=>m.repository_id===tuple.repository_id);
    const report = assess(monitor,now,tuple);
    const offline = !repo || repo.status !== 'active';
    if (offline || (monitor && report.state !== 'Ready')) {
      findings.push({id:'branch-'+tuple.repository_id,kind:'blocking',source:'recorded',title:repo?.full_name ?? 'Repository',
        detail:offline ? 'Repository is not active.' : report.state+' · '+report.reasons.join(' '),
        gating:'Refresh the monitored branch or update the candidate.',status:'open'});
    }
  }
  const plan = currentPlan(s, releaseId);
  const tasks = plan ? s.tasks.filter((t) => t.plan_id === plan.id).sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)) : [];
  const approved = plan?.status === 'approved';
  const openPlanTasks = approved ? tasks.filter((t) => t.status === 'todo' || t.status === 'doing').length : 0;
  const relevant = relevantReleaseChanges(s, releaseId);
  const releaseDerived = analyzeLive(s, relevant);
  const releaseAnalysis = s.resources.length ? releaseDerived.analysis : analysis;
  const planStale = Boolean(approved && releaseAnalysis && plan && plan.analysis_key !== releaseAnalysis.key);
  const evidenceAfter = relevant[0]?.occurred_at;
  const reviewed = new Set((s.changeReviews ?? []).filter(r => r.release_id === releaseId).map(r => r.change_id));
  const analyzedIds = new Set(releaseAnalysis?.changeIds ?? []);
  const unreviewedChanges = relevant.filter(c => release.created_at && Date.parse(c.created_at ?? c.occurred_at) >= Date.parse(release.created_at)
    && !reviewed.has(c.id) && !(approved && !planStale && releaseAnalysis?.complete && plan?.approved_at
      && analyzedIds.has(c.id) && Date.parse(c.created_at ?? c.occurred_at) <= Date.parse(plan.approved_at)));
  const truncated = s.truncated.some((t) => RELEASE_INPUT_TABLES.has(t));
  const incompleteInputs = truncated || s.releaseRepos.filter((r) => r.release_id === releaseId).length !== tuples.length;
  const input: ReadinessInput = {
    policy, candidate, evidence, work: [], openPlanTasks,
    analysis: releaseAnalysis ? { complete: releaseAnalysis.complete, outcome: releaseAnalysis.outcome, counts: releaseAnalysis.counts, summary: releaseAnalysis.summary } : null,
    findings, planStale, incompleteInputs, uncoveredChangeCount: unreviewedChanges.length, ...(evidenceAfter ? { evidenceAfter } : {}), nameOf: (id) => memberName(s, id),
  };
  return { restricted: false, release, policy, candidate, analysis: releaseAnalysis, changes: releaseDerived.model.changes, readiness: evaluateReadiness(input), plan, tasks, planStale, truncated, unreviewedChanges };
}

// ------------------------------------------------------------------ small helpers for screens

/** A task is blocked while any task it waits for is not done. */
export function blockedBy(task: TaskRow, all: readonly TaskRow[]): string[] {
  return task.after_keys.filter((k) => all.find((t) => t.plan_id === task.plan_id && t.key === k)?.status !== 'done');
}

/** True when this person may change the task: leads and owners always; a contributor only their own. */
export function canEditTask(role: Snapshot['me']['role'], meId: string, task: TaskRow): boolean {
  if (role === 'owner' || role === 'lead') return true;
  return role === 'contributor' && task.owner_user_id === meId;
}

export const canLead = (role: Snapshot['me']['role']) => role === 'owner' || role === 'lead';

/** Merge freshly polled rows into a snapshot, never touching what the poll does not carry. */
export function mergeLive(s: Snapshot, live: Pick<Snapshot, 'monitors' | 'inbox' | 'members' | 'expiredAccess' | 'repositories' | 'sources' | 'changes' | 'changeReviews' | 'activity' | 'records' | 'findings' | 'signoffs' | 'plans' | 'tasks' | 'restricted' | 'truncated' | 'fetchedAt'>): Snapshot {
  const me = live.members.find((m) => m.user_id === s.meId) ?? s.me;
  const staticTables = new Set(['resources', 'dependencies', 'release_gates', 'release_repositories']);
  const truncated = [...new Set([...s.truncated.filter((t) => staticTables.has(t)), ...live.truncated])];
  return { ...s, ...live, me, truncated };
}

export type { RecordRow, SignoffRow, ResourceRow };
