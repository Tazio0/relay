'use client';

import { useEffect, useState } from 'react';
import { when, type Ctx } from './common.tsx';
import { Diagram } from './Diagram.tsx';
import { providerRequest } from './RepoPicker.tsx';
import { canLead } from '../../live/derive.ts';
import type { RepoRow } from '../../live/types.ts';
import type { ReportRow, Result, Job } from '../../domain/project.ts';
import { useText } from '../preferences/Preferences.tsx';

const statusWords = {
  pass: 'Passed',
  fail: 'Failed',
  running: 'In progress',
  unknown: 'Unknown',
  skipped: 'Skipped',
  cancelled: 'Cancelled',
};
export function CheckStatus({ state }: { state: Result }) {
  const t = useText();
  return (
    <span className="check-state" data-state={state}>
      {t(statusWords[state])}
    </span>
  );
}

export function ProjectReport({ c, repo }: { c: Ctx; repo: RepoRow }) {
  const t = useText();
  const workspace = c.snap.workspace.id;
  const [row, setRow] = useState<ReportRow | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    let active = true;
    void c.api.diagnostics(workspace, repo.id).then((r) => {
      if (!active) return;
      setLoaded(true);
      setRow(r.ok ? (r.data[0] ?? null) : null);
      setError(r.ok ? '' : r.error.message);
    });
    return () => {
      active = false;
    };
  }, [c.api, workspace, repo.id, revision]);
  async function run() {
    setBusy(true);
    setError('');
    try {
      await providerRequest(repo.provider ?? 'github', { action: 'diagnose', workspace, repository: repo.id });
      setRevision((n) => n + 1);
    } catch (e) {
      setError(
        e instanceof Error && e.message === 'authorize'
          ? 'Confirm provider access to run diagnostics.'
          : 'Could not read this revision. Check access, the default branch and provider limits.',
      );
    } finally {
      setBusy(false);
    }
  }
  const checks = row?.report.checks ?? [];
  return (
    <section className="project-report" aria-label={t('Repository diagnostics')}>
      <div className="row between">
        <b>{t('Repository diagnostics')}</b>
        {canLead(c.snap.me.role) && (
          <button className="btn btn-small" type="button" disabled={busy} onClick={() => void run()}>
            {t(busy ? 'Checking…' : 'Run diagnostics')}
          </button>
        )}
      </div>
      {error && <p role="alert">{error}</p>}
      {row ? (
        <details open={c.query.has('added') || c.query.has('connected') || revision > 0}>
          <summary>
            {row.report.branch} · {row.report.head.slice(0, 10)} ·{' '}
            {checks.filter((c) => c.state === 'pass').length}/{checks.length} passed · {when(row.checked_at)}
          </summary>
          {checks.map((check, i) => (
            <div className="diagnostic" key={i}>
              <span>{check.name}</span>
              <CheckStatus state={check.state} />
              <span className="muted small">{check.detail}</span>
            </div>
          ))}
          <small className="muted">
            Snapshot of the default branch. File checks use paths. Pipeline results apply only to this commit.
          </small>
        </details>
      ) : loaded && !error ? (
        <p className="muted small">No saved scan yet. Run diagnostics to check the default branch.</p>
      ) : null}
    </section>
  );
}

export function PipelineJobs({ jobs, url }: { jobs: Job[]; url: string }) {
  if (!jobs.length) return <p role="status">No jobs reported on this page.</p>;
  const steps = jobs
    .flatMap((job, index) =>
      job.steps.map((step, i) => ({
        id: index + '-' + i,
        name: step.name,
        kind: 'step',
        items: [job.name, statusWords[step.state]],
        prior: i ? index + '-' + (i - 1) : null,
      })),
    )
    .slice(0, 32);
  return (
    <>
      {steps.length > 0 && (
        <details>
          <summary>Pipeline diagram</summary>
          <Diagram
            drawing={{
              title: 'Pipeline steps',
              nodes: steps,
              edges: steps.flatMap((n) => (n.prior ? [{ from: n.prior, to: n.id, kind: 'then' }] : [])),
              note: 'Reported order inside each job, up to 32 steps. Jobs may run in parallel.',
            }}
          />
        </details>
      )}
      <div className="pipeline-jobs">
        {jobs.map((job) => (
          <div key={job.path} className="pipeline-job">
            <div className="row between">
              <a className="mono" href={url + job.path} target="_blank" rel="noreferrer">
                {job.stage ? job.stage + ' / ' : ''}
                {job.name}
              </a>
              <CheckStatus state={job.state} />
            </div>
            {job.steps.length > 0 && (
              <ol>
                {job.steps.map((step, i) => (
                  <li key={i}>
                    <div className="row between">
                      <span>{step.name}</span>
                      <CheckStatus state={step.state} />
                    </div>
                  </li>
                ))}
              </ol>
            )}
          </div>
        ))}
      </div>
    </>
  );
}
