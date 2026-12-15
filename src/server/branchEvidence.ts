import {
  isBranch,
  validHead,
  type BranchPolicy,
  type Check,
  type Observation,
  type Outcome,
} from '../domain/branch.ts';
import type { Choice, Provider } from '../live/providers.ts';
import { positive, type Read } from './providerRepos.ts';

type Row = Record<string, unknown>;
export function row(x: unknown): Row {
  if (!x || typeof x !== 'object' || Array.isArray(x)) throw new Error('provider-format');
  return x as Row;
}
export function rows(x: unknown): Row[] {
  if (!Array.isArray(x)) throw new Error('provider-format');
  return x.map(row);
}
export function label(x: unknown) {
  if (typeof x !== 'string' || !x.trim()) throw new Error('provider-format');
  return x.slice(0, 250);
}
export const basePath = (provider: Provider, repo: Choice) =>
  provider === 'github' ? '/repos/' + repo.name : '/projects/' + repo.id;
const enc = encodeURIComponent;

export async function readTip(provider: Provider, repo: Choice, branch: string, read: Read) {
  if (!isBranch(branch)) throw new Error('branch');
  const gh = provider === 'github';
  const tip = row(await read(basePath(provider, repo) + (gh ? '/branches/' : '/repository/branches/') + enc(branch)));
  const head = row(tip.commit)[gh ? 'sha' : 'id'];
  if (tip.name !== branch || !validHead(head)) throw new Error('provider-format');
  return { head, protected: typeof tip.protected === 'boolean' ? tip.protected : null, tip };
}

function outcome(status: unknown): Outcome {
  if (status === 'success') return 'pass';
  if (
    [
      'failure',
      'failed',
      'error',
      'cancelled',
      'canceled',
      'timed_out',
      'action_required',
      'startup_failure',
      'stale',
    ].includes(String(status))
  )
    return 'fail';
  if (
    [
      'queued',
      'waiting',
      'pending',
      'running',
      'created',
      'preparing',
      'in_progress',
      'scheduled',
      'requested',
      'waiting_for_resource',
      'manual',
    ].includes(String(status))
  )
    return 'pending';
  return 'unknown';
}
const REVIEW_QUERY =
  'query($owner:String!,$name:String!,$id:Int!){ repository(owner:$owner,name:$name){ databaseId pullRequest(number:$id){ state isDraft headRefOid reviewDecision mergeable mergeStateStatus reviewThreads(first:100){pageInfo{hasNextPage} nodes{isResolved}} } } }';

async function githubReview(
  read: Read,
  repo: Choice,
  id: number,
  head: string,
  requireReview: boolean,
): Promise<Check> {
  const [owner, name] = repo.name.split('/');
  const result = row(await read('/graphql', { query: REVIEW_QUERY, variables: { owner, name, id } }));
  const project = row(row(result.data).repository),
    pr = row(project.pullRequest);
  if (result.errors || project.databaseId !== repo.id || pr.state !== 'OPEN' || pr.headRefOid !== head)
    throw new Error('provider-format');
  const check = (source: string, outcome: Outcome): Check => ({ name: 'PR #' + id, source, outcome });
  if (pr.mergeable === 'CONFLICTING' || pr.mergeStateStatus === 'DIRTY') return check('merge conflict', 'fail');
  if (pr.reviewDecision === 'CHANGES_REQUESTED') return check('changes requested', 'fail');
  const threads = row(pr.reviewThreads),
    nodes = rows(threads.nodes);
  if (nodes.some((n) => n.isResolved === false)) return check('unresolved review discussion', 'fail');
  if (row(threads.pageInfo).hasNextPage !== false || nodes.some((n) => n.isResolved !== true))
    return check('discussion coverage incomplete', 'unknown');
  if (pr.isDraft === true) return check('draft', 'pending');
  if (pr.reviewDecision === 'REVIEW_REQUIRED' || (requireReview && pr.reviewDecision === null))
    return check('approval required', 'pending');
  if (pr.mergeStateStatus === 'BLOCKED' || pr.mergeStateStatus === 'BEHIND')
    return check('merge requirements unsatisfied', 'fail');
  if (
    pr.mergeable !== 'MERGEABLE' ||
    pr.mergeStateStatus !== 'CLEAN' ||
    pr.isDraft !== false ||
    (pr.reviewDecision !== 'APPROVED' && pr.reviewDecision !== null)
  )
    return check('merge or review status unavailable', 'unknown');
  return check(pr.reviewDecision === 'APPROVED' ? 'approved and mergeable' : 'mergeable, no review rule', 'pass');
}

async function gitlabReview(
  read: Read,
  base: string,
  id: number,
  head: string,
  requireReview: boolean,
): Promise<Check> {
  const path = base + '/merge_requests/' + id;
  const mr = row(await read(path));
  if (mr.iid !== id || mr.sha !== head || mr.state !== 'opened') throw new Error('provider-format');
  const check = (source: string, outcome: Outcome): Check => ({ name: 'MR !' + id, source, outcome });
  const status = mr.detailed_merge_status;
  if (mr.has_conflicts === true || status === 'conflict') return check('merge conflict', 'fail');
  if (mr.blocking_discussions_resolved === false || status === 'discussions_not_resolved')
    return check('unresolved discussion', 'fail');
  if (
    mr.draft ||
    ['not_approved', 'ci_still_running', 'checking', 'preparing', 'draft_status'].includes(String(status))
  )
    return check('waiting for review or pipeline', 'pending');
  if (
    ['ci_must_pass', 'need_rebase', 'blocked_status', 'requested_changes', 'security_policy_violations'].includes(
      String(status),
    )
  )
    return check('merge requirements unsatisfied', 'fail');
  if (
    status !== 'mergeable' ||
    mr.has_conflicts !== false ||
    mr.blocking_discussions_resolved !== true ||
    mr.draft !== false
  )
    return check('merge or discussion status unavailable', 'unknown');
  // The summary flag covers blocking discussions. Also inspect individual resolvable notes.
  const discussions = rows(await read(path + '/discussions?per_page=100'));
  if (discussions.length >= 100) return check('discussion coverage incomplete', 'unknown');
  for (const group of discussions) {
    for (const note of rows(group.notes)) {
      if (note.resolvable === true && note.resolved !== true)
        return check('unresolved review discussion', note.resolved === false ? 'fail' : 'unknown');
      if (typeof note.resolvable !== 'boolean') return check('discussion status unavailable', 'unknown');
    }
  }
  if (requireReview) {
    const a = row(await read(path + '/approvals'));
    if (a.approved !== true || !rows(a.approved_by).length) return check('approval required', 'pending');
  }
  return check('mergeable, discussions resolved', 'pass');
}

// Reads are bounded. Any truncated or unavailable gating input prevents a clean report.
export async function observe(
  provider: Provider,
  repo: Choice,
  branch: string,
  policy: BranchPolicy,
  read: Read,
): Promise<Observation> {
  const gh = provider === 'github',
    base = basePath(provider, repo);
  const { head, protected: locked, tip } = await readTip(provider, repo, branch, read);
  const e: Observation = { head, protected: locked, checks: [], reviews: [], required: [], blockers: null, gaps: [] };
  async function collect(description: string, task: () => Promise<void>) {
    try {
      await task();
    } catch (err) {
      if (err instanceof Error && ['authorize', 'rate-limit'].includes(err.message)) throw err;
      e.gaps.push(description + ' unavailable or incomplete.');
    }
  }
  function bounded(data: unknown) {
    const items = rows(data);
    if (items.length >= 100) e.gaps.push('Provider result reached the 100-item safety limit.');
    return items.slice(0, 100);
  }
  const ci = async () => {
    if (!gh) {
      const list = bounded(
        await read(base + '/pipelines?sha=' + head + '&ref=' + enc(branch) + '&order_by=id&sort=desc&per_page=100'),
      );
      const seen = new Set<string>();
      for (const p of list) {
        if (p.sha !== head || p.ref !== branch || !positive(p.id)) throw new Error('provider-format');
        const key = JSON.stringify([label(p.source), p.name]);
        if (seen.has(key)) continue;
        seen.add(key);
        e.checks.push({
          name: p.name ? label(p.name) : label(p.source),
          source: 'Pipeline #' + p.id,
          outcome: outcome(p.status),
        });
      }
      return;
    }
    const path = base + '/commits/' + head;
    const runs = row(await read(path + '/check-runs?filter=latest&per_page=100'));
    const items = bounded(runs.check_runs);
    if (items.length !== runs.total_count) e.gaps.push('Some check runs were omitted.');
    for (const c of items) {
      if (c.head_sha !== head || !positive(c.id)) throw new Error('provider-format');
      const app = row(c.app).id;
      if (!positive(app)) throw new Error('provider-format');
      e.checks.push({
        name: label(c.name),
        app,
        source: 'Check #' + c.id,
        outcome: outcome(c.status === 'completed' ? c.conclusion : c.status === 'success' ? null : c.status),
      });
    }
    const status = row(await read(path + '/status?per_page=100'));
    const contexts = bounded(status.statuses);
    if (status.sha !== head || status.total_count !== contexts.length) throw new Error('provider-format');
    for (const s of contexts)
      e.checks.push({ name: label(s.context), source: 'Commit status', outcome: outcome(s.state) });
  };
  const workflows = async () => {
    if (!gh) return;
    const data = row(await read(base + '/actions/runs?head_sha=' + head + '&branch=' + enc(branch) + '&per_page=100'));
    const runs = bounded(data.workflow_runs);
    if (runs.length !== data.total_count) e.gaps.push('Some workflows were omitted.');
    // A rerun supersedes its earlier attempt. A separate workflow run on this commit is still evidence.
    for (const run of runs) {
      if (run.head_sha !== head || run.head_branch !== branch || !positive(run.id)) throw new Error('provider-format');
      e.checks.push({
        name: label(run.name),
        source: 'Workflow #' + run.id,
        outcome: outcome(run.status === 'completed' ? run.conclusion : run.status === 'success' ? null : run.status),
      });
    }
  };
  const protection = async () => {
    if (!gh || !locked) return;
    function add(x: Row, app: unknown) {
      const name = label(x.context);
      if (name !== x.context || (app != null && app !== -1 && !positive(app))) throw new Error('provider-format');
      e.required.push({ name, ...(positive(app) ? { app } : {}) });
    }
    const classic = row(row(tip.protection).required_status_checks);
    if (Array.isArray(classic.checks)) for (const c of rows(classic.checks)) add(c, c.app_id);
    for (const context of Array.isArray(classic.contexts) ? classic.contexts : []) {
      if (!e.required.some((x) => x.name === context)) add({ context }, null);
    }
    if (!Array.isArray(classic.checks) && !Array.isArray(classic.contexts)) throw new Error('provider-format');
    const rules = bounded(await read(base + '/rules/branches/' + enc(branch) + '?per_page=100'));
    for (const rule of rules) {
      if (rule.type === 'required_status_checks') {
        for (const c of rows(row(rule.parameters).required_status_checks)) add(c, c.integration_id);
      } else if (
        ['workflows', 'required_deployments', 'code_scanning', 'required_code_scanning', 'code_quality'].includes(
          label(rule.type),
        )
      )
        e.gaps.push('Cannot verify branch rule ' + rule.type + '.');
    }
  };
  const issues = async () => {
    const list = bounded(
      await read(
        base +
          '/issues?state=' +
          (gh ? 'open' : 'opened&scope=all') +
          '&labels=' +
          enc(policy.blocker) +
          '&per_page=100',
      ),
    );
    if (list.some((x) => !positive(gh ? x.number : x.iid) || x.state !== (gh ? 'open' : 'opened')))
      throw new Error('provider-format');
    e.blockers = list.filter((x) => !gh || !x.pull_request).length;
  };
  const reviews = async () => {
    const path = gh
      ? '/pulls?state=open&head=' + enc(repo.name.split('/')[0] + ':' + branch)
      : '/merge_requests?state=opened&scope=all&source_branch=' + enc(branch);
    const items = rows(await read(base + path + '&per_page=6'));
    if (items.length > 5) e.gaps.push('More than five open requests for this branch.');
    for (const item of items.slice(0, 5)) {
      const id = gh ? item.number : item.iid;
      const source = gh ? row(item.head) : item;
      if (!positive(id) || source.sha !== head || (gh ? row(source.repo).id : item.source_project_id) !== repo.id)
        throw new Error('provider-format');
      e.reviews.push(
        await (gh
          ? githubReview(read, repo, id, head, policy.requireReview)
          : gitlabReview(read, base, id, head, policy.requireReview)),
      );
    }
  };
  await Promise.all([
    collect('CI', ci),
    collect('Workflows', workflows),
    collect('Protection rules', protection),
    collect('Blocking issues', issues),
    collect('Request reviews', reviews),
  ]);
  const end = await readTip(provider, repo, branch, read);
  if (end.head !== head || end.protected !== locked) throw new Error('moved');
  return e;
}
