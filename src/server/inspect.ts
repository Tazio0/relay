import { result } from '../domain/project.ts';
import { packages, sourceDiagram, folders } from './diagrams.ts';
import { projectTree, pipelineJobs, pushEvents } from './project.ts';
import { isBranch, validHead, validPolicy, type Monitor, type Observation } from '../domain/branch.ts';
import type { Choice, Provider } from '../live/providers.ts';
import { basePath, label, observe, readTip, row, rows } from './branchEvidence.ts';
import { normalizeRepo, positive, type Read } from './providerRepos.ts';
import { call, type ServiceDb } from './serviceDb.ts';
import { UUID } from './http.ts';

export type Context = {
  id: number;
  name: string;
  visibility: string;
  version: number;
  lead: boolean;
  monitor: Monitor | null;
  content_inspection?: boolean;
};
const enc = encodeURIComponent;
const summary = (x: unknown) => (typeof x === 'string' ? x.split('\n')[0]!.slice(0, 240) : '');
const format = () => {
  throw new Error('provider-format');
};

// Paginated detail is returned to this grant holder only. Never persist descriptions, titles or contributor data.
export async function details(
  provider: Provider,
  repo: Choice,
  read: Read,
  section: unknown,
  page: number,
  branch: unknown,
) {
  if (!positive(page) || page > 10000 || !isBranch(branch)) throw new Error('selection');
  const base = basePath(provider, repo);
  if (section === 'pushes') return pushEvents({ provider, repo, read, branch }, page);
  const ref = enc(branch);
  const path = section === 'branches' ? '/branches'
    : section === 'commits' ? '/commits?sha=' + ref
    : section === 'contributors' ? '/contributors'
    : section === 'requests' ? '/pulls?state=open'
    : section === 'issues' ? '/issues?state=open'
    : section === 'pipelines' ? '/actions/runs?branch=' + ref
    : null;
  if (!path) throw new Error('selection');
  const raw = await read(base + path + (path.includes('?') ? '&' : '?') + 'per_page=25&page=' + page);
  const list = rows(section === 'pipelines' ? row(raw).workflow_runs : raw);
  const items = list
    .filter((x) => !(section === 'issues' && x.pull_request))
    .map((x) => {
      if (section === 'branches') {
        if (!isBranch(x.name)) return format();
        return { title: x.name, detail: x.protected === true ? 'protected' : '', path: '' };
      }
      if (section === 'commits') {
        const sha = x.sha;
        if (!validHead(sha)) return format();
        const info = row(x.commit);
        return {
          title: summary(info.message) || sha.slice(0, 12),
          detail:
            sha.slice(0, 12) +
            ' · Authored by ' +
            (summary(row(info.author).name) || 'Unknown') +
            ' · ' +
            summary(row(info.author).date),
          path: 'commit/' + sha,
        };
      }
      if (section === 'contributors')
        return {
          title: label(x.login),
          detail: String(x.contributions) + ' commits',
          path: '',
        };
      if (section === 'pipelines') {
        const head = x.head_sha;
        if (!positive(x.id) || !validHead(head) || x.head_branch !== branch) return format();
        return {
          run: x.id,
          state: result(x.conclusion ?? x.status),
          head,
          time: summary(x.created_at),
          title: summary(x.name) || 'Pipeline #' + x.id,
          detail: label(x.conclusion ?? x.status) + ' · ' + summary(x.head_sha).slice(0, 12),
          path: 'actions/runs/' + x.id,
        };
      }
      const n = x.number;
      if (!positive(n)) return format();
      const issue = section === 'issues';
      return {
        title: '#' + n + ' ' + label(x.title),
        detail: issue
          ? 'Open'
          : summary(row(x.head).ref) +
            ' → ' +
            summary(row(x.base).ref),
        path: (issue ? 'issues/' : 'pull/') + n,
      };
    });
  return { items, more: list.length === 25 };
}

export async function inspect(
  db: ServiceDb,
  user: string,
  provider: Provider,
  read: Read,
  b: Record<string, unknown>,
) {
  if (
    typeof b.workspace !== 'string' ||
    !UUID.test(b.workspace) ||
    typeof b.repository !== 'string' ||
    !UUID.test(b.repository)
  )
    throw new Error('selection');
  const params = { p_workspace: b.workspace, p_repository: b.repository, p_user: user, p_provider: provider };
  const context = () => call<Context | null>(db, 'branch_context', params);
  const ctx = await context();
  const preview = b.action === 'explore';
  if (!ctx || (!preview && !ctx.lead)) throw new Error('role');
  const mode = b.section;
  const needsSource = mode === 'classes' || mode === 'modules' || mode === 'database';
  if (preview && needsSource && !ctx.content_inspection) throw new Error('access');
  const confirm = async () => {
    const after = await context();
    if (!after || (needsSource && !after.content_inspection) || after.id !== ctx.id ||
        after.visibility !== ctx.visibility || after.name !== ctx.name || after.version !== ctx.version)
      throw new Error('role');
  };
  const prior = ctx.monitor;
  const refresh = b.action === 'refresh';
  if (!preview && b.version !== (prior?.version ?? 0)) throw new Error('moved');
  const branch = refresh ? prior?.branch : b.branch;
  const policy = refresh ? prior?.policy : b.policy;
  if (!isBranch(branch) || (!preview && !validPolicy(policy))) throw new Error('selection');
  const save = (data: Observation | null) =>
    call<number>(db, 'save_branch_report', {
      ...params,
      p_repo_version: ctx.version,
      p_version: prior?.version ?? 0,
      p_branch: branch,
      p_policy: policy,
      p_evidence: data,
    });
  async function current(target: Context) {
    const meta = row(await read('/repos/' + target.name));
    const repo = normalizeRepo(meta, provider);
    if (!repo || repo.id !== target.id || repo.name !== target.name || repo.visibility !== target.visibility)
      throw new Error('access');
    return { repo, meta };
  }
  let evidence: Observation;
  try {
    const { repo, meta } = await current(ctx);
    if (preview) {
      const options = { provider, repo, read, branch };
      const drawing = mode === 'packages' || needsSource;
      async function draw() {
        const { head } = await readTip(provider, repo, options.branch, read);
        const scope = typeof b.folder === 'string' ? b.folder : '';
        const tree = await projectTree(options, head, scope);
        const dirs = folders(tree, scope);
        if (scope && !dirs.includes(scope)) throw new Error('selection');
        const diagram = needsSource
          ? await sourceDiagram(tree, scope, provider, repo, read, mode, confirm)
          : packages(tree, scope);
        return { items: [], more: false, diagram, folders: dirs, head };
      }
      const page = drawing
        ? await draw()
        : b.section === 'jobs'
          ? await pipelineJobs(options, b.run, Number(b.page ?? 1))
          : await details(provider, repo, read, b.section, Number(b.page ?? 1), branch);
      await confirm();
      return {
        ...page,
        description: summary(meta.description),
        wiki: meta.has_wiki === true,
        language: summary(meta.language),
      };
    }
    if (!validPolicy(policy)) throw new Error('selection');
    evidence = await observe(provider, repo, branch, policy, read);
    if (meta.has_issues === false)
      evidence.gaps.push('Issue tracking disabled. Blocking issues cannot be verified.');
    await current(ctx);
  } catch (err) {
    // An unsuccessful scheduled observation cannot leave a previous pass in force.
    if (refresh && prior?.evidence) await save(null);
    throw err;
  }
  return { version: await save(evidence) };
}
