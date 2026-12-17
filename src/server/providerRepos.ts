import { createHash } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { readLimited } from './http.ts';
import { createAppJwt } from '../integrations/github/appAuth.ts';
import { API_VERSION } from '../integrations/github/constants.ts';
import type { Choice, Listing, Provider } from '../live/providers.ts';
import { githubConfig } from './config.ts';
import { resourcesTouched, type PathedResource } from './mapping.ts';
import { normalizePath } from '../domain/glob.ts';
import { call, type ServiceDb } from './serviceDb.ts';

type Row = Record<string, unknown>;
type Target = { workspace: string; user: string; db: ServiceDb; id: number };
const asRow = (x: unknown): Row => x && typeof x === 'object' ? x as Row : {};
const list = (x: unknown): Row[] => {
  if (!Array.isArray(x)) throw new Error('provider-format');
  return x.map(asRow);
};
export const positive = (x: unknown): x is number => typeof x === 'number' && Number.isSafeInteger(x) && x > 0;
export type Read = (path: string, graph?: {query:string; variables:Record<string,unknown>}) => Promise<unknown>;
type Entry = { etag:string; text:string; until:number };
const cache = new Map<string,Entry>();
const cooling = new Map<string,number>();
export class RateLimit extends Error {
  seconds: number;
  constructor(seconds: number) { super('rate-limit'); this.seconds = seconds; }
}
export function providerReader(provider: Provider, token: string, transport: typeof fetch = fetch, scope = ''): Read {
  if (!token.trim()) throw new Error('authorize');
  return reader(provider, token, transport, scope);
}

// Command-line public checks must never inherit a user's repository grant or cookies.
export function publicProviderReader(provider: Provider, transport: typeof fetch = fetch): Read {
  return reader(provider, null, transport, 'public');
}

function reader(provider: Provider, token: string | null, transport: typeof fetch, scope: string): Read {
  const base = provider === 'github' ? 'https://api.github.com' : 'https://gitlab.com/api/v4';
  const grant = token === null ? 'anonymous-' + provider : createHash('sha256').update(provider + ':' + token).digest('hex');
  return async (path, graph) => {
    if (!path.startsWith('/') || /[\\#\r\n]/.test(path) || path.startsWith('//') ||
        !new URL(base + path).href.startsWith(base + '/') || (graph && (provider !== 'github' || path !== '/graphql')))
      throw new Error('provider-path');
    if (graph && token === null) throw new Error('forbidden');
    const headers = new Headers({ Accept: 'application/json' });
    if (token !== null) headers.set('Authorization', 'Bearer ' + token);
    if (provider === 'github') headers.set('X-GitHub-Api-Version', API_VERSION);
    if (graph) headers.set('Content-Type','application/json');
    // Never serve a cached body without the provider revalidating this exact grant and request.
    const key = JSON.stringify([grant,scope,path]);
    const entry = graph ? undefined : cache.get(key);
    if (entry && entry.until > Date.now()) headers.set('If-None-Match',entry.etag);
    for (let attempt=0; attempt<3; attempt++) {
      const wait = (cooling.get(grant) ?? 0) - Date.now();
      if (wait > 0) throw new RateLimit(Math.ceil(wait/1000));
      if (attempt) await delay(200 * 2 ** (attempt-1) + Math.random()*100);
      let reply: Response;
      try {
        reply = await transport(base + path, {cache:'no-store', redirect:'error', credentials:'omit', headers,
          ...(graph ? {method:'POST',body:JSON.stringify(graph)} : {}), signal:AbortSignal.timeout(8000)});
      } catch { if (attempt < 2) continue; throw new Error('network'); }
      if (reply.status === 304 && entry && headers.has('If-None-Match')) return JSON.parse(entry.text);
      if (!reply.ok) {
        await reply.body?.cancel();
        const after = reply.headers.get('retry-after');
        if (reply.status === 429 || (reply.status === 403 && (after || reply.headers.get('x-ratelimit-remaining') === '0'))) {
          const reset = Number(reply.headers.get('x-ratelimit-reset')) - Date.now()/1000;
          const seconds = Math.ceil(Math.min(86400,Math.max(1,Number(after) || (after ? (Date.parse(after)-Date.now())/1000 : 0) || (reset > 0 ? reset : 60))));
          if (cooling.size >= 512) cooling.delete(cooling.keys().next().value!);
          cooling.set(grant,Date.now()+seconds*1000);
          throw new RateLimit(seconds);
        }
        if ([502,503,504,500].includes(reply.status) && !after && attempt < 2) continue;
        throw new Error(reply.status === 401 ? 'authorize' : reply.status === 403 ? 'forbidden' : reply.status === 404 ? 'missing' : 'provider-error');
      }
      const bytes = await readLimited(reply, 4*1024*1024);
      if (!bytes) throw new Error('provider-format');
      const text = new TextDecoder().decode(bytes);
      const result: unknown = JSON.parse(text);
      const etag = reply.headers.get('etag');
      if (!graph && !path.includes('/blobs/') && etag && bytes.length < 256*1024 && !reply.headers.get('cache-control')?.includes('no-store')) {
        for (const [id,old] of cache) if (old.until <= Date.now()) cache.delete(id);
        if (cache.size >= 64) cache.delete(cache.keys().next().value!);
        cache.set(key,{etag,text,until:Date.now()+90_000});
      }
      return result;
    }
    throw new Error('network');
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
      // A project-wide latest pipeline can be a merge request for a different revision.
      const pipelines = endpoint === 'pipelines';
      const suffix = pipelines
        ? '?per_page=1&order_by=id&sort=desc&sha=' + head + '&ref=' + encodeURIComponent(repo.branch ?? '')
        : '?per_page=20&state=opened';
      const items = pipelines && !head ? [] : list(await read(path + '/' + endpoint + suffix));
      if (pipelines && items.some(item => item.sha !== head || item.ref !== repo.branch)) throw new Error('provider-format');
      const scope = pipelines
        ? (items.length ? 'Latest pipeline · ' + String(items[0]?.status ?? 'unknown') + ' · ' + repo.branch + ' · ' + head?.slice(0,12) : 'No visible pipeline on the default branch revision.')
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
