import type { Snapshot } from './types.ts';

export type AlertSettings = { changes: boolean; failures: boolean; activity: boolean; muted: string[] };
export type InboxState = AlertSettings & { seen: string[] };
export type Alert = {
  key: string; repo: string; title: string; time: string; read: boolean;
  section: 'repositories' | 'impact' | 'releases';
};
export const initialInbox: InboxState = { changes: true, failures: true, activity: true, muted: [], seen: [] };
type Data = Pick<Snapshot,'repositories'|'changes'|'records'|'activity'|'restricted'|'gates'|'inbox'>;

/** Recompute from the current, permission-filtered snapshot. Never cache titles on the device. */
export function repositoryAlerts(s: Data): Alert[] {
  if (s.inbox === null) return [];
  const settings = s.inbox ?? initialInbox;
  const allowed = new Map(s.repositories.filter(r => !settings.muted.includes(r.id)).map(r => [r.id, r.full_name]));
  const seen = new Set(settings.seen);
  const items: Alert[] = [];
  function add(id: string | null, key: string, title: string, time: string, section: Alert['section']) {
    const repo = id && allowed.get(id);
    if (repo && Number.isFinite(Date.parse(time))) items.push({key, repo, title, time, section, read:seen.has(key)});
  }
  if (settings.changes) for (const row of s.changes) {
    add(row.repository_id, 'c:' + row.id, row.summary || row.kind, row.created_at || row.occurred_at, 'impact');
  }
  if (settings.failures) {
    const gates = new Map(s.gates.map(g => [g.id,g.name]));
    for (const run of s.records) if (run.outcome === 'failure' && !s.restricted.includes(run.release_id)) {
      add(run.repository_id, 'f:' + run.id, (gates.get(run.gate_id) ?? run.run_id) + ' · ' + run.revision.slice(0,8),
        run.completed_at || run.started_at, 'releases');
    }
  }
  if (settings.activity) for (const row of s.activity) {
    if (row.kind.startsWith('repository.') || row.kind.startsWith('installation.')) {
      add(row.repository_id, 'a:' + row.id, row.summary, row.created_at, 'repositories');
    }
  }
  return items.sort((a,b) => Date.parse(b.time)-Date.parse(a.time) || b.key.localeCompare(a.key)).slice(0,50);
}
