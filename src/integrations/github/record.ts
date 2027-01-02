import type { CoverageKind } from '../../domain/coverage.ts';
import type { Fact } from './facts.ts';

/** The small row kept for one fact in `change_events`. */
export type ChangeRecord = { factKey: string; kind: string; ref: string | null; headSha: string | null; summary: string; occurredAt: string; paths: string[]; sources: CoverageKind[] };

const short = (s: string | null) => (s ? s.slice(0, 7) : 'unknown');
const clip = (s: string, n = 120) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** Maps a fact to its stored record, or null for facts that only change connection state. */
export function toChangeRecord(f: Fact): ChangeRecord | null {
  const common = { factKey: f.factKey, occurredAt: f.occurredAt };
  switch (f.type) {
    case 'ref-update':
      return { ...common, kind: 'ref-update', ref: `refs/${f.refKind === 'tag' ? 'tags' : 'heads'}/${f.ref}`, headSha: f.after, paths: f.paths, sources: ['git', 'docs'],
        summary: clip(`${f.refKind === 'tag' ? 'Tag' : 'Branch'} ${f.ref}: ${f.deleted ? 'deleted' : f.created ? 'created' : f.forced ? 'force-pushed' : 'updated'} to ${short(f.after)}${f.summary ? ` (${f.summary})` : ''}`, 280) };
    case 'pull-request':
      return { ...common, kind: 'pull-request', ref: f.baseRef ? `refs/heads/${f.baseRef}` : null, headSha: f.mergeSha ?? f.headSha, paths: f.paths, sources: ['pull_requests'],
        summary: clip(`Pull request #${f.number} ${f.state}${f.draft ? ' (draft)' : ''}: ${f.title}${f.linkedIssues.length ? ` — closes #${f.linkedIssues.join(', #')}` : ''}`, 280) };
    case 'issue':
      return { ...common, kind: 'issue', ref: null, headSha: null, paths: [], sources: ['issues'], summary: clip(`Issue #${f.number} ${f.state}: ${f.title}`, 280) };
    case 'milestone':
      return { ...common, kind: 'milestone', ref: null, headSha: null, paths: [], sources: ['issues'], summary: clip(`Milestone #${f.number} ${f.state}: ${f.title}`, 280) };
    case 'check':
      return { ...common, kind: 'check', ref: f.type === 'check' && f.source === 'workflow_run' && f.headRef ? `refs/heads/${f.headRef}` : null, headSha: f.headSha, paths: [], sources: ['checks'], summary: clip(`${f.name}: ${f.outcome} on ${short(f.headSha)}${f.attempt > 1 ? ` (attempt ${f.attempt})` : ''}`, 280) };
    case 'release':
      return { ...common, kind: 'release', ref: `refs/tags/${f.tag}`, headSha: f.targetSha, paths: [], sources: ['releases'], summary: clip(`Release ${f.tag}${f.draft ? ' (draft)' : ''}${f.prerelease ? ' (pre-release)' : ''}: ${f.action}`, 280) };
    case 'repository':
      return { ...common, kind: 'repository', ref: null, headSha: null, paths: [], sources: ['git'], summary: clip(`Repository ${f.action}${f.visibility ? `, now ${f.visibility}` : ''}${f.archived ? ', archived' : ''}`, 280) };
    case 'wiki':
      return { ...common, kind: 'wiki', ref: null, headSha: null, paths: [], sources: ['wiki'], summary: clip(`Wiki page "${f.title}" ${f.action} (updates since connection only)`, 280) };
    case 'project-item':
      return { ...common, kind: 'project-item', ref: null, headSha: null, paths: [], sources: ['projects'], summary: clip(`Project item ${f.action}${f.field ? `: ${f.field.name} ${f.field.from ? `${f.field.from} → ` : '→ '}${f.field.to ?? 'empty'}` : ''}`, 280) };
    case 'installation':
    case 'installation-repositories':
      return null;
  }
}
