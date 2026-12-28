import { parseManifest } from '../../domain/manifest.ts';
import type { GitHubClient } from './client.ts';
import { ProviderError } from './client.ts';
import { COVERAGE_TABLE, type CoverageRow } from '../../domain/coverage.ts';
import { normaliseEvent } from './events.ts';
import type { Fact } from './facts.ts';
import { classifyPath, unsupportedFormats } from './paths.ts';
import { parseRepositoryInput } from '../../domain/repository.ts';

export type SyncTarget = {
  owner: string;
  repo: string;
  repoId: number;
  installationId: number;
  defaultBranch: string | null;
  contentInspection: boolean;
  branches?: string[];
  projects: { orgLogin: string; number: number }[];
};

export type SyncLimits = { pullRequestPages: number; issuePages: number; releases: number; mergedPrFiles: number; checkRevisions: number; resources: number; projectPages: number };
export const DEFAULT_LIMITS: SyncLimits = { pullRequestPages: 2, issuePages: 2, releases: 30, mergedPrFiles: 15, checkRevisions: 5, resources: 500, projectPages: 5 };

export type InventoryResource = { stableKey: string; kind: string; label: string; paths: string[] };

export type SyncOutput = {
  repository: { repoId: number; fullName: string; visibility: 'public' | 'private' | 'internal'; defaultBranch: string | null; archived: boolean };
  headSha: string | null;
  facts: Fact[];
  resources: InventoryResource[];
  manifestText: string | null;
  coverage: CoverageRow[];
  unsupportedFormats: string[];
  /** Project items that were read but belong to repositories this workspace has not approved. */
  droppedProjectItems: number;
};

type J = Record<string, unknown>;
const asObj = (v: unknown): J => (typeof v === 'object' && v !== null ? (v as J) : {});
const asArr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const enc = encodeURIComponent;

const KIND_FOR: Record<string, string> = { migration: 'migration', 'api-spec': 'api', docs: 'docs', workflow: 'workflow', test: 'test' };

/**
 * Reads one repository in bounded steps and returns small facts plus a coverage table. A step that
 * the app is not allowed to do degrades to a "permission required" row; a rate limit or an outage
 * aborts the run so the job can be retried later. Nothing is written back to the provider.
 */
export async function readRepository(client: GitHubClient, t: SyncTarget, now: Date, limits: SyncLimits = DEFAULT_LIMITS): Promise<SyncOutput> {
  const at = now.toISOString();
  const base = `/repos/${enc(t.owner)}/${enc(t.repo)}`;
  const ctx = { repository: { id: t.repoId, full_name: `${t.owner}/${t.repo}` }, installation: { id: t.installationId } };
  const coverage: CoverageRow[] = [];
  const facts: Fact[] = [];
  const add = (event: string, payload: J) => {
    const r = normaliseEvent(event, { ...ctx, ...payload }, at);
    if ('facts' in r) facts.push(...r.facts);
  };
  const blocked = new Map<CoverageRow['kind'], { what: string; needs: string }[]>();
  const unsupportedKinds = new Map<CoverageRow['kind'], string>();
  /**
   * Runs one read. A refusal is remembered (and reported once, per source, at the end); a rate limit
   * or an outage is thrown so the whole job can be retried later.
   */
  const attempt = async <T>(kind: CoverageRow['kind'], what: string, needs: string, fn: () => Promise<T>): Promise<T | null> => {
    try {
      return await fn();
    } catch (e) {
      if (e instanceof ProviderError && (e.kind === 'forbidden' || e.kind === 'not-found')) {
        blocked.set(kind, [...(blocked.get(kind) ?? []), { what, needs }]);
        return null;
      }
      if (e instanceof ProviderError && e.kind === 'invalid') {
        unsupportedKinds.set(kind, 'The repository has nothing to read here yet (for example, it is empty).');
        return null;
      }
      throw e;
    }
  };

  // 1. The repository itself. If this fails the whole source is blocked, so it is not wrapped.
  const info = asObj(await client.get(base));
  if (Number(info.id) !== t.repoId) {
    throw new ProviderError('forbidden', 403, 'The repository identity changed. Confirm the connection again.');
  }
  const parsed = parseRepositoryInput(String(info.full_name ?? ''));
  const visibility = info.visibility === 'public' || info.visibility === 'internal' ? info.visibility : info.private === false ? 'public' : 'private';
  const defaultBranch = typeof info.default_branch === 'string' ? info.default_branch : t.defaultBranch;
  const repository = { repoId: Number(info.id ?? t.repoId), fullName: parsed.ok ? parsed.fullName : `${t.owner}/${t.repo}`, visibility: visibility as 'public' | 'private' | 'internal', defaultBranch: defaultBranch ?? null, archived: info.archived === true };

  // 2. Head revision and file tree (paths only).
  let headSha: string | null = null;
  const resources: InventoryResource[] = [];
  let unsupported: string[] = [];
  if (defaultBranch) {
    try {
      const branch = asObj(await client.get(`${base}/branches/${enc(defaultBranch)}`));
      const sha = asObj(branch.commit).sha;
      if (branch.name !== defaultBranch || typeof sha !== 'string' || !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(sha) || /^0+$/.test(sha))
        throw new ProviderError('unexpected', 200, 'The default branch changed or has no valid revision. Retry the sync.');
      headSha = sha;
    } catch (e) {
      // The repository itself was readable a moment ago, so a missing default branch means an empty repository.
      if (!(e instanceof ProviderError && e.kind === 'not-found')) throw e;
    }
  }
  if (headSha && defaultBranch) {
    add('push', { ref: `refs/heads/${defaultBranch}`, before: '0'.repeat(40), after: headSha, created: false, deleted: false, forced: false, commits: [], head_commit: { message: 'Baseline when the repository was read', timestamp: at } });
    const tree = await attempt('docs', 'the file tree', 'Contents: read', async () => asObj(await client.get(`${base}/git/trees/${enc(headSha as string)}`, { recursive: 1 })));
    if (tree) {
      const entries = asArr(tree.tree).map(asObj).filter((e) => e.type === 'blob' && typeof e.path === 'string').map((e) => e.path as string);
      unsupported = unsupportedFormats(entries);
      const seen = new Set<string>();
      for (const path of entries) {
        const k = KIND_FOR[classifyPath(path)];
        if (!k || resources.length >= limits.resources) continue;
        const key = `${k}:${path}`;
        if (!seen.has(key)) { seen.add(key); resources.push({ stableKey: key.slice(0, 200), kind: k, label: path.slice(-120), paths: [path] }); }
      }
      const capped = resources.length >= limits.resources;
      coverage.push({
        kind: 'docs', label: 'Documentation, migrations and API descriptions', status: tree.truncated === true || capped ? 'limited' : 'covered', counted: resources.length,
        detail: `${resources.length} path(s) classified${tree.truncated === true ? '; GitHub truncated the file tree, so some paths are missing' : ''}${capped ? `; capped at ${limits.resources}` : ''}${unsupported.length ? `; ${unsupported.length} schema file(s) in formats Relay cannot read` : ''}`,
      });
    }
    coverage.push({ kind: 'git', label: 'Branches, tags and commits', status: 'limited', counted: 1, detail: `Default branch ${defaultBranch} read at its head. Changed paths require push events from an active webhook.` });
  } else {
    coverage.push({ kind: 'git', label: 'Branches, tags and commits', status: 'unsupported', counted: 0, detail: 'There is no default branch with a commit to read yet.' });
  }

  // 3. Pull requests and the paths of the latest merges.
  // A release can target an unmerged branch. Read its head and CI without
  // advancing the candidate selected by the lead or fetching its contents.
  const releaseShas: string[] = [];
  const branches = [...new Set(t.branches ?? [])].filter(ref => ref !== defaultBranch);
  for (const ref of branches.slice(0, 4)) {
    if (!ref || ref.includes('..') || ref.startsWith('/') || ref.endsWith('/') || ref === '.') continue;
    const branch = await attempt('git', 'a release branch', 'Contents: read', async () =>
      asObj(await client.get(`${base}/branches/${enc(ref)}`)));
    const commit = asObj(branch?.commit);
    const sha = commit.sha;
    if (branch?.name !== ref || typeof sha !== 'string' || !/^[0-9a-f]{40,64}$/.test(sha)) continue;
    releaseShas.push(sha);
    add('push', { ref: `refs/heads/${ref}`, before: '0'.repeat(40), after: sha, created: false, deleted: false,
      forced: false, commits: [], head_commit: { message: 'Release branch head at sync', timestamp: at } });
  }
  const git = coverage.find(c => c.kind === 'git');
  if (git && branches.length) {
    git.detail += ` Read ${releaseShas.length} additional release branch head(s). Up to four are checked per sync.`;
    if (branches.length > 4) git.detail += ' Older release branches were omitted.';
  }
  const mergeShas: string[] = [];
  const prs = await attempt('pull_requests', 'pull requests', 'Pull requests: read', () => client.paginate<J>(`${base}/pulls`, { state: 'all', sort: 'updated', direction: 'desc' }, undefined, limits.pullRequestPages));
  if (prs) {
    let filesRead = 0;
    for (const raw of prs.items) {
      const merged = typeof raw.merged_at === 'string';
      const normal = normaliseEvent('pull_request', { ...ctx, action: 'synced', number: raw.number, pull_request: { ...raw, merged } }, at);
      if (!('facts' in normal)) continue;
      const fact = normal.facts[0];
      if (!fact || fact.type !== 'pull-request') continue;
      if (merged && fact.mergeSha && mergeShas.length < limits.checkRevisions) mergeShas.push(fact.mergeSha);
      if (merged && filesRead < limits.mergedPrFiles) {
        const files = await attempt('pull_requests', 'changed paths of merged pull requests', 'Pull requests: read', () => client.paginate<J>(`${base}/pulls/${enc(String(raw.number))}/files`, {}, undefined, 1));
        if (files) { fact.paths = files.items.map((f) => String(f.filename ?? '')).filter(Boolean).slice(0, 300); fact.pathsTruncated = files.truncated; filesRead += 1; }
      }
      facts.push(fact);
    }
    coverage.push({ kind: 'pull_requests', label: 'Pull requests', status: prs.truncated ? 'limited' : 'covered', counted: prs.items.length, detail: `${prs.items.length} pull request(s) read${prs.truncated ? `; older ones were not read (limit ${limits.pullRequestPages * 100})` : ''}; changed paths for ${filesRead} recent merge(s)` });
  }

  // 4. Issues (pull requests excluded) and milestones.
  const issues = await attempt('issues', 'issues', 'Issues: read', () => client.paginate<J>(`${base}/issues`, { state: 'all', sort: 'updated', direction: 'desc' }, undefined, limits.issuePages));
  if (issues) {
    let counted = 0;
    for (const raw of issues.items) {
      if (raw.pull_request) continue;
      counted += 1;
      add('issues', { action: 'synced', issue: raw });
    }
    const ms = await attempt('issues', 'milestones', 'Issues: read', () => client.paginate<J>(`${base}/milestones`, { state: 'all' }, undefined, 1));
    for (const m of ms?.items ?? []) add('milestone', { action: 'synced', milestone: m });
    coverage.push({ kind: 'issues', label: 'Issues and milestones', status: issues.truncated ? 'limited' : 'covered', counted, detail: `${counted} issue(s) and ${ms?.items.length ?? 0} milestone(s) read; pull requests are counted once, as pull requests${issues.truncated ? `; older issues were not read (limit ${limits.issuePages * 100})` : ''}` });
  }

  // 5. Checks, statuses and workflow runs for the head and the latest merges.
  const revisions = [...new Set([...(headSha ? [headSha] : []), ...releaseShas, ...mergeShas])].slice(0, limits.checkRevisions);
  if (revisions.length) {
    const omitted = new Set<string>();
    const before = facts.length;
    for (const sha of revisions) {
      async function collect(event: 'check_run' | 'status' | 'workflow_run', field: string, path: string,
        query: Record<string, string>, what: string, needs: string, pages: number) {
        let total: number | undefined;
        const result = await attempt('checks', what, needs, () => client.paginate<J>(path, query, body => {
          const envelope = asObj(body);
          const entries = envelope[field];
          if (!Array.isArray(entries) || (event === 'status' && envelope.sha !== undefined && envelope.sha !== sha)) {
            omitted.add(what);
            return [];
          }
          if (typeof envelope.total_count === 'number') total = Math.max(total ?? 0, envelope.total_count);
          return entries.map(asObj);
        }, pages));
        if (!result || result.truncated || (total !== undefined && result.items.length !== total)) omitted.add(what);
        for (const item of result?.items ?? []) {
          const revision = event === 'status' ? (item.sha ?? sha) : item.head_sha;
          if (revision !== sha) { omitted.add(what); continue; }
          const length = facts.length;
          add(event, event === 'status' ? { ...item, sha } : { action: 'synced', [event]: item });
          if (length === facts.length) omitted.add(what);
        }
      }
      const commit = base + '/commits/' + enc(sha);
      await collect('check_run', 'check_runs', commit + '/check-runs', {}, 'check runs', 'Checks: read', 2);
      await collect('status', 'statuses', commit + '/status', {}, 'commit statuses', 'Commit statuses: read', 2);
      await collect('workflow_run', 'workflow_runs', base + '/actions/runs', { head_sha: sha }, 'workflow runs', 'Actions: read', 1);
    }
    const counted = facts.length - before;
    const detail = `${counted} check, status and workflow result(s) for ${revisions.length} revision(s). GitHub logs are not read.`;
    coverage.push({ kind: 'checks', label: 'Checks, statuses and workflow runs', status: omitted.size ? 'limited' : 'covered', counted,
      detail: omitted.size ? detail + ' Some results were omitted or unavailable for ' + [...omitted].join(', ') + '.' : detail });
  }

  // 6. Releases.
  const rel = await attempt('releases', 'releases', 'Contents: read', () => client.paginate<J>(`${base}/releases`, { per_page: Math.min(100, limits.releases) }, undefined, 1));
  if (rel) {
    for (const r of rel.items.slice(0, limits.releases)) add('release', { action: 'synced', release: r });
    coverage.push({ kind: 'releases', label: 'Releases', status: rel.truncated || rel.items.length > limits.releases ? 'limited' : 'covered', counted: Math.min(rel.items.length, limits.releases), detail: `${Math.min(rel.items.length, limits.releases)} release(s) read` });
  }

  // 7. Relay manifest: only when the repository opted in to content inspection.
  let manifestText: string | null = null;
  if (!t.contentInspection) {
    coverage.push({ kind: 'manifest', label: 'Relay manifest', status: 'not-requested', counted: null, detail: 'Content inspection is off for this repository. Import a manifest yourself, or turn it on to read .relay.json.' });
  } else if (headSha) {
    const file = await attempt('manifest', 'the manifest file', 'Contents: read', async () => asObj(await client.get(`${base}/contents/.relay.json`, { ref: headSha as string })));
    if (file && typeof file.content === 'string' && Number(file.size ?? 0) <= 1_000_000) {
      manifestText = Buffer.from(file.content, 'base64').toString('utf8');
      const check = parseManifest(manifestText);
      coverage.push({ kind: 'manifest', label: 'Relay manifest', status: check.ok ? 'covered' : 'limited', counted: check.ok ? check.manifest.resources.length : 0, detail: check.ok ? `${check.manifest.resources.length} resource(s) and ${check.manifest.dependencies.length} dependency(ies) declared` : `.relay.json has ${check.errors.length} problem(s) and was not used` });
      if (!check.ok) manifestText = null;
    } else {
      coverage.push({ kind: 'manifest', label: 'Relay manifest', status: 'limited', counted: 0, detail: 'No .relay.json was found in the default branch.' });
    }
  }

  // 8. Projects (v2): GraphQL, paginated. Items are kept only if their content is in this repository.
  let dropped = 0;
  if (t.projects.length === 0) {
    coverage.push({ kind: 'projects', label: 'GitHub Projects', status: 'not-requested', counted: null, detail: 'No GitHub Project is linked to this workspace.' });
  } else {
    let kept = 0;
    for (const p of t.projects) {
      const got = await attempt('projects', 'project items', 'Organization Projects: read', () => readProject(client, p, t.repoId, limits.projectPages));
      if (!got) continue;
      dropped += got.dropped;
      for (const item of got.items) { add('projects_v2_item', { action: 'synced', organization: { login: p.orgLogin }, projects_v2_item: item.item, changes: item.changes }); kept += 1; }
    }
    if (!blocked.has('projects')) coverage.push({ kind: 'projects', label: 'GitHub Projects', status: 'covered', counted: kept, detail: `${kept} item(s) read; ${dropped} item(s) linked to other repositories or redacted were left out` });
  }

  coverage.push({ kind: 'wiki', label: 'Wiki', status: 'limited', counted: null, detail: 'Updates since connection only. Page edits require an active webhook. Earlier history and deletions are unavailable.' });

  // One row per source: anything refused is folded into that source's row, so each state has one cause.
  const LABEL = new Map(COVERAGE_TABLE.map((r) => [r.kind, r.label]));
  for (const [kind, parts] of blocked) {
    const what = [...new Set(parts.map((p) => p.what))].join(', ');
    const needs = [...new Set(parts.map((p) => p.needs))].join(' and ');
    const i = coverage.findIndex((r) => r.kind === kind);
    const row = coverage[i];
    if (row && (row.status === 'covered' || row.status === 'limited')) {
      coverage[i] = { ...row, status: 'limited', needs, detail: `${row.detail}; not read: ${what} (${needs} is not granted)` };
    } else {
      const next: CoverageRow = { kind, label: LABEL.get(kind) ?? kind, status: 'permission-required', counted: null, needs, detail: `Not read: ${what}. GitHub refused the read, so ${needs} is missing or the repository is not visible to the app.` };
      if (i >= 0) coverage[i] = next; else coverage.push(next);
    }
  }
  for (const [kind, reason] of unsupportedKinds) if (!coverage.some((r) => r.kind === kind)) coverage.push({ kind, label: LABEL.get(kind) ?? kind, status: 'unsupported', counted: 0, detail: reason });

  return { repository, headSha, facts, resources, manifestText, coverage, unsupportedFormats: unsupported, droppedProjectItems: dropped };
}

const PROJECT_QUERY = `query($org:String!,$number:Int!,$after:String){organization(login:$org){projectV2(number:$number){id items(first:50,after:$after){pageInfo{hasNextPage endCursor}nodes{id updatedAt content{__typename ... on Issue{id repository{databaseId}} ... on PullRequest{id repository{databaseId}}} fieldValueByName(name:"Status"){__typename ... on ProjectV2ItemFieldSingleSelectValue{name}}}}}}}`;

async function readProject(client: GitHubClient, p: { orgLogin: string; number: number }, repoId: number, maxPages: number) {
  const items: { item: J; changes: J }[] = [];
  let dropped = 0;
  let after: string | null = null;
  for (let page = 0; page < maxPages; page += 1) {
    const data = asObj(await client.graphql(PROJECT_QUERY, { org: p.orgLogin, number: p.number, after }));
    const proj = asObj(asObj(data.organization).projectV2);
    const list = asObj(proj.items);
    for (const n of asArr(list.nodes).map(asObj)) {
      const content = asObj(n.content);
      const repo = asObj(content.repository);
      if (content.__typename !== 'Issue' && content.__typename !== 'PullRequest') { dropped += 1; continue; }
      if (Number(repo.databaseId) !== repoId) { dropped += 1; continue; }
      const status = asObj(n.fieldValueByName);
      items.push({ item: { node_id: n.id, project_node_id: proj.id, content_type: content.__typename, content_node_id: content.id, updated_at: n.updatedAt }, changes: status.name ? { field_value: { field_name: 'Status', to: { name: status.name } } } : {} });
    }
    const pi = asObj(list.pageInfo);
    if (pi.hasNextPage !== true || typeof pi.endCursor !== 'string') break;
    after = pi.endCursor;
  }
  return { items, dropped };
}
