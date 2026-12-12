import type { Fact, Normalised, Outcome } from './facts.ts';

type J = Record<string, unknown>;
const obj = (v: unknown): J | undefined => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as J) : undefined);
const str = (v: unknown, max = 300): string | undefined => (typeof v === 'string' ? v.slice(0, max) : undefined);
const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isInteger(v) ? v : undefined);
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const SHA = /^[0-9a-f]{40,64}$/;
const ZERO = /^0+$/;
const sha = (v: unknown): string | null => (typeof v === 'string' && SHA.test(v) && !ZERO.test(v) ? v : null);
const MAX_PATHS = 300;

export function outcomeOf(status: unknown, conclusion: unknown): Outcome {
  if (typeof status === 'string' && status !== 'completed') return 'pending';
  switch (conclusion) {
    case 'success': return 'success';
    case 'neutral': return 'neutral';
    case 'skipped': return 'skipped';
    case 'cancelled': case 'stale': return 'cancelled';
    case 'action_required': return 'pending';
    default: return 'failure'; // failure, timed_out, startup_failure and anything unknown are not a pass
  }
}

/** Closing keywords in a pull request body: explicit evidence that this change resolves an issue in the same repository. */
export function linkedIssues(body: unknown): number[] {
  if (typeof body !== 'string') return [];
  const out = new Set<number>();
  for (const m of body.slice(0, 20_000).matchAll(/\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\s+#(\d{1,9})\b/gi)) {
    out.add(Number(m[1]));
    if (out.size >= 20) break;
  }
  return [...out].sort((a, b) => a - b);
}

const firstLine = (s: unknown, max = 120) => (typeof s === 'string' ? (s.split('\n', 1)[0] ?? '').slice(0, max) : '');

function context(p: J, receivedAt: string) {
  const repo = obj(p.repository);
  return {
    installationId: num(obj(p.installation)?.id) ?? null,
    repoId: num(repo?.id) ?? null,
    repoFullName: str(repo?.full_name, 200) ?? null,
    receivedAt,
  };
}

/** Turns one delivery into small facts, or says why it was ignored or malformed. Never throws. */
export function normaliseEvent(event: string, payload: unknown, receivedAt: string): Normalised {
  const p = obj(payload);
  if (!p) return { invalid: 'The payload is not a JSON object.' };
  const c = context(p, receivedAt);
  const base = (factKey: string, occurredAt?: string) => ({ factKey, occurredAt: occurredAt && !Number.isNaN(Date.parse(occurredAt)) ? occurredAt : receivedAt, installationId: c.installationId, repoId: c.repoId, repoFullName: c.repoFullName });
  const need = (cond: boolean, what: string): Normalised | null => (cond ? null : { invalid: `The ${event} payload is missing ${what}.` });
  const action = str(p.action, 60) ?? '';

  switch (event) {
    case 'ping':
      return { ignored: 'ping' };

    case 'push': {
      const ref = str(p.ref, 250) ?? '';
      const bad = need(c.repoId !== null && /^refs\/(heads|tags)\/.+/.test(ref), 'a repository or ref');
      if (bad) return bad;
      const after = sha(p.after), before = sha(p.before);
      const paths: string[] = [];
      for (const cm of arr(p.commits)) {
        const o = obj(cm);
        if (!o) continue;
        for (const k of ['added', 'modified', 'removed'] as const) for (const x of arr(o[k])) if (typeof x === 'string' && paths.length <= MAX_PATHS) paths.push(x.slice(0, 300));
      }
      const unique = [...new Set(paths)].sort();
      const head = obj(p.head_commit);
      return { facts: [{
        ...base(`push:${c.repoId}:${ref}:${after ?? 'deleted'}`, str(head?.timestamp)),
        type: 'ref-update', ref: ref.replace(/^refs\/(heads|tags)\//, ''), refKind: ref.startsWith('refs/tags/') ? 'tag' : 'branch',
        before, after, created: p.created === true, deleted: p.deleted === true, forced: p.forced === true,
        paths: unique.slice(0, MAX_PATHS), pathsTruncated: unique.length > MAX_PATHS || arr(p.commits).length >= 20,
        summary: firstLine(head?.message) || `${arr(p.commits).length} commit(s)`,
      }] };
    }

    case 'create': case 'delete': {
      const refType = str(p.ref_type), ref = str(p.ref, 250);
      const bad = need(c.repoId !== null && (refType === 'branch' || refType === 'tag') && !!ref, 'a repository or ref');
      if (bad) return bad;
      return { facts: [{
        ...base(`${event}:${c.repoId}:${refType}:${ref}:${str(p.pusher_type) ?? ''}:${receivedAt}`),
        type: 'ref-update', ref: ref as string, refKind: refType as 'branch' | 'tag', before: null, after: null,
        created: event === 'create', deleted: event === 'delete', forced: false, paths: [], pathsTruncated: false, summary: `${refType} ${event}d`,
      }] };
    }

    case 'pull_request': {
      const pr = obj(p.pull_request), head = obj(pr?.head), baseO = obj(pr?.base);
      const number = num(p.number) ?? num(pr?.number);
      const bad = need(c.repoId !== null && !!pr && number !== undefined && !!head && !!baseO, 'the pull request');
      if (bad) return bad;
      const merged = pr?.merged === true;
      const state = merged ? 'merged' : pr?.state === 'closed' ? 'closed' : 'open';
      const mergeSha = merged ? sha(pr?.merge_commit_sha) : null;
      const headSha = sha(head?.sha);
      return { facts: [{
        ...base(`pr:${c.repoId}:${number}:${state}:${headSha ?? ''}:${mergeSha ?? ''}`, str(pr?.updated_at)),
        type: 'pull-request', number: number as number, state, draft: pr?.draft === true, title: str(pr?.title, 200) ?? '',
        baseRef: str(baseO?.ref, 250) ?? '', baseSha: sha(baseO?.sha), headRef: str(head?.ref, 250) ?? '', headSha, mergeSha, linkedIssues: linkedIssues(pr?.body), paths: [], pathsTruncated: false,
      }] };
    }

    case 'issues': {
      const issue = obj(p.issue);
      const number = num(issue?.number);
      const bad = need(c.repoId !== null && number !== undefined, 'the issue');
      if (bad) return bad;
      if (issue?.pull_request) return { ignored: 'issue payload describes a pull request (already counted as one)' };
      const labels = arr(issue?.labels).map((l) => str(obj(l)?.name, 60)).filter((x): x is string => !!x).slice(0, 20);
      const assignees = arr(issue?.assignees).map((a) => str(obj(a)?.login, 40)).filter((x): x is string => !!x).slice(0, 10);
      return { facts: [{
        ...base(`issue:${c.repoId}:${number}:${issue?.state}:${str(issue?.updated_at) ?? ''}`, str(issue?.updated_at)),
        type: 'issue', number: number as number, state: issue?.state === 'closed' ? 'closed' : 'open', title: str(issue?.title, 200) ?? '', labels, assignees,
        milestone: num(obj(issue?.milestone)?.number) ?? null, action,
      }] };
    }

    case 'milestone': {
      const m = obj(p.milestone);
      const number = num(m?.number);
      const bad = need(c.repoId !== null && number !== undefined, 'the milestone');
      if (bad) return bad;
      return { facts: [{ ...base(`milestone:${c.repoId}:${number}:${m?.state}:${str(m?.updated_at) ?? ''}`, str(m?.updated_at)), type: 'milestone', number: number as number, state: m?.state === 'closed' ? 'closed' : 'open', title: str(m?.title, 200) ?? '' }] };
    }

    case 'check_run': {
      const r = obj(p.check_run);
      const id = num(r?.id), head = sha(r?.head_sha);
      const bad = need(c.repoId !== null && id !== undefined && !!head, 'the check run');
      if (bad) return bad;
      return { facts: [{
        ...base(`check_run:${c.repoId}:${id}:${r?.status}:${r?.conclusion ?? ''}`, str(r?.completed_at) ?? str(r?.started_at)),
        type: 'check', source: 'check_run', name: str(r?.name, 120) ?? 'check', headSha: head as string, outcome: outcomeOf(r?.status, r?.conclusion),
        runId: String(id), attempt: 1, url: str(r?.html_url, 300) ?? null, completedAt: str(r?.completed_at) ?? null,
      }] };
    }

    case 'check_suite': {
      const s = obj(p.check_suite);
      const id = num(s?.id), head = sha(s?.head_sha);
      const bad = need(c.repoId !== null && id !== undefined && !!head, 'the check suite');
      if (bad) return bad;
      return { facts: [{
        ...base(`check_suite:${c.repoId}:${id}:${s?.status}:${s?.conclusion ?? ''}`, str(s?.updated_at)),
        type: 'check', source: 'check_suite', name: str(obj(s?.app)?.name, 120) ?? 'check suite', headSha: head as string, outcome: outcomeOf(s?.status, s?.conclusion),
        runId: String(id), attempt: 1, url: null, completedAt: str(s?.updated_at) ?? null,
      }] };
    }

    case 'workflow_run': {
      const r = obj(p.workflow_run);
      const id = num(r?.id), head = sha(r?.head_sha);
      const bad = need(c.repoId !== null && id !== undefined && !!head, 'the workflow run');
      if (bad) return bad;
      const attempt = num(r?.run_attempt) ?? 1;
      return { facts: [{
        ...base(`workflow_run:${c.repoId}:${id}:${attempt}:${r?.status}:${r?.conclusion ?? ''}`, str(r?.updated_at)),
        type: 'check', source: 'workflow_run', name: str(r?.name, 120) ?? 'workflow', headSha: head as string, outcome: outcomeOf(r?.status, r?.conclusion),
        runId: String(id), attempt, url: str(r?.html_url, 300) ?? null, completedAt: r?.status === 'completed' ? (str(r?.updated_at) ?? null) : null,
        workflowId: num(r?.workflow_id), headRef: str(r?.head_branch, 250), startedAt: str(r?.run_started_at), updatedAt: str(r?.updated_at),
      }] };
    }

    case 'status': {
      const id = num(p.id), head = sha(p.sha);
      const bad = need(c.repoId !== null && id !== undefined && !!head, 'the status');
      if (bad) return bad;
      const state = p.state === 'success' ? 'success' : p.state === 'pending' ? 'pending' : 'failure';
      return { facts: [{
        ...base(`status:${c.repoId}:${id}:${state}`, str(p.updated_at)),
        type: 'check', source: 'status', name: str(p.context, 120) ?? 'status', headSha: head as string, outcome: state,
        runId: String(id), attempt: 1, url: str(p.target_url, 300) ?? null, completedAt: state === 'pending' ? null : (str(p.updated_at) ?? null),
      }] };
    }

    case 'release': {
      const r = obj(p.release);
      const tag = str(r?.tag_name, 250);
      const bad = need(c.repoId !== null && !!tag, 'the release');
      if (bad) return bad;
      const target = str(r?.target_commitish, 250) ?? null;
      return { facts: [{
        ...base(`release:${c.repoId}:${tag}:${action}:${r?.draft === true}:${str(r?.published_at) ?? ''}`, str(r?.published_at) ?? str(r?.created_at)),
        type: 'release', action, tag: tag as string, name: str(r?.name, 200) ?? null, draft: r?.draft === true, prerelease: r?.prerelease === true,
        publishedAt: str(r?.published_at) ?? null, targetSha: sha(target), targetCommitish: target,
      }] };
    }

    case 'repository': {
      const r = obj(p.repository);
      const bad = need(c.repoId !== null && !!r, 'the repository');
      if (bad) return bad;
      const vis = r?.visibility === 'public' || r?.visibility === 'private' || r?.visibility === 'internal' ? r.visibility : r?.private === true ? 'private' : r?.private === false ? 'public' : null;
      return { facts: [{
        ...base(`repository:${c.repoId}:${action}:${str(r?.updated_at) ?? receivedAt}`),
        type: 'repository', action, visibility: vis, archived: r?.archived === true, defaultBranch: str(r?.default_branch, 250) ?? null, newFullName: str(r?.full_name, 200) ?? null,
      }] };
    }

    case 'installation': {
      const inst = obj(p.installation);
      const id = num(inst?.id);
      const bad = need(id !== undefined, 'the installation');
      if (bad) return bad;
      const repoIds = arr(p.repositories).map((r) => num(obj(r)?.id)).filter((x): x is number => x !== undefined).slice(0, 500);
      return { facts: [{ ...base(`installation:${id}:${action}:${str(inst?.updated_at) ?? receivedAt}`), installationId: id as number, type: 'installation', action, account: str(obj(inst?.account)?.login, 60) ?? null, repoIds }] };
    }

    case 'installation_repositories': {
      const id = num(obj(p.installation)?.id);
      const bad = need(id !== undefined && (action === 'added' || action === 'removed'), 'the installation or action');
      if (bad) return bad;
      const list = arr(action === 'added' ? p.repositories_added : p.repositories_removed)
        .map((r) => ({ id: num(obj(r)?.id), fullName: str(obj(r)?.full_name, 200) }))
        .filter((r): r is { id: number; fullName: string } => r.id !== undefined && !!r.fullName).slice(0, 500);
      return { facts: [{ ...base(`installation_repositories:${id}:${action}:${list.map((r) => r.id).join(',')}:${receivedAt}`), type: 'installation-repositories', action: action as 'added' | 'removed', repos: list }] };
    }

    case 'gollum': {
      const bad = need(c.repoId !== null, 'a repository');
      if (bad) return bad;
      const pages = arr(p.pages).slice(0, 50).map((x) => obj(x)).filter((x): x is J => !!x && typeof x.page_name === 'string');
      if (pages.length === 0) return { ignored: 'gollum event without pages' };
      // The event reports created and edited pages only. It says nothing about deletions or older history.
      return { facts: pages.map((pg): Fact => ({
        ...base(`wiki:${c.repoId}:${pg.page_name}:${str(pg.sha) ?? receivedAt}`),
        type: 'wiki', pageName: str(pg.page_name, 200) as string, title: str(pg.title, 200) ?? (str(pg.page_name, 200) as string), action: str(pg.action, 20) ?? 'edited', htmlUrl: str(pg.html_url, 300) ?? null, sha: str(pg.sha, 64) ?? null,
      })) };
    }

    case 'projects_v2_item': {
      const it = obj(p.projects_v2_item);
      const proj = str(it?.project_node_id, 100), item = str(it?.node_id, 100);
      const bad = need(!!proj && !!item, 'the project item');
      if (bad) return bad;
      const fv = obj(obj(p.changes)?.field_value);
      const val = (v: unknown) => str(obj(v)?.name, 100) ?? str(v, 100) ?? null;
      return { facts: [{
        ...base(`project_item:${proj}:${item}:${action}:${str(it?.updated_at) ?? receivedAt}`, str(it?.updated_at)),
        type: 'project-item', action, orgLogin: str(obj(p.organization)?.login, 60) ?? null, projectNodeId: proj as string, itemNodeId: item as string,
        contentType: str(it?.content_type, 40) ?? null, contentNodeId: str(it?.content_node_id, 100) ?? null,
        field: fv && str(fv.field_name, 100) ? { name: str(fv.field_name, 100) as string, from: val(fv.from), to: val(fv.to) } : null,
      }] };
    }

    default:
      return { ignored: `unsupported event "${event.slice(0, 40)}"` };
  }
}
