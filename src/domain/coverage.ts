/** Whether Relay may read a repository: the status the sync and the screens agree on. */
export type RepoStatus = 'active' | 'paused' | 'disconnected' | 'access-removed';

/** Matches the `sources.kind` values in the database. */
export type CoverageKind = 'git' | 'pull_requests' | 'issues' | 'checks' | 'docs' | 'releases' | 'projects' | 'wiki' | 'manifest';
export type CoverageStatus = 'covered' | 'limited' | 'permission-required' | 'unsupported' | 'not-requested';
export type SourceState = 'current' | 'syncing' | 'limited' | 'permission-required' | 'unsupported' | 'disconnected' | 'stale';

export type CoverageRow = {
  kind: CoverageKind; label: string; status: CoverageStatus; counted: number | null; detail: string;
  /** The permission to approve when part of this source could not be read. */
  needs?: string;
};

/** What each source reads, the permission and events behind it, and its bounds. Rendered as the coverage table. */
export const COVERAGE_TABLE: readonly { kind: CoverageKind; label: string; reads: string; permission: string; events: string; bounds: string }[] = [
  { kind: 'git', label: 'Branches, tags and commits', reads: 'Default branch head, up to four release branches, and paths reported on push', permission: 'Contents: read; Metadata: read', events: 'push, create, delete, repository', bounds: 'Paths come from up to 20 commits per push; a larger push triggers a resync from the provider' },
  { kind: 'pull_requests', label: 'Pull requests', reads: 'Recent pull requests, their base and head revisions, and the paths of the latest merges', permission: 'Pull requests: read', events: 'pull_request', bounds: 'The latest 200 pull requests; changed paths for the 15 most recent merges' },
  { kind: 'issues', label: 'Issues and milestones', reads: 'Issues, milestones, labels and assignees (pull requests are not counted twice)', permission: 'Issues: read', events: 'issues, milestone', bounds: 'The latest 200 issues' },
  { kind: 'checks', label: 'Checks, statuses and workflow runs', reads: 'Check runs, commit statuses and workflow runs for the latest revisions (no logs)', permission: 'Checks: read; Actions: read; Commit statuses: read', events: 'check_run, check_suite, workflow_run, status', bounds: 'The latest 5 revisions' },
  { kind: 'docs', label: 'Documentation, migrations and API descriptions', reads: 'Paths only: README and docs, migration files, OpenAPI files, workflows and tests', permission: 'Contents: read', events: 'push', bounds: 'File contents are not read unless the repository opts in; very large trees are reported as truncated' },
  { kind: 'releases', label: 'Releases', reads: 'Release tags, names and publication state', permission: 'Contents: read', events: 'release', bounds: 'The latest 30 releases' },
  { kind: 'projects', label: 'GitHub Projects', reads: 'Items of linked organisation Projects (v2) whose content is in an approved repository', permission: 'Organization Projects: read (organisation-owned projects only)', events: 'projects_v2_item (organisation level)', bounds: 'Items linked to other repositories are dropped; redacted items are counted, not shown' },
  { kind: 'wiki', label: 'Wiki', reads: 'Pages created or edited after the repository was connected', permission: 'Contents: read (not confirmed from provider documentation)', events: 'gollum', bounds: 'Updates since connection only. GitHub offers no way to read earlier wiki history, and deletions are not reported' },
  { kind: 'manifest', label: 'Relay manifest', reads: 'The .relay.json file in the default branch and its proposed graph mapping', permission: 'Contents: read, and the repository must opt in to content inspection', events: 'push', bounds: 'One file of at most 1 MB; graph declarations are persisted without replacing human decisions' },
];

export type SourceView = {
  state: SourceState;
  lastSuccessAt: string | null;
  scope: string;
  omissions: string[];
  nextAction: string;
};

export type SourceInput = {
  row: CoverageRow;
  repoStatus: RepoStatus;
  installationStatus?: 'active' | 'suspended' | 'removed';
  syncing: boolean;
  lastSuccessAt: string | null;
  now: Date;
  /** Without webhooks or a sync for this long, the source is shown as stale. */
  staleAfterMs?: number;
};

export const STALE_AFTER_MS = 24 * 60 * 60 * 1000;

/** The single place that turns what Relay knows into one of seven honest words. */
export function sourceState(i: SourceInput): SourceView {
  const base = { lastSuccessAt: i.lastSuccessAt, scope: i.row.detail, omissions: [] as string[] };
  if (i.repoStatus === 'disconnected') return { ...base, state: 'disconnected', nextAction: 'Reconnect the repository to resume. Nothing from it is read while it is disconnected.' };
  if (i.repoStatus === 'access-removed' || i.installationStatus === 'removed') return { ...base, state: 'permission-required', nextAction: 'Add this repository back to the GitHub App installation (GitHub → Settings → Applications → Relay → Configure).' };
  if (i.installationStatus === 'suspended') return { ...base, state: 'permission-required', nextAction: 'The GitHub App is suspended. Unsuspend it in GitHub, then press Sync now.' };
  if (i.row.status === 'permission-required') return { ...base, state: 'permission-required', omissions: [`${i.row.label}: not read`], nextAction: `Approve the ${permissionFor(i.row.kind)} permission for the Relay app on GitHub, then press Sync now.` };
  if (i.row.status === 'unsupported') return { ...base, state: 'unsupported', omissions: [`${i.row.label}: ${i.row.detail}`], nextAction: 'Nothing to do: Relay cannot read this in its current form.' };
  if (i.syncing) return { ...base, state: 'syncing', nextAction: 'Wait for the sync to finish, or leave it: the page updates itself.' };
  if (i.lastSuccessAt === null) return { ...base, state: 'stale', nextAction: 'This has not been read yet. Press Sync now.' };
  if (i.now.getTime() - Date.parse(i.lastSuccessAt) > (i.staleAfterMs ?? STALE_AFTER_MS)) return { ...base, state: 'stale', nextAction: 'No updates have arrived for a while. Press Sync now, and check that the webhook is delivering.' };
  if (i.row.status === 'limited') {
    const nextAction = i.row.needs ? `Approve the ${i.row.needs} permission for the Relay app on GitHub, then press Sync now.` : 'Nothing is wrong. Read the omission before relying on this source for sign-off.';
    return { ...base, state: 'limited', omissions: [`${i.row.label}: ${i.row.detail}`], nextAction };
  }
  return { ...base, state: 'current', nextAction: 'Nothing to do.' };
}

function permissionFor(kind: CoverageKind): string {
  return COVERAGE_TABLE.find((r) => r.kind === kind)?.permission.split(';')[0] ?? 'required';
}

const ORDER: SourceState[] = ['disconnected', 'permission-required', 'unsupported', 'syncing', 'stale', 'limited', 'current'];
/** The worst state among a repository's sources, for the Repositories list. */
export function summariseSources(states: readonly SourceState[]): SourceState {
  for (const s of ORDER) if (states.includes(s)) return s;
  return 'stale';
}

/** Words and shapes for each state: never colour alone. */
export const STATE_WORDS: Record<SourceState, { label: string; shape: string }> = {
  current: { label: 'Current', shape: '●' },
  syncing: { label: 'Syncing', shape: '◐' },
  limited: { label: 'Limited', shape: '◇' },
  'permission-required': { label: 'Permission required', shape: '▲' },
  unsupported: { label: 'Unsupported', shape: '✕' },
  disconnected: { label: 'Disconnected', shape: '○' },
  stale: { label: 'Stale', shape: '◌' },
};
