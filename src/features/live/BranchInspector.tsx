'use client';

import { useEffect, useState } from 'react';
import { assess, defaultPolicy, isBranch, maxAge, validPolicy, type Monitor } from '../../domain/branch.ts';
import { consentUrl } from '../../live/providers.ts';
import { canLead } from '../../live/derive.ts';
import type { RepoRow } from '../../live/types.ts';
import { when, type Ctx } from './common.tsx';
import type { Diagram as Drawing, Job, Result } from '../../domain/project.ts';
import { Diagram } from './Diagram.tsx';
import { ProjectReport, CheckStatus, PipelineJobs } from './ProjectReport.tsx';
import { useText } from '../preferences/Preferences.tsx';
import { providerRequest } from './RepoPicker.tsx';

type Detail = {
  description: string;
  wiki: boolean;
  language: string;
  more: boolean;
  items: {
    title: string;
    detail: string;
    path: string;
    run?: number;
    state?: Result;
    time?: string;
    head?: string;
  }[];
  jobs?: Job[];
  diagram?: Drawing;
  folders?: string[];
  head?: string;
};
// Reject a malformed provider response as a whole before mounting charts or links.
function validDetail(value: unknown): value is Detail {
  if (!value || typeof value !== 'object') return false;
  const d = value as Detail;
  const text = (v: unknown) => typeof v === 'string';
  const optional = (v: unknown) => v == null || text(v);
  const list = <T,>(v: T[], ok: (item: T) => boolean) => Array.isArray(v) && v.every(ok);
  const drawing = d.diagram;
  return [d.description, d.language, d.head].every(optional)
    && list(d.items, item => !!item && text(item.title) && [item.detail, item.path, item.time, item.state].every(optional)
      && (item.run == null || Number.isSafeInteger(item.run)))
    && (d.folders == null || list(d.folders, text))
    && (d.jobs == null || list(d.jobs, job => !!job && [job.name, job.state].every(text) && [job.stage, job.path].every(optional)
      && list(job.steps, step => !!step && text(step.name) && text(step.state))))
    && (drawing == null || (text(drawing.title) && text(drawing.note)
      && list(drawing.nodes, node => !!node && [node.id, node.name, node.kind].every(text) && list(node.items, text))
      && list(drawing.edges, edge => !!edge && [edge.from, edge.to, edge.kind].every(text))));
}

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

export function BranchInspector({
  c,
  repo,
  manage,
  focusPage,
}: {
  focusPage?: string;
  c: Ctx;
  repo: RepoRow;
  manage?: boolean;
}) {
  const t = useText();
  const [branches, setBranches] = useState<string[]>([]);
  const [nextBranchPage, setNextBranchPage] = useState(0);
  const [folder, setFolder] = useState('');
  const [run, setRun] = useState<number | null>(null);
  const [runPage, setRunPage] = useState(1);
  const provider = repo.provider ?? 'github';
  const url = 'https://github.com/' + repo.full_name + '/';
  const monitor = c.snap.monitors?.find((m) => m.repository_id === repo.id);
  const lead = canLead(c.snap.me.role);
  const [branch, setBranch] = useState(c.selectedBranch || monitor?.branch || repo.default_branch || '');
  const [section, setSection] = useState(focusPage ?? 'branches');
  const [page, setPage] = useState(1);
  const [revision, setRevision] = useState(0);
  const selection = JSON.stringify([repo.id, section, branch, folder, run, page, revision, repo.content_inspection]);
  const [response, setResponse] = useState<{ selection: string; result: Detail } | null>(null);
  const data = response?.selection === selection ? response.result : null;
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
  const sourceView = ['classes', 'modules', 'database'].includes(section);
  const sections = {
    branches: 'Branches',
    commits: 'Commits',
    pushes: 'Pushes',
  };
  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    setResponse(null);
    setProblem('');
    if (sourceView && !repo.content_inspection) {
      setSection('packages');
      return;
    }
    if (branch)
      void providerRequest(
        provider,
        { action: 'explore', workspace, repository, section, page, branch, run, folder },
        controller.signal,
      )
        .then((result) => {
          if (!active) return;
          if (!validDetail(result)) throw new Error('read-failed');
          setResponse({ selection, result });
          if (section === 'branches') {
            const names = (result as Detail).items.map((i) => i.title).filter(isBranch);
            setBranches((old) => [...new Set([...(page === 1 ? [] : old), ...names])]);
            setNextBranchPage(result.more ? page + 1 : 0);
          }
        })
        .catch((e) => {
          if (active) setProblem(errorText(e));
        });
    return () => {
      active = false;
      controller.abort();
    };
  }, [provider, workspace, repository, section, page, branch, revision, run, folder, repo.content_inspection, sourceView, selection]);
  useEffect(() => {
    if (!data?.items.some((i) => i.state === 'running') && !data?.jobs?.some((j) => j.state === 'running')) return;
    const timer = setInterval(() => {
      if (!document.hidden) setRevision((n) => n + 1);
    }, 30000);
    return () => clearInterval(timer);
  }, [data]);
  const choose = (key: string) => {
    setSection(key);
    setPage(1);
  };
  function changeBranch(name: string) {
    setFolder('');
    setRun(null);
    setBranch(name);
    c.browse(repo.id, name);
    setMessage('');
    choose(section === 'branches' ? 'commits' : section === 'jobs' ? 'pipelines' : section);
  }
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
  if (!branch)
    return (
      <section className="stack branch-inspector" aria-label={'Inspect ' + repo.full_name}>
        <ProjectReport c={c} repo={repo} />
        <p className="muted">No default branch yet. Push a commit, then sync this repository.</p>
      </section>
    );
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
      {!focusPage && (
        <>
          {data?.description && <p>{data.description}</p>}
          <ProjectReport c={c} repo={repo} />
          {monitor?.branch === branch || !monitor ? (
            <Report monitor={monitor} now={c.now} />
          ) : (
            <p className="muted small">
              Monitoring {monitor.branch}. Browsing another branch keeps those requirements unchanged.
            </p>
          )}
          {lead && monitor?.branch === branch && (
            <div className="btn-row">
              <button
                type="button"
                className="btn btn-small"
                disabled={busy}
                onClick={() => void update('refresh')}
              >
                Refresh evidence
              </button>
            </div>
          )}
        </>
      )}
      {busy && <p role="status">Synchronising…</p>}
      {message && <p role="status">{message}</p>}
      <div className="row between">
        {!focusPage && (
          <label className="branch-switch">
            {t('Branch')}{' '}
            <select
              value={branch}
              aria-label={t('Branch')}
              onChange={(e) => {
                if (e.target.value === '') {
                  setSection('branches');
                  setPage(nextBranchPage);
                } else changeBranch(e.target.value);
              }}
            >
              {[...new Set([branch, repo.default_branch, ...branches])].filter(isBranch).map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
              {!!nextBranchPage && <option value="">More branches…</option>}
            </select>
          </label>
        )}
        {data?.wiki && (
          <a href={url + 'wiki'} target="_blank" rel="noreferrer">
            Open wiki ↗
          </a>
        )}
      </div>
      {(!focusPage || focusPage === 'commits') && (
        <div className="btn-row">
          {Object.entries(sections).map(([key, title]) => (
            <button
              type="button"
              key={key}
              className="btn btn-small"
              aria-pressed={
                key === section ||
                (section === 'classes' && key === 'packages') ||
                (section === 'jobs' && key === 'pipelines')
              }
              onClick={() => choose(key)}
            >
              {t(title)}
            </button>
          ))}
        </div>
      )}
      {section === 'commits' && (
        <p className="small muted">
          Commit authors can differ from the people who pushed them. Open Pushes for the account and revision
          range.
        </p>
      )}
      {section === 'pushes' && (
        <p className="small muted">
          Recent provider events for this branch. Event history can be delayed or incomplete. Open a push to
          compare revisions.
        </p>
      )}
      {section === 'jobs' && (
        <div className="row between">
          <button
            type="button"
            className="rowbtn"
            onClick={() => {
              setSection('pipelines');
              setPage(runPage);
            }}
          >
            ← All pipelines
          </button>
          <b>
            Run #{run} · {data?.head?.slice(0, 12)}
          </b>
        </div>
      )}
      {(section === 'packages' || sourceView) && (
        <div className="stack">
          <div className="btn-row">
            <button
              type="button"
              className="btn btn-small"
              aria-pressed={section === 'packages'}
              onClick={() => choose('packages')}
            >
              UML packages
            </button>
            <button
              type="button"
              className="btn btn-small"
              aria-pressed={section === 'classes'}
              disabled={!repo.content_inspection}
              onClick={() => choose('classes')}
            >
              UML classes
            </button>
            {([['modules', 'JS/TS imports'], ['database', 'SQL tables']] as const).map(([key, label]) => (
              <button type="button" key={key} className="btn btn-small"
                aria-pressed={section === key} disabled={!repo.content_inspection}
                onClick={() => choose(key)}>{label}</button>
            ))}
            <label>
              Folder{' '}
              <select value={folder} onChange={(e) => setFolder(e.target.value)}>
                <option value="">Repository root</option>
                {data?.folders?.map((f) => (
                  <option value={f} key={f}>
                    {f}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {manage ? (
            <label className="small inspection-consent">
              <input
                type="checkbox"
                checked={repo.content_inspection}
                disabled={c.busy}
                onChange={(e) =>
                  void c.act('Inspection setting saved.', c.api.setInspection(repo, e.target.checked))
                }
              />{' '}
              Allow source inspection for this repository
            </label>
          ) : null}
          <small className="muted inspection-help">
            Package diagrams use file paths. Enabling inspection allows manifest reads on sync. Selecting a class,
            import or SQL view reads up to 18 eligible files per scan. Relay does not save raw source or send it to AI.
          </small>
        </div>
      )}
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
          {data.diagram && (!sourceView || repo.content_inspection) && (
            <Diagram key={JSON.stringify([branch, folder, section, data.head])} drawing={data.diagram} />
          )}
          {data.jobs && <PipelineJobs jobs={data.jobs} url={url} />}
          <div>
            {data.items.map((item, i) => (
              <div className="branch-item" key={i}>
                {section === 'branches' ? (
                  <button
                    type="button"
                    className="rowbtn mono"
                    aria-pressed={branch === item.title}
                    onClick={() => {
                      changeBranch(item.title);
                    }}
                  >
                    {item.title}
                  </button>
                ) : item.run && item.state ? (
                  <div className="btn-row">
                    <CheckStatus state={item.state} />
                    <button
                      type="button"
                      className="rowbtn"
                      onClick={() => {
                        setRun(item.run!);
                        setRunPage(page);
                        choose('jobs');
                      }}
                    >
                      {item.title} · Jobs
                    </button>
                    <a className="small" href={url + item.path} target="_blank" rel="noreferrer">
                      #{item.run} ↗
                    </a>
                  </div>
                ) : item.path ? (
                  <a href={url + item.path} target="_blank" rel="noreferrer">
                    {item.title}
                  </a>
                ) : (
                  <span>{item.title}</span>
                )}
                <small className="muted">
                  {item.detail}
                  {item.time ? ' · ' + when(item.time) : ''}
                </small>
              </div>
            ))}
            {!data.items.length && !data.jobs && !data.diagram && (
              <p className="muted">No visible results on this page.</p>
            )}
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
              {section === 'packages' || sourceView ? 'Refresh diagram' : 'Reload list'}
            </button>
          </div>
        </>
      )}
      {(problem === errors.authorize || message === errors.authorize) && (
        <button type="button" className="btn" disabled={busy} onClick={() => void update('authorize')}>
          Renew read access
        </button>
      )}
      {focusPage ? null : lead ? (
        <details open={!monitor || branch !== monitor.branch}>
          <summary>Release requirements for {branch}</summary>
          <div className="stack branch-form">
            <p className="muted small">
              Saving replaces the monitored branch for this repository in this workspace. All visible CI on its
              head must pass. Open requests from this head must be mergeable with no unresolved discussions.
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
              Require an approved pull request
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
