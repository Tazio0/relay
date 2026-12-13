import { createAppJwt } from '../integrations/github/appAuth.ts';
import { API_VERSION } from '../integrations/github/constants.ts';
import type { Choice, Listing, Provider } from '../live/providers.ts';
import { githubConfig } from './config.ts';
import { resourcesTouched, type PathedResource } from './mapping.ts';
import { normalizePath } from '../domain/glob.ts';
import { call, type ServiceDb } from './serviceDb.ts';

type Row = Record<string, unknown>;
type Read = (path: string) => Promise<unknown>;
type Target = { workspace: string; user: string; db: ServiceDb; id: number };
const asRow = (x: unknown): Row => x && typeof x === 'object' ? x as Row : {};
const list = (x: unknown): Row[] => {
  if (!Array.isArray(x)) throw new Error('provider-format');
  return x.map(asRow);
};
export const positive = (x: unknown): x is number => typeof x === 'number' && Number.isSafeInteger(x) && x > 0;
export function providerReader(provider: Provider, token: string, transport: typeof fetch = fetch): Read {
  const base = provider === 'github' ? 'https://api.github.com' : 'https://gitlab.com/api/v4';
  return async path => {
    const headers = new Headers({ Accept: 'application/json', Authorization: 'Bearer ' + token });
    if (provider === 'github') headers.set('X-GitHub-Api-Version', API_VERSION);
    const reply = await transport(base + path, { cache: 'no-store', redirect: 'error', headers, signal: AbortSignal.timeout(12000) });
    if (!reply.ok) throw new Error(reply.status === 401 ? 'authorize' : reply.status === 429 ? 'rate-limit' : 'provider-error');
    return await reply.json();
  };
}

export function normalizeRepo(raw: unknown, provider: Provider): Choice | null {
  const r = asRow(raw);
  const name = provider === 'github' ? r.full_name : r.path_with_namespace;
  if (!positive(r.id) || typeof name !== 'string' || name.length > 512 || !/^[a-zA-Z0-9_.-]+(?:\/[a-zA-Z0-9_.-]+)+$/.test(name)
    || name.split('/').some(segment => segment === '.' || segment === '..') || r.archived === true) return null;
  const visibility = r.visibility === 'public' || r.visibility === 'internal' ? r.visibility : 'private';
  return { id: r.id, name, visibility, branch: typeof r.default_branch === 'string' ? r.default_branch : null };
}
export async function browse(provider: Provider, read: Read, page: number, installation: unknown, accountPage: number): Promise<Listing> {
  if (![page,accountPage].every(n => positive(n) && n <= 10000)) throw new Error('page');
  const choices = (rows: Row[]) => rows.map(row => normalizeRepo(row, provider)).filter((r): r is Choice => r !== null);
  if (provider === 'gitlab') {
    const rows = list(await read('/projects?membership=true&archived=false&order_by=last_activity_at&sort=desc&per_page=50&page=' + page));
    return { repos: choices(rows), more: rows.length === 50 };
  }
  const response = asRow(await read('/user/installations?per_page=50&page=' + accountPage));
  const accounts = list(response.installations).flatMap(row => {
    const login = asRow(row.account).login;
    return positive(row.id) && typeof login === 'string' && !row.suspended_at ? [{ id: row.id, login }] : [];
  });
  const id = installation ?? accounts[0]?.id;
  const moreAccounts = Number(response.total_count) > accountPage * 50;
  if (!id) return { accounts, repos: [], more: false, moreAccounts };
  if (!positive(id) || !accounts.some(a => a.id === id)) throw new Error('installation');
  const r = asRow(await read(`/user/installations/${id}/repositories?per_page=50&page=${page}`));
  return { accounts, installation: id, moreAccounts, repos: choices(list(r.repositories)), more: Number(r.total_count) > page * 50 };
}

export async function attachGithub(target: Target, read: Read, page: number, installation: unknown, accountPage: number) {
  const gh = githubConfig();
  if (!gh.configured) throw new Error('configuration');
  const { workspace, user, db, id } = target;
  // Ask both the user's grant and the App. Never trust names, permissions or visibility posted by the browser.
  const current = await browse('github', read, page, installation, accountPage);
  const repo = current.repos.find(r => r.id === id);
  if (!repo || !positive(installation) || current.installation !== installation) throw new Error('selection-changed');
  const jwt = createAppJwt({ appId: gh.appId, privateKeyPem: gh.privateKey, nowSeconds: Math.floor(Date.now() / 1000) });
  const info = asRow(await providerReader('github', jwt)('/app/installations/' + installation));
  const account = asRow(info.account).login;
  if (info.suspended_at || info.id !== installation || typeof account !== 'string') throw new Error('installation');
  const inst = await call<string>(db, 'connect_installation', { p_workspace: workspace, p_user: user, p_external_id: installation,
    p_account: account, p_permissions: asRow(info.permissions) });
  return call<string>(db, 'connect_repository', { p_workspace: workspace, p_user: user, p_installation: inst, p_provider_repo_id: id,
    p_full_name: repo.name, p_visibility: repo.visibility, p_default_branch: repo.branch, p_entitlement_minutes: 60 });
}

async function rows(db: ServiceDb, table: string, columns: string, field: string, id: string) {
  const { data, error } = await db.from(table).select(columns).eq(field, id);
  if (error || !data) throw new Error('database');
  return data;
}
export async function gitlabSnapshot(read: Read, repo: Choice, previous: string | null) {
  const path = '/projects/' + repo.id;
  const timestamp = new Date().toISOString();
  const tip = repo.branch ? asRow(await read(path + '/repository/branches/' + encodeURIComponent(repo.branch))) : {};
  const sha = asRow(tip.commit).id;
  if (repo.branch && (typeof sha !== 'string' || !/^[a-f0-9]{40,64}$/.test(sha))) throw new Error('provider-format');
  const head = typeof sha === 'string' ? sha : null;
  const changed: string[] = [];
  let complete = previous !== null && head !== null;
  const omissions = ['Only the default branch is tracked.'];
  if (previous && head && previous !== head) {
    try {
      const delta = asRow(await read(path + '/repository/compare?straight=true&from=' + previous + '&to=' + head));
      const diff = list(delta.diffs);
      for (const d of diff.slice(0,150)) {
        for (const key of ['old_path','new_path']) if (typeof d[key] === 'string') changed.push(d[key]);
      }
      if (delta.compare_timeout || diff.length > 150 || diff.some(x => x.too_large || x.collapsed || typeof x.old_path !== 'string' || typeof x.new_path !== 'string') || changed.some(p => normalizePath(p) === null) || diff.length === 0) {
        complete = false;
        omissions.push('Some file changes may be missing.');
      }
    } catch { complete = false; omissions.push('Changed paths could not be compared.'); }
  }
  const activity = await Promise.all([['issues','issues','issues'],['pull_requests','merge_requests','merge requests'],['checks','pipelines','pipelines']].map(async ([kind,endpoint,label]) => {
    try {
      const items = list(await read(path + '/' + endpoint + '?per_page=20' + (endpoint === 'pipelines' ? '' : '&state=opened')));
      const scope = endpoint === 'pipelines'
        ? (items.length ? 'Latest pipeline · ' + String(items[0]?.status ?? 'unknown') + ' · ' + String(items[0]?.ref ?? '') : 'No visible pipelines.')
        : `${items.length}${items.length === 20 ? '+' : ''} open ${label}`;
      return { kind, state: 'limited', last_success_at: timestamp, scope_note: scope, omissions: ['Up to 20 results. No release gates are approved by this summary.'], next_action: 'Review on GitLab.' };
    } catch {
      return { kind, state: 'limited', last_success_at: null, scope_note: 'Could not read ' + label, omissions: ['Read failed'], next_action: 'Check GitLab permissions and retry.' };
    }
  }));
  return { head, complete, changed: [...new Set(changed)], sources: [
    { kind: 'git', state: 'limited', last_success_at: timestamp, scope_note: head ? repo.branch + ' · ' + head : 'Empty project', omissions, next_action: 'Use Sync now to check GitLab for new commits.' },
    ...activity,
  ] };
}

// If the provider cannot prove the changed paths, mark every active resource in
// this repository as potentially affected instead of silently keeping checks fresh.
export function gitlabAffectedResources(resources: readonly PathedResource[], snapshot: { complete: boolean; changed: string[] }): string[] {
  const active = resources.filter(r => !r.archivedAt);
  const matched = resourcesTouched(active, snapshot.changed);
  return !snapshot.complete || matched.length === 200
    ? active.map(r => r.id).sort()
    : matched;
}

export async function attachGitlab(target: Target, read: Read, action: 'connect' | 'sync' | 'confirm') {
  const { workspace, user, db, id } = target;
  const repo = normalizeRepo(await read('/projects/' + id), 'gitlab');
  if (!repo || repo.id !== id) throw new Error('selection-changed');
  const stored = (await rows(db, 'repositories', 'id,provider,provider_repo_id,status', 'workspace_id', workspace))
    .find(r => r.provider === 'gitlab' && Number(r.provider_repo_id) === id);
  const repoId = stored ? String(stored.id) : null;
  const previous = repoId && repo.branch ? (await rows(db, 'monitored_refs', 'ref,head_sha', 'repository_id', repoId))
    .find(r => r.ref === repo.branch)?.head_sha : null;
  const prior = typeof previous === 'string' ? previous : null;
  const snapshot = action === 'confirm' ? null : await gitlabSnapshot(read, repo, prior);
  const resources = snapshot?.head && snapshot.head !== prior && repoId
    ? (await rows(db, 'resources', 'id,paths,archived_at', 'repository_id', repoId))
      .filter(r => !r.archived_at).map(r => ({ id: String(r.id), paths: r.paths as string[] })) : [];
  return call<string>(db, 'save_gitlab_project', {
    p_workspace: workspace, p_user: user, p_action: action, p_project: id, p_path: repo.name, p_visibility: repo.visibility,
    p_branch: repo.branch, p_sha: snapshot?.head ?? null, p_previous: prior,
    p_resources: snapshot ? gitlabAffectedResources(resources, snapshot) : [], p_sources: snapshot?.sources ?? [],
  });
}
