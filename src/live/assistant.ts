import { assess } from '../domain/branch.ts';
import { analyzeLive, effectiveSources, openChangeRows, releaseModel } from './derive.ts';
import type { Snapshot } from './types.ts';

// Never spread database rows into an external request. Exclude identities, comments,
// grants, links, paths, raw provider objects and every release with restricted inputs.
function label(value: string) {
  return value
    .replace(
      /https?:\/\/\S+|(?:gh[pousr]_|github_pat_|glpat-|sk-|AKIA|ASIA)[\w-]{8,}|[\w.+-]+@[\w.-]+\.[a-z]+|(?:password|api[_-]?key|token|secret)\s*[:=]\s*\S+|\b[A-Za-z0-9_-]{40,}\b/gi,
      '[redacted]',
    )
    .replace(/\p{Cc}/gu, ' ')
    .slice(0, 140);
}

// Reconfirm consent on any change to membership or to the set of visible repositories.
export function sharingScope(s: Snapshot): string {
  return JSON.stringify([
    s.workspace.id,
    s.meId,
    s.me.version,
    s.me.role,
    s.me.scope_all,
    s.repositories.map((r) => [r.id, r.status] as const).sort(([a], [b]) => a.localeCompare(b)),
  ]);
}

export function sameSharingScope(before: Snapshot, current: Snapshot) {
  return sharingScope(before) === sharingScope(current);
}

export function workspaceBrief(s: Snapshot, titles: boolean, now = new Date()) {
  const changes = openChangeRows(s, now);
  const { analysis } = analyzeLive(s, changes);
  const repos = effectiveSources(s, now).filter((r) => r.repo.status !== 'disconnected');
  const allowed = new Set(repos.map((r) => r.repo.id));
  const visible = s.releases.filter((r) => !s.restricted.includes(r.id));
  const plans = new Set(
    s.plans.filter((p) => p.status === 'approved' && visible.some((r) => r.id === p.release_id)).map((p) => p.id),
  );
  const tasks = s.tasks.filter((t) => plans.has(t.plan_id) && ['doing', 'todo'].includes(t.status));
  const recent = changes.filter((c) => !c.repository_id || allowed.has(c.repository_id));
  const caveat = s.truncated.length > 0 || analysis.outcome === 'incomplete';
  return {
    workspace: label(s.workspace.name),
    role: s.me.role,
    asOf: s.fetchedAt,
    coverage: caveat ? 'Partial data. Missing items are unknown.' : 'Visible data only. Lists are capped.',
    repositories: repos.slice(0, 8).map(({ repo, summary }) => {
      const m = s.monitors?.find((item) => item.repository_id === repo.id);
      const result = assess(m, now.getTime());
      return {
        name: label(repo.full_name),
        source: summary,
        branch: m ? label(m.branch) : null,
        revision: m?.evidence?.head?.slice(0, 12) ?? null,
        observedAt: m?.observed_at ?? null,
        readiness: result.state,
        reasons: result.reasons.slice(0, 4).map(label),
        checks: m?.evidence?.checks.slice(0, 6).map((c) => ({ name: label(c.name), result: c.outcome })) ?? [],
      };
    }),
    releases: visible.slice(0, 8).map((r) => {
      const model = releaseModel(s, r.id, analysis, now.getTime());
      return {
        name: label(r.name),
        readiness: !model || model.restricted || model.truncated ? 'Unknown' : model.readiness.status,
      };
    }),
    review: {
      changes: recent.length,
      affected: caveat ? null : analysis.counts.affected,
      ...(titles
        ? {
            recent: recent
              .slice(0, 8)
              .map((c) => ({ kind: c.kind, title: label(c.summary ?? ''), when: c.occurred_at })),
            resources: analysis.affected.slice(0, 8).map((a) => label(a.label)),
          }
        : {}),
    },
    work: {
      open: tasks.length,
      mine: tasks.filter((t) => t.owner_user_id === s.meId).length,
      help: tasks.filter((t) => t.help_requested).length,
      ...(titles
        ? {
            tasks: tasks.slice(0, 12).map((t) => ({
              title: label(t.title),
              status: t.status,
              mine: t.owner_user_id === s.meId,
              help: t.help_requested,
            })),
          }
        : {}),
    },
  };
}
