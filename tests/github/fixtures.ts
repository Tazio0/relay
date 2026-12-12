import type { FetchLike, ResponseLike } from '../../src/integrations/github/client.ts';

/** 40-hex revision made of one repeated character, so fixtures stay readable. */
export const S = (c: string) => c.repeat(40);
export const AT = '2026-12-12T10:00:00Z';
export const NOW = new Date('2026-12-12T12:00:00Z');

export type Req = { method: string; url: string; path: string; query: URLSearchParams; headers: Record<string, string>; body: string | undefined };
export type Reply = { status?: number; body?: unknown; text?: string; headers?: Record<string, string> };
export type Route = { method?: string; path: RegExp; reply: (m: RegExpExecArray, req: Req) => Reply | Promise<Reply> };

const lower = (h: Record<string, string> | undefined) => Object.fromEntries(Object.entries(h ?? {}).map(([k, v]) => [k.toLowerCase(), v]));

/** A scripted stand-in for api.github.com. Unknown routes answer 404 so a missing fixture is loud. */
export function fakeGitHub(routes: Route[]) {
  const log: Req[] = [];
  const fetch: FetchLike = async (url, init) => {
    const u = new URL(url);
    const req: Req = { method: init?.method ?? 'GET', url, path: u.pathname, query: u.searchParams, headers: lower(init?.headers), body: init?.body };
    log.push(req);
    const route = routes.find((r) => (r.method ?? 'GET') === req.method && r.path.test(`${u.host}${u.pathname}`.replace(/^api\.github\.com/, '')));
    const m = route ? route.path.exec(`${u.host}${u.pathname}`.replace(/^api\.github\.com/, '')) : null;
    const reply: Reply = route && m ? await route.reply(m, req) : { status: 404, body: { message: 'Not Found' } };
    const headers = lower(reply.headers);
    const status = reply.status ?? 200;
    const text = reply.text ?? JSON.stringify(reply.body ?? {});
    const res: ResponseLike = { status, headers: { get: (k) => headers[k.toLowerCase()] ?? null }, json: async () => JSON.parse(text), text: async () => text };
    return res;
  };
  return { fetch, log, calls: (re: RegExp) => log.filter((r) => re.test(r.path)).length };
}

export const ok = (body: unknown, headers?: Record<string, string>): Reply => ({ status: 200, body, ...(headers ? { headers } : {}) });
export const json = (status: number, body: unknown, headers?: Record<string, string>): Reply => ({ status, body, ...(headers ? { headers } : {}) });

// ----------------------------------------------------------------------------------- webhook payloads
export const REPO = { id: 4242, full_name: 'parcelroom/orders-api', private: true, visibility: 'private', default_branch: 'main', archived: false };
export const INSTALL = { id: 9001 };
const ctx = { repository: REPO, installation: INSTALL };

export const pushPayload = (o: { before?: string; after?: string; ref?: string; forced?: boolean; created?: boolean; deleted?: boolean; paths?: string[] } = {}) => ({
  ...ctx, ref: o.ref ?? 'refs/heads/main', before: o.before ?? S('a'), after: o.after ?? S('b'), forced: o.forced ?? false, created: o.created ?? false, deleted: o.deleted ?? false,
  commits: [{ id: S('b'), added: [], modified: o.paths ?? ['db/migrations/002_rename_total.sql', 'src/orders.ts'], removed: [] }],
  head_commit: { message: 'Rename orders.total_cents to amount_cents\n\nlong body that must not be kept', timestamp: '2026-12-12T09:00:00Z' },
});

export const prPayload = (o: { number?: number; state?: 'open' | 'closed'; merged?: boolean; head?: string; merge?: string | null; body?: string; draft?: boolean } = {}) => ({
  ...ctx, action: o.merged ? 'closed' : 'opened', number: o.number ?? 12,
  pull_request: {
    number: o.number ?? 12, state: o.state ?? (o.merged ? 'closed' : 'open'), merged: o.merged ?? false, draft: o.draft ?? false, title: 'Map amount_cents back to totalCents',
    body: o.body ?? 'Fixes #7 and closes #8. Mentions #99 without a closing keyword.', updated_at: '2026-12-12T09:30:00Z',
    head: { ref: 'fix/mapping', sha: o.head ?? S('c') }, base: { ref: 'main', sha: S('b') }, merge_commit_sha: o.merge === undefined ? (o.merged ? S('d') : null) : o.merge,
  },
});

export const issuePayload = (o: { number?: number; state?: 'open' | 'closed'; pr?: boolean; updated?: string } = {}) => ({
  ...ctx, action: 'edited',
  issue: { number: o.number ?? 7, state: o.state ?? 'open', title: 'Orders total wrong after rename', updated_at: o.updated ?? '2026-12-12T08:00:00Z', labels: [{ name: 'bug' }], assignees: [{ login: 'sam' }], milestone: { number: 3 }, ...(o.pr ? { pull_request: { url: 'x' } } : {}) },
});

export const checkRunPayload = (o: { id?: number; status?: string; conclusion?: string | null; sha?: string; name?: string } = {}) => ({
  ...ctx, action: 'completed',
  check_run: { id: o.id ?? 555, name: o.name ?? 'orders-contract', status: o.status ?? 'completed', conclusion: o.conclusion === undefined ? 'success' : o.conclusion, head_sha: o.sha ?? S('c'), started_at: '2026-12-12T09:40:00Z', completed_at: '2026-12-12T09:50:00Z', html_url: 'https://github.com/parcelroom/orders-api/runs/555' },
});

export const workflowRunPayload = (o: { id?: number; attempt?: number; status?: string; conclusion?: string | null; sha?: string } = {}) => ({
  ...ctx, action: 'completed',
  workflow_run: { id: o.id ?? 777, workflow_id: 777, head_branch: 'main', run_started_at: '2026-12-12T09:40:00Z', name: 'CI', run_attempt: o.attempt ?? 1, status: o.status ?? 'completed', conclusion: o.conclusion === undefined ? 'success' : o.conclusion, head_sha: o.sha ?? S('c'), updated_at: '2026-12-12T09:55:00Z', html_url: 'https://github.com/parcelroom/orders-api/actions/runs/777' },
});

export const statusPayload = (o: { id?: number; state?: string; sha?: string } = {}) => ({ ...ctx, id: o.id ?? 31, sha: o.sha ?? S('c'), state: o.state ?? 'success', context: 'ci/legacy', target_url: 'https://ci.example/31', updated_at: '2026-12-12T09:56:00Z' });

export const releasePayload = (o: { tag?: string; draft?: boolean; action?: string } = {}) => ({
  ...ctx, action: o.action ?? 'published', release: { tag_name: o.tag ?? 'v1.0.0', name: 'Parcelroom 1.0', draft: o.draft ?? false, prerelease: false, target_commitish: 'main', published_at: '2026-12-12T11:00:00Z', created_at: '2026-12-12T10:30:00Z' },
});

export const gollumPayload = () => ({
  ...ctx, pages: [{ page_name: 'Orders-API', title: 'Orders API', action: 'edited', html_url: 'https://github.com/parcelroom/orders-api/wiki/Orders-API', sha: S('e') }, { page_name: 'Home', title: 'Home', action: 'created', sha: S('f') }],
});

export const projectItemPayload = () => ({
  action: 'edited', installation: INSTALL, organization: { login: 'parcelroom' },
  projects_v2_item: { node_id: 'PVTI_item1', project_node_id: 'PVT_proj1', content_type: 'Issue', content_node_id: 'I_kw1', updated_at: '2026-12-12T09:00:00Z' },
  changes: { field_value: { field_name: 'Status', from: { name: 'In progress' }, to: { name: 'Done' } } },
});

export const installationPayload = (action = 'deleted') => ({ action, installation: { id: INSTALL.id, account: { login: 'parcelroom' }, updated_at: '2026-12-12T09:00:00Z' }, repositories: [{ id: 4242 }] });
export const installationReposPayload = (action: 'added' | 'removed') => ({
  action, installation: INSTALL, [action === 'added' ? 'repositories_added' : 'repositories_removed']: [{ id: 4242, full_name: 'parcelroom/orders-api' }],
});

// ----------------------------------------------------------------------------------- a whole repository
const B = '/repos/parcelroom/orders-api';
const pull = (n: number, over: Record<string, unknown>) => ({ number: n, state: 'closed', draft: false, title: `PR ${n}`, body: '', updated_at: `2026-12-1${n % 10}T09:00:00Z`, head: { ref: `b${n}`, sha: S(String(n % 10)) }, base: { ref: 'main', sha: S('b') }, merged_at: null, merge_commit_sha: null, ...over });

export type RepoOptions = {
  denyActions?: boolean; denyChecks?: boolean; truncatedTree?: boolean; empty?: boolean; contentInspection?: boolean; manifest?: string | null;
  tree?: string[]; pulls?: unknown[]; rateLimitOn?: RegExp; projects?: unknown;
};

export const MANIFEST = JSON.stringify({ relay: 1, project: 'Orders API', resources: [{ id: 'orders-api', label: 'Orders API', kind: 'api', paths: ['src/orders.ts'] }], dependencies: [] });

export function repoRoutes(o: RepoOptions = {}): Route[] {
  const tree = o.tree ?? ['db/migrations/001_init.sql', 'db/migrations/002_rename_total.sql', 'openapi.yaml', 'README.md', 'docs/orders.md', '.github/workflows/ci.yml', 'tests/orders.contract.test.ts', 'src/orders.ts', 'schema.prisma'];
  const pulls = o.pulls ?? [
    pull(12, { state: 'closed', merged_at: '2026-12-11T10:00:00Z', merge_commit_sha: S('d'), body: 'Fixes #7' }),
    pull(14, { state: 'open', draft: true }),
    pull(9, { state: 'closed' }),
  ];
  const routes: Route[] = [
    { path: new RegExp(`^${B}$`), reply: () => ok(o.empty ? { ...REPO, default_branch: 'main' } : REPO) },
    { path: new RegExp(`^${B}/branches/main$`), reply: () => (o.empty ? json(404, { message: 'Branch not found' }) : ok({ name: 'main', commit: { sha: S('b') } })) },
    { path: new RegExp(`^${B}/git/trees/`), reply: () => ok({ sha: S('t'), truncated: o.truncatedTree ?? false, tree: tree.map((path) => ({ path, type: 'blob', sha: S('9') })).concat([{ path: 'src', type: 'tree' as 'blob', sha: S('8') }]) }) },
    { path: new RegExp(`^${B}/pulls$`), reply: () => ok(pulls) },
    { path: new RegExp(`^${B}/pulls/\\d+/files$`), reply: (m) => ok(m.input.includes('/pulls/12/') ? [{ filename: 'db/migrations/002_rename_total.sql' }, { filename: 'src/orders.ts' }] : []) },
    { path: new RegExp(`^${B}/issues$`), reply: () => ok([
      { number: 7, state: 'open', title: 'Orders total wrong', updated_at: '2026-12-12T08:00:00Z', labels: [{ name: 'bug' }], assignees: [], milestone: { number: 3 } },
      { number: 12, state: 'closed', title: 'PR 12 appears in the issues list', updated_at: '2026-12-11T10:00:00Z', pull_request: { url: 'x' }, labels: [], assignees: [] },
      { number: 8, state: 'closed', title: 'Docs typo', updated_at: '2026-12-10T08:00:00Z', labels: [], assignees: [{ login: 'priya' }] },
    ]) },
    { path: new RegExp(`^${B}/milestones$`), reply: () => ok([{ number: 3, state: 'open', title: 'v1.0', updated_at: '2026-12-01T00:00:00Z' }]) },
    { path: new RegExp(`^${B}/commits/([0-9a-f]{40})/check-runs$`), reply: (m) => (o.denyChecks ? json(403, { message: 'Resource not accessible by integration' }) : ok({ total_count: 1, check_runs: [{ id: 5000 + (m[1] ?? 'a').charCodeAt(0), name: 'orders-contract', status: 'completed', conclusion: 'success', completed_at: '2026-12-12T09:50:00Z', html_url: 'https://github.com/x', head_sha: m[1] }] })) },
    { path: new RegExp(`^${B}/commits/([0-9a-f]{40})/status$`), reply: (m) => ok({ statuses: [{ id: 3000 + (m[1] ?? 'a').charCodeAt(0), state: 'success', context: 'ci/legacy', target_url: 'https://ci.example/31', updated_at: '2026-12-12T09:56:00Z' }] }) },
    { path: new RegExp(`^${B}/actions/runs$`), reply: (_m, req) => (o.denyActions ? json(403, { message: 'Resource not accessible by integration' }) : ok({ workflow_runs: [{ id: 7000 + (req.query.get('head_sha') ?? 'a').charCodeAt(0), name: 'CI', run_attempt: 2, status: 'completed', conclusion: 'failure', head_sha: req.query.get('head_sha'), updated_at: '2026-12-12T09:55:00Z', html_url: 'https://github.com/x/actions/runs/777' }] })) },
    { path: new RegExp(`^${B}/releases$`), reply: () => ok([{ tag_name: 'v0.9.0', name: 'Beta', draft: false, prerelease: true, target_commitish: 'main', published_at: '2026-11-01T00:00:00Z' }]) },
    { path: new RegExp(`^${B}/contents/\\.relay\\.json$`), reply: () => (o.manifest === null ? json(404, { message: 'Not Found' }) : ok({ size: (o.manifest ?? MANIFEST).length, content: Buffer.from(o.manifest ?? MANIFEST).toString('base64') })) },
    { method: 'POST', path: /^\/graphql$/, reply: () => ok({ data: o.projects ?? { organization: { projectV2: { id: 'PVT_proj1', items: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [] } } } } }) },
  ];
  if (o.rateLimitOn) routes.unshift({ path: o.rateLimitOn, reply: () => json(403, { message: 'API rate limit exceeded' }, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(Math.floor(NOW.getTime() / 1000) + 3600) }) });
  return routes;
}
