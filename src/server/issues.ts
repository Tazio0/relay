import { API_BASE } from '../integrations/github/constants.ts';
import { readLimited, UUID } from './http.ts';
import { call, type ServiceDb } from './serviceDb.ts';
import { normalizeRepo, positive } from './providerRepos.ts';
import type { Context } from './inspect.ts';
import { row, rows } from './branchEvidence.ts';

const lanes = ['todo', 'doing', 'review', 'done'];
const stages = ['relay:doing', 'relay:review'];
function names(value: unknown) {
  return rows(value).map((item) => String(item.name));
}
export function card(raw: unknown) {
  const issue = row(raw);
  if (
    !positive(issue.number) ||
    issue.pull_request ||
    typeof issue.title !== 'string' ||
    typeof issue.updated_at !== 'string' ||
    !['open', 'closed'].includes(String(issue.state))
  )
    throw new Error('selection');
  const labels = names(issue.labels);
  const normalized = labels.map(label => label.toLowerCase());
  const lane =
    issue.state === 'closed'
      ? 'done'
      : normalized.includes(stages[1]!)
        ? 'review'
        : normalized.includes(stages[0]!)
          ? 'doing'
          : 'todo';
  return {
    number: issue.number,
    title: issue.title,
    lane,
    updated: issue.updated_at,
    assignees: rows(issue.assignees).map((a) => String(a.login)),
    labels,
  };
}

export async function issueBoard(
  db: ServiceDb,
  user: string,
  token: string,
  b: Record<string, unknown>,
  transport: typeof fetch = fetch,
) {
  if (
    typeof b.workspace !== 'string' ||
    !UUID.test(b.workspace) ||
    typeof b.repository !== 'string' ||
    !UUID.test(b.repository)
  )
    throw new Error('selection');
  const context = () =>
    call<Context | null>(db, 'branch_context', {
      p_workspace: b.workspace,
      p_repository: b.repository,
      p_user: user,
      p_provider: 'github',
    });
  const ctx = await context();
  const write = b.action !== 'issueList';
  if (!ctx || (write && !ctx.lead) || !positive(ctx.id)) throw new Error('role');
  if (!token && (write || ctx.visibility !== 'public')) throw new Error('authorize');
  async function api(path: string, method = 'GET', body?: object) {
    const result = await transport(API_BASE + '/repositories/' + ctx!.id + path, {
      method,
      body: body ? JSON.stringify(body) : undefined,
      credentials: 'omit',
      redirect: 'error',
      cache: 'no-store',
      signal: AbortSignal.timeout(12000),
      headers: {
        ...(token ? { Authorization: 'Bearer ' + token } : {}),
        Accept: 'application/vnd.github+json',
        'Content-Type': 'application/json',
      },
    });
    if (!result.ok)
      throw new Error(result.status === 401 ? 'authorize' : result.status === 422 ? 'selection' : 'access');
    const bytes = await readLimited(result, 6_000_000);
    if (!bytes) throw new Error('provider-format');
    return JSON.parse(new TextDecoder().decode(bytes)) as unknown;
  }
  const meta = row(await api(''));
  const repo = normalizeRepo(meta, 'github');
  if (
    !repo ||
    repo.id !== ctx.id ||
    repo.name !== ctx.name ||
    repo.visibility !== ctx.visibility ||
    meta.has_issues === false
  )
    throw new Error('access');
  if (!write) {
    const page = b.page ?? 1;
    if (!positive(page) || page > 10000) throw new Error('selection');
    const raw = rows(await api('/issues?state=all&sort=updated&direction=desc&per_page=50&page=' + page));
    return {
      items: raw.filter((i) => !i.pull_request).map(card),
      more: raw.length === 50,
      lead: ctx.lead,
      needsGrant: !token,
    };
  }
  async function guard() {
    const now = await context();
    if (!now?.lead || now.id !== ctx!.id || now.version !== ctx!.version || now.name !== ctx!.name)
      throw new Error('moved');
  }
  if (b.action === 'issueCreate') {
    const title = typeof b.title === 'string' ? b.title.trim() : '';
    if (!title || title.length > 200 || /[\r\n]/.test(title)) throw new Error('selection');
    await guard();
    const body = typeof b.body === 'string' ? b.body.trim() : '';
    if (body.length > 2000) throw new Error('selection');
    return card(await api('/issues', 'POST', { title, ...(body ? { body } : {}) }));
  }
  if (b.action !== 'issueMove' || !positive(b.number) || typeof b.lane !== 'string' || !lanes.includes(b.lane))
    throw new Error('selection');
  const path = '/issues/' + b.number;
  const current = card(await api(path));
  if (current.number !== b.number || current.updated !== b.updated || current.lane !== b.from)
    throw new Error('moved');
  if (current.lane === b.lane) return current;
  const labels = current.labels.filter((label) => !stages.includes(label.toLowerCase()));
  if (b.lane === 'doing' || b.lane === 'review') labels.push('relay:' + b.lane);
  await guard();
  const updated = card(await api(path, 'PATCH', { state: b.lane === 'done' ? 'closed' : 'open', labels }));
  if (updated.lane !== b.lane) throw new Error('access');
  return updated;
}
