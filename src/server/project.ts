import { isBranch, validHead } from '../domain/branch.ts';
import { projectChecks, result, type Diagnosis, type Indicator, type Job, type Tree } from '../domain/project.ts';
import type { Choice, Provider } from '../live/providers.ts';
import { basePath, readTip, row, rows, label } from './branchEvidence.ts';
import { normalizeRepo, positive, type Read } from './providerRepos.ts';
import { call, type ServiceDb } from './serviceDb.ts';
import { normalizePath } from '../domain/glob.ts';
import { UUID } from './http.ts';

const enc = encodeURIComponent;
const summary = (v: unknown) => (typeof v === 'string' ? v.split('\n')[0]!.slice(0, 180) : '');
type Options = { provider: Provider; repo: Choice; branch: string; read: Read };
export async function projectTree(
  { provider, repo, branch, read }: Options,
  head: string,
  scope = '',
): Promise<Tree> {
  if (!validHead(head) || !isBranch(branch) || (scope && (scope.length > 450 || normalizePath(scope) !== scope)))
    throw new Error('selection');
  const base = basePath(provider, repo);
  const gh = provider === 'github';
  const files = new Map<string, Tree['files'][number]>();
  const directories = new Set<string>();
  let limited = false;
  const path = scope ? '&path=' + enc(scope) : '';
  const root = base + '/repository/tree?ref=' + head + path + '&per_page=100';
  for (let page = 1; page <= 5; page++) {
    // GitLab orders directories before files. Reserve the last request for direct
    // children so even a tree with thousands of directories exposes the README and CI.
    const shallow = !gh && page === 5;
    const raw = await read(
      gh ? base + '/git/trees/' + head + '?recursive=1' : root + (shallow ? '' : '&recursive=true&page=' + page),
    );
    const entries = rows(gh ? row(raw).tree : raw);
    for (const f of entries) {
      if (f.mode === '120000' || (f.type !== 'blob' && f.type !== 'tree')) continue;
      if (typeof f.path !== 'string' || f.path.length > 450 || (!gh && scope && !f.path.startsWith(scope + '/'))) {
        limited = true;
        continue;
      }
      if (f.type === 'tree') {
        if (!gh && normalizePath(f.path) === f.path) directories.add(f.path);
        continue;
      }
      const sha = gh ? f.sha : f.id;
      if (!validHead(sha)) {
        limited = true;
        continue;
      }
      files.set(f.path, { path: f.path, sha, size: typeof f.size === 'number' ? f.size : null });
      if (files.size >= 3500) {
        limited = true;
        break;
      }
    }
    if (gh) {
      limited = limited || row(raw).truncated === true;
      break;
    }
    if (shallow) limited = true;
    if (entries.length < 100) break;
  }
  return { head, files: [...files.values()], directories: [...directories], limited };
}

export async function diagnose(o: Options): Promise<Diagnosis> {
  const { provider, repo, read, branch } = o;
  const gh = provider === 'github';
  const { head, protected: locked } = await readTip(provider, repo, branch, read);
  const checks: Indicator[] = [
    { name: 'Default branch', state: 'pass', detail: branch + ' · ' + head.slice(0, 10) },
    {
      name: 'Branch protection',
      state: locked ? 'pass' : locked === null ? 'unknown' : 'fail',
      detail: locked
        ? 'Protection enabled'
        : locked === null
          ? 'Protection status unavailable'
          : 'Review branch protection before release.',
    },
  ];
  const [tree, runs] = await Promise.allSettled([
    projectTree(o, head),
    read(
      basePath(provider, repo) +
        (gh ? '/actions/runs?head_sha=' : '/pipelines?sha=') +
        head +
        (gh ? '&branch=' : '&ref=') +
        enc(branch) +
        '&per_page=50',
    ),
  ]);
  if (tree.status === 'fulfilled') checks.push(...projectChecks(tree.value));
  else
    checks.push({
      name: 'Project files',
      state: 'unknown',
      detail: 'File tree unavailable. Check read permissions and retry.',
    });
  if (runs.status === 'fulfilled') {
    const list = rows(gh ? row(runs.value).workflow_runs : runs.value);
    const seen = new Set<string>();
    const observed: Indicator[] = [];
    for (const run of list) {
      if ((gh ? run.head_sha : run.sha) !== head || (gh ? run.head_branch : run.ref) !== branch) continue;
      const key = gh ? String(run.workflow_id ?? run.id) : 'pipeline';
      if (seen.has(key)) continue;
      seen.add(key);
      const status = run.conclusion ?? run.status;
      observed.push({
        name: summary(run.name) || 'Pipeline',
        state: result(status),
        detail: '#' + run.id + ' · ' + summary(status),
      });
      if (observed.length >= 12) break;
    }
    checks.push(...observed);
    if (list.length >= 50 || observed.length === 12)
      checks.push({ name: 'Coverage', state: 'unknown', detail: 'Limited to 50 recent runs and 12 workflows.' });
    if (!observed.length)
      checks.push({ name: 'Pipeline', state: 'unknown', detail: 'No runs found on this exact revision.' });
  } else checks.push({ name: 'Pipeline', state: 'unknown', detail: 'Pipeline history unavailable.' });
  return { head, branch, checks };
}

// The connection is still usable when a provider times out or the repo is empty.
export async function scanImport(
  db: ServiceDb,
  user: string,
  workspace: string,
  repository: string,
  provider: Provider,
  read: Read,
) {
  if (!UUID.test(repository) || !UUID.test(workspace)) throw new Error('selection');
  const params = { p_workspace: workspace, p_repository: repository, p_user: user, p_provider: provider };
  const ctx = await call<{ lead: boolean; name: string; id: number; visibility: string } | null>(
    db,
    'branch_context',
    params,
  );
  if (!ctx?.lead) throw new Error('role');
  const repo = normalizeRepo(
    await read(provider === 'github' ? '/repos/' + ctx.name : '/projects/' + ctx.id),
    provider,
  );
  if (!repo || repo.id !== ctx.id || repo.name !== ctx.name || repo.visibility !== ctx.visibility)
    throw new Error('access');
  const branch = repo.branch;
  let report: Diagnosis;
  if (!isBranch(branch))
    report = {
      branch: '',
      head: '',
      checks: [
        {
          name: 'Default branch',
          state: 'unknown',
          detail: 'No default branch. Push the first commit and run diagnostics again.',
        },
      ],
    };
  else report = await diagnose({ provider, repo, branch, read });
  await call(db, 'save_import_diagnostics', { ...params, p_report: report });
  return report;
}

export async function pipelineJobs({ repo, provider, read, branch }: Options, id: unknown, page: number) {
  if (!positive(id) || !positive(page) || page > 1000 || !isBranch(branch)) throw new Error('selection');
  const gh = provider === 'github';
  const path = basePath(provider, repo) + (gh ? '/actions/runs/' : '/pipelines/') + id;
  const run = row(await read(path));
  const head = gh ? run.head_sha : run.sha;
  if (run.id !== id || !validHead(head) || (gh ? run.head_branch : run.ref) !== branch)
    throw new Error('selection');
  const attempt = gh && positive(run.run_attempt) ? '/attempts/' + run.run_attempt : '';
  const data = await read(path + attempt + '/jobs?per_page=50&page=' + page);
  const jobs: Job[] = rows(gh ? row(data).jobs : data).map((j) => {
    if (
      !positive(j.id) ||
      (gh ? j.run_id : row(j.pipeline).id) !== id ||
      (gh ? j.head_sha : row(j.commit).id) !== head
    )
      throw new Error('provider-format');
    return {
      name: label(j.name),
      stage: gh ? '' : summary(j.stage),
      state: result(j.conclusion ?? j.status),
      steps:
        gh && Array.isArray(j.steps)
          ? rows(j.steps)
              .slice(0, 100)
              .map((s) => ({ name: label(s.name), state: result(s.conclusion ?? s.status) }))
          : [],
      path: gh ? 'actions/runs/' + id + '/job/' + j.id : '-/jobs/' + j.id,
    };
  });
  return { jobs, head, more: jobs.length === 50, items: [] };
}

export async function pushEvents({ repo, provider, read, branch }: Options, page: number) {
  if (!positive(page) || page > 10 || !isBranch(branch)) throw new Error('selection');
  const gh = provider === 'github',
    base = basePath(provider, repo);
  const list = rows(await read(base + (gh ? '/events?' : '/events?action=pushed&') + 'per_page=30&page=' + page));
  // New GitHub event payloads can contain only the two revision IDs.
  // Join against a bounded branch log. Never substitute the commit author for the pusher.
  const titles = new Map<string, string>();
  if (gh && list.some((e) => e.type === 'PushEvent' && row(e.payload).ref === 'refs/heads/' + branch)) {
    try {
      const commits = rows(await read(base + '/commits?sha=' + enc(branch) + '&per_page=50'));
      for (const c of commits) if (validHead(c.sha)) titles.set(c.sha, summary(row(c.commit).message));
    } catch (e) {
      if (e instanceof Error && ['authorize', 'rate-limit', 'forbidden'].includes(e.message)) throw e;
      // A missing branch log still permits an exact comparison link.
    }
  }
  const items = list.flatMap((event) => {
    if (gh ? event.type !== 'PushEvent' : !event.push_data) return [];
    const p = row(gh ? event.payload : event.push_data);
    if (gh ? p.ref !== 'refs/heads/' + branch : p.ref_type !== 'branch' || p.ref !== branch) return [];
    const actor = summary(gh ? row(event.actor).login : event.author_username) || 'Unknown account';
    const head = gh ? p.head : p.commit_to;
    const before = gh ? p.before : p.commit_from;
    const valid = validHead(head) && !/^0+$/.test(head);
    const previous = validHead(before) && !/^0+$/.test(before);
    const commits = Array.isArray(p.commits) ? rows(p.commits) : [];
    const name = summary(p.commit_title ?? commits.at(-1)?.message) || (valid ? titles.get(head) : '');
    const path = valid
      ? previous
        ? (gh ? 'compare/' : '-/compare/') + before + '...' + head
        : (gh ? 'commit/' : '-/commit/') + head
      : '';
    return [
      {
        title: actor + ' · ' + (valid ? (previous ? 'pushed' : 'created') : 'removed') + ' ' + branch,
        detail: [
          summary(event.created_at),
          previous ? before.slice(0, 9) : '',
          valid ? '→ ' + head.slice(0, 9) : '',
          name,
        ]
          .filter(Boolean)
          .join(' '),
        path,
      },
    ];
  });
  return { items, more: list.length === 30 && page < 10 };
}
