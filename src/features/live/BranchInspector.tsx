'use client';

import { useEffect, useState } from 'react';
import { assess, defaultPolicy, isBranch, maxAge, validPolicy, type Monitor } from '../../domain/branch.ts';
import { consentUrl } from '../../live/providers.ts';
import { canLead } from '../../live/derive.ts';
import type { RepoRow } from '../../live/types.ts';
import { when, type Ctx } from './common.tsx';
import { providerRequest } from './RepoPicker.tsx';

type Detail = {
  description: string;
  wiki: boolean;
  language: string;
  more: boolean;
  items: { title: string; detail: string; path: string }[];
};
const errors: Record<string, string> = {
  authorize: 'Grant read access to inspect this repository.',
  access: 'The repository is unavailable. Check membership, permissions and the current project name.',
  configuration: 'Provider credentials are missing on this server.',
  session: 'Your session expired. Sign in again.',
  moved: 'The branch or policy changed during refresh. Review the latest selection and retry.',
  'rate-limit': 'The provider requested a pause. Relay will respect the retry time.',
  selection: 'Choose a valid branch and check the release requirements.',
};
const errorText = (e: unknown) =>
  errors[e instanceof Error ? e.message : ''] ?? 'Provider data unavailable. Check access and try again.';

export function BranchBadge({ monitor, now }: { monitor?: Monitor; now: Date }) {
  const result = assess(monitor, now.getTime());
  return (
    <span className="branch-badge" data-state={result.state} title={result.reasons.join(' ')}>
      {result.state === 'Ready' && '✓ '}
      {result.state}
    </span>
  );
}

function Report({ monitor, now }: { monitor?: Monitor; now: Date }) {
  const report = assess(monitor, now.getTime()),
    e = monitor?.evidence;
  const age = now.getTime() - Date.parse(monitor?.observed_at ?? '');
  const fresh = Number.isFinite(age) && age >= -30000 && age < maxAge;
  return (
    <div className="branch-report">
      <div className="row between">
        <strong>
          {monitor?.branch ?? 'Branch readiness'} <BranchBadge monitor={monitor} now={now} />
        </strong>
        {monitor && (
          <span className="small muted">
            {e ? (fresh ? 'Fresh' : 'Stale') : 'Unavailable'} · {when(monitor.observed_at)}
          </span>
        )}
      </div>
      {e && (
        <p className="small mono">
          {e.head} · {e.protected === null ? 'Protection unknown' : e.protected ? 'Protected' : 'Unprotected'}
        </p>
      )}
      <ul className="tight">
        {report.reasons.map((reason) => (
          <li key={reason}>{reason}</li>
        ))}
      </ul>
      {e && (
        <details>
          <summary>Checks and reviews ({e.checks.length + e.reviews.length})</summary>
          {[...e.checks, ...e.reviews].map((x, i) => (
            <div className="branch-item" key={i}>
              <span>
                {x.name} · {x.source}
              </span>
              <b>{x.outcome}</b>
            </div>
          ))}
          {!!e.required.length && <p>Provider requirements · {e.required.map((r) => r.name).join(', ')}</p>}
          <p className="muted small">
            Open issues labelled {monitor!.policy.blocker} · {e.blockers ?? 'Unknown'}
          </p>
        </details>
      )}
    </div>
  );
}

export function BranchInspector({ c, repo }: { c: Ctx; repo: RepoRow }) {
  const provider = repo.provider ?? 'github',
    gh = provider === 'github';
  const url = 'https://' + provider + '.com/' + repo.full_name + '/';
  const monitor = c.snap.monitors?.find((m) => m.repository_id === repo.id);
  const lead = canLead(c.snap.me.role);
  const [branch, setBranch] = useState(monitor?.branch ?? repo.default_branch ?? '');
  const [section, setSection] = useState('branches');
  const [page, setPage] = useState(1);
  const [revision, setRevision] = useState(0);
  const [data, setData] = useState<Detail | null>(null);
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [checks, setChecks] = useState((monitor?.policy.checks ?? []).join('\n'));
  const [options, setOptions] = useState(monitor?.policy ?? defaultPolicy);
  const workspace = c.snap.workspace.id;
  const repository = repo.id;
  const policy = {
    ...options,
    checks: checks
      .split('\n')
      .map((x) => x.trim())
      .filter(Boolean),
  };
  const params = { workspace, repository };
  const sections = {
    branches: 'Branches',
    commits: 'Commits',
    contributors: 'Contributors',
    requests: gh ? 'Pull requests' : 'Merge requests',
    issues: 'Issues',
    pipelines: gh ? 'Workflow runs' : 'Pipelines',
    ...(!gh ? { boards: 'Boards', wiki: 'Wiki' } : {}),
  };
  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    setData(null);
    setProblem('');
    if (branch)
      void providerRequest(
        provider,
        { action: 'explore', workspace, repository, section, page, branch },
        controller.signal,
      )
        .then((result) => {
          if (active) setData(result);
        })
        .catch((e) => {
          if (active) setProblem(errorText(e));
        });
    return () => {
      active = false;
      controller.abort();
    };
  }, [provider, workspace, repository, section, page, branch, revision]);
  const choose = (key: string) => {
    setSection(key);
    setPage(1);
  };
  async function update(action: 'refresh' | 'monitor' | 'authorize') {
    setBusy(true);
    setMessage('');
    try {
      const result = await providerRequest(provider, {
        ...params,
        action,
        branch,
        policy,
        version: monitor?.version ?? 0,
      });
      if (action === 'authorize') {
        const target = consentUrl(provider, result.url);
        if (!target) throw new Error();
        location.assign(target);
        return;
      }
      await c.refresh();
      setRevision((n) => n + 1);
      setMessage(action === 'refresh' ? 'Branch evidence refreshed.' : 'Branch requirements saved.');
    } catch (e) {
      setMessage(errorText(e));
      await c.refresh();
    } finally {
      setBusy(false);
    }
  }
  if (!branch) return <p className="muted">No default branch yet. Push a commit, then sync this repository.</p>;
  return (
    <section className="stack branch-inspector" aria-label={'Inspect ' + repo.full_name}>
      <div className="row between">
        <h3>{repo.full_name}</h3>
        <span className="muted small">
          {[repo.visibility, data?.language, repo.default_branch && 'Default · ' + repo.default_branch]
            .filter(Boolean)
            .join(' / ')}
        </span>
      </div>
      {data?.description && <p>{data.description}</p>}
      <Report monitor={monitor} now={c.now} />
      {lead && monitor && (
        <div className="btn-row">
          <button type="button" className="btn btn-small" disabled={busy} onClick={() => void update('refresh')}>
            Refresh evidence
          </button>
        </div>
      )}
      {busy && <p role="status">Synchronising…</p>}
      {message && <p role="status">{message}</p>}
      <div className="row between">
        <b className="mono">Viewing · {branch}</b>
        {gh && data?.wiki && (
          <a href={url + 'wiki'} target="_blank" rel="noreferrer">
            Open wiki ↗
          </a>
        )}
      </div>
      <div className="btn-row">
        {Object.entries(sections).map(([key, title]) => (
          <button
            type="button"
            key={key}
            className="btn btn-small"
            aria-pressed={key === section}
            onClick={() => choose(key)}
          >
            {title}
          </button>
        ))}
      </div>
      {problem ? (
        <p role="alert">
          {problem}{' '}
          <button type="button" className="rowbtn" onClick={() => setRevision((n) => n + 1)}>
            Retry
          </button>
        </p>
      ) : !data ? (
        <p role="status">Loading repository…</p>
      ) : (
        <>
          <div>
            {data.items.map((item, i) => (
              <div className="branch-item" key={i}>
                {section === 'branches' ? (
                  <button
                    type="button"
                    className="rowbtn mono"
                    aria-pressed={branch === item.title}
                    onClick={() => {
                      setBranch(item.title);
                      choose('commits');
                      setMessage('');
                    }}
                  >
                    {item.title}
                  </button>
                ) : item.path ? (
                  <a href={url + item.path} target="_blank" rel="noreferrer">
                    {item.title}
                  </a>
                ) : (
                  <span>{item.title}</span>
                )}
                <small className="muted">{item.detail}</small>
              </div>
            ))}
            {!data.items.length && <p className="muted">No visible results on this page.</p>}
          </div>
          <div className="btn-row">
            {page > 1 && (
              <button type="button" className="btn btn-small" onClick={() => setPage(page - 1)}>
                Previous
              </button>
            )}
            {data.more && (
              <button type="button" className="btn btn-small" onClick={() => setPage(page + 1)}>
                Next page
              </button>
            )}
            <button type="button" className="rowbtn" onClick={() => setRevision((n) => n + 1)}>
              Reload list
            </button>
          </div>
        </>
      )}
      {(problem === errors.authorize || message === errors.authorize) && (
        <button type="button" className="btn" disabled={busy} onClick={() => void update('authorize')}>
          Renew read access
        </button>
      )}
      {lead ? (
        <details open={!monitor || branch !== monitor.branch}>
          <summary>Release requirements for {branch}</summary>
          <div className="stack branch-form">
            <p className="muted small">
              Saving replaces the monitored branch for this repository in this workspace. All visible CI on its head
              must pass. Open requests from this head must be mergeable with no unresolved discussions.
            </p>
            <label>
              Additional required CI names, one per line
              <textarea rows={2} value={checks} onChange={(e) => setChecks(e.target.value)} />
            </label>
            <label>
              Release-blocking issue label
              <input
                value={options.blocker}
                maxLength={64}
                onChange={(e) => setOptions({ ...options, blocker: e.target.value })}
              />
            </label>
            <label>
              <input
                type="checkbox"
                checked={options.requireProtection}
                onChange={(e) => setOptions({ ...options, requireProtection: e.target.checked })}
              />{' '}
              Require a protected branch
            </label>
            <label>
              <input
                type="checkbox"
                checked={options.requireReview}
                onChange={(e) => setOptions({ ...options, requireReview: e.target.checked })}
              />{' '}
              Require an approved {gh ? 'pull' : 'merge'} request
            </label>
            {!validPolicy(policy) && (
              <p role="alert">
                Use a label with letters, numbers, spaces or simple punctuation and up to 30 unique CI names.
              </p>
            )}
            <div>
              <button
                type="button"
                className="btn btn-accent"
                disabled={busy || !isBranch(branch) || !validPolicy(policy)}
                onClick={() => void update('monitor')}
              >
                Monitor {branch}
              </button>
            </div>
          </div>
        </details>
      ) : (
        <p className="muted small">A workspace owner or lead can set the monitored branch.</p>
      )}
    </section>
  );
}
