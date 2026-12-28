'use client';
import { useEffect, useState, useRef } from 'react';
import { providerRequest } from '../RepoPicker.tsx';
import type { Ctx } from '../common.tsx';
import { consentUrl } from '../../../live/providers.ts';
import { Kanban } from './Kanban.tsx';

type Issue = { number: number; title: string; lane: string; updated: string; assignees: string[] };
type Listing = { items: Issue[]; lead: boolean; more: boolean; needsGrant?: boolean };
const lanes = { todo: 'To do', doing: 'In progress', review: 'In review', done: 'Done' };
export function Boards({ c }: { c: Ctx }) {
  const [github, setGithub] = useState(false);
  const repo = c.snap.repositories.find(
    (r) => r.id === c.selectedId && r.status === 'active',
  );
  if (!repo) return <Kanban c={c} />;
  return (
    <>
      <div className="btn-row">
        <button type="button" className="btn btn-small" aria-pressed={!github} onClick={() => setGithub(false)}>
          Team
        </button>
        <button type="button" className="btn btn-small" aria-pressed={github} onClick={() => setGithub(true)}>
          GitHub Issues
        </button>
      </div>
      {github ? (
        <Issues c={c} key={repo.id} workspace={c.snap.workspace.id} repository={repo.id} name={repo.full_name} />
      ) : (
        <Kanban c={c} />
      )}
    </>
  );
}

function Issues({
  c,
  workspace,
  repository,
  name,
}: {
  c: Ctx;
  workspace: string;
  repository: string;
  name: string;
}) {
  const [page, setPage] = useState(1),
    [reload, refresh] = useState(0);
  const [data, setData] = useState<Listing | null>(null);
  const [title, setTitle] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [notice, setNotice] = useState('');
  const [pending, setPending] = useState<{ issue: Issue; lane: string } | null>(null);
  const [notes, setNotes] = useState('');
  const [body, setBody] = useState('');
  const [generating, setGenerating] = useState(false);
  const [drafts, setDrafts] = useState<{ title: string; body: string }[] | null>(null);
  const [source, setSource] = useState('');
  const lead = c.snap.me.role === 'owner' || c.snap.me.role === 'lead';
  const match = data?.items.find(
    (i) => i.lane !== 'done' && i.title.trim().toLowerCase() === title.trim().toLowerCase(),
  );
  async function generate() {
    setGenerating(true);
    setNotice('');
    try {
      const response = await c.api.diagnostics(workspace, repository);
      const report = response.ok ? response.data[0] : null;
      const candidates = new Map<string, string>();
      for (const check of report?.report.checks ?? []) {
        if (check.state === 'fail' && report) {
          const label: Record<string, string> = {
            Documentation: 'Add a repository README',
            'Test files': 'Verify test coverage and add missing tests',
            'CI configuration': 'Verify the CI setup and add missing checks',
            'Ignore rules': 'Review generated files and add ignore rules',
          };
          candidates.set(
            label[check.name] ?? ('Fix ' + check.name).slice(0, 200),
            check.detail + '\n\nRepository scan · ' + report.report.branch + ' @ ' + report.report.head,
          );
        }
      }
      const monitor = c.snap.monitors?.find((m) => m.repository_id === repository);
      for (const check of monitor?.evidence?.checks ?? []) {
        if (check.outcome === 'fail')
          candidates.set(
            ('Fix failing check: ' + check.name).slice(0, 200),
            'Reproduce the failure and rerun ' +
              check.name +
              ' on ' +
              monitor?.branch +
              ' @ ' +
              monitor?.evidence?.head,
          );
      }
      for (const change of c.openChanges.filter((x) => x.repository_id === repository).slice(0, 10)) {
        candidates.set(
          ('Review ' + (change.summary || change.kind) + ' ' + (change.head_sha?.slice(0, 8) || ''))
            .trim()
            .slice(0, 200),
          'Check the impact of this change and verify affected work.\n\n' +
            (change.head_sha || change.occurred_at),
        );
      }
      for (const line of notes.split(/\r?\n/)) {
        const task = line.trim().replace(/^(?:[-*]|\d+[.)])\s+/, '');
        if (!task || /^\[x\]/i.test(task)) continue;
        const text = task.replace(/^\[ \]\s*/, '').trim();
        if (text) candidates.set(text.slice(0, 200), text.length > 200 ? text : '');
      }
      setSource(
        report
          ? 'Last scan · ' + report.report.branch + ' · ' + new Date(report.checked_at).toLocaleString()
          : 'No saved diagnostic scan available.',
      );
      setDrafts([...candidates].map(([title, body]) => ({ title, body: body.slice(0, 2000) })));
    } catch {
      setNotice('Could not read diagnostics. Try again or enter a title below.');
    } finally {
      setGenerating(false);
    }
  }
  async function reconnect() {
    try {
      const result = await providerRequest('github', { action: 'authorize', workspace });
      const url = consentUrl('github', result.url);
      if (!url) throw new Error();
      window.location.assign(url);
    } catch {
      setNotice('Open Repositories to reconnect GitHub.');
    }
  }
  const saving = useRef(false);
  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function load() {
      try {
        if (!document.hidden) {
          const result = await providerRequest(
            'github',
            { action: 'issueList', workspace, repository, page },
            controller.signal,
          );
          if (!controller.signal.aborted) {
            setData(result);
            setError('');
          }
        }
      } catch {
        if (!controller.signal.aborted) {
          setData(null);
          setError('Unable to load GitHub Issues. Check repository access in Repositories, then refresh.');
        }
      } finally {
        if (!controller.signal.aborted) timer = setTimeout(load, 60000);
      }
    }
    if (!busy) void load();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [workspace, repository, page, reload, busy]);
  // A teammate may have updated the issue while the confirmation was open.
  const current = pending && data?.items.find(i => i.number === pending.issue.number);
  const staleMove = !!pending && (!lead || !data?.lead || data.needsGrant || !current ||
    current.updated !== pending.issue.updated || current.lane !== pending.issue.lane);
  useEffect(() => {
    if (staleMove && !busy) {
      setPending(null);
      setNotice('The issue or your access changed. Review the latest board before trying again.');
    }
  }, [staleMove, busy]);
  async function save() {
    if (saving.current || staleMove) return;
    saving.current = true;
    setBusy(true);
    setNotice('');
    try {
      const action = pending
        ? {
            action: 'issueMove',
            number: pending.issue.number,
            updated: pending.issue.updated,
            from: pending.issue.lane,
            lane: pending.lane,
          }
        : { action: 'issueCreate', title, body };
      const item = await providerRequest('github', { workspace, repository, ...action });
      setNotice('Saved #' + item.number + ' on GitHub.');
      if (!pending) {
        setTitle('');
        setBody('');
      }
      setData(null);
      setPage(1);
    } catch (e) {
      setNotice(
        e instanceof Error && e.message === 'moved'
          ? 'The issue changed. Review its latest state before trying again.'
          : 'Save unconfirmed. Check GitHub before retrying. The GitHub App needs Issues read and write access.',
      );
    } finally {
      setPending(null);
      saving.current = false;
      setBusy(false);
      refresh((n) => n + 1);
    }
  }
  return (
    <section className="stack" aria-label="GitHub Issues board">
      <div className="row between">
        <h3>{name} · Issues</h3>
        <button type="button" className="rowbtn" disabled={busy} onClick={() => refresh((n) => n + 1)}>
          Refresh issues
        </button>
      </div>
      <p className="muted small">
        Repository-wide · Most recently updated first · Refreshes every minute. Moving to Done closes the issue on
        GitHub. Moving it back reopens it.
      </p>
      {error ? <p role="alert">{error}</p> : !data && <p role="status">Reading issues…</p>}
      {notice && <p role="status">{notice}</p>}
      {lead && (
        <details>
          <summary>Generate from a checklist</summary>
          <textarea
            aria-label="Issue checklist"
            value={notes}
            maxLength={5000}
            placeholder="One task per line. Completed items marked [x] are skipped."
            onChange={(e) => setNotes(e.target.value)}
            style={{ width: '100%' }}
          />
        </details>
      )}
      {lead && (
        <div className="btn-row">
          <button
            type="button"
            className="btn btn-accent"
            disabled={busy || generating || !!pending}
            onClick={() => void generate()}
          >
            {generating ? 'Generating…' : 'Generate issues'}
          </button>
          {(error || data?.needsGrant) && (
            <button type="button" className="btn" onClick={() => void reconnect()}>
              Reconnect GitHub
            </button>
          )}
          <button className="rowbtn" type="button" onClick={() => c.go('repositories')}>
            Repository diagnostics
          </button>
        </div>
      )}
      {lead && drafts && (
        <section className="stack" aria-label="Issue drafts">
          <div className="row between">
            <h4>Drafts · {drafts.length}</h4>
            <button type="button" className="rowbtn" onClick={() => setDrafts(null)}>
              Dismiss drafts
            </button>
          </div>
          <p className="muted small">
            {source} Suggestions use failed checks, pending changes and your checklist. Review each draft before
            posting to {name}.
          </p>
          {!drafts.length && (
            <p>
              No issue candidates found. Add a checklist and generate again. Run diagnostics under Repositories →
              Inspect, or write an issue below.
            </p>
          )}
          {drafts.map((d) => (
            <div className="row between" key={d.title}>
              <span>{d.title}</span>
              <button
                type="button"
                className="btn btn-small"
                disabled={busy || !!pending}
                onClick={() => {
                  setTitle(d.title);
                  setBody(d.body);
                  setNotice('Draft loaded. Review the title and description below.');
                }}
              >
                Use draft
              </button>
            </div>
          ))}
        </section>
      )}
      {lead && (
        <>
          {pending ? (
            <div className="btn-row">
              <strong>
                Update #{pending.issue.number} on GitHub to {lanes[pending.lane as keyof typeof lanes]}?
              </strong>
              <button type="button" className="btn" disabled={busy || staleMove} onClick={() => void save()}>
                Confirm change
              </button>
              <button type="button" className="rowbtn" disabled={busy} onClick={() => setPending(null)}>
                Cancel
              </button>
            </div>
          ) : (
            <form
              className="btn-row"
              onSubmit={(e) => {
                e.preventDefault();
                if (title.trim() && data?.lead && !data.needsGrant && !match) void save();
              }}
            >
              <input
                aria-label="New GitHub issue title"
                placeholder="Issue title"
                maxLength={200}
                value={title}
                disabled={busy}
                onChange={(e) => setTitle(e.target.value)}
              />
              <textarea
                aria-label="Issue description"
                placeholder="Description (optional)"
                maxLength={2000}
                value={body}
                disabled={busy}
                onChange={(e) => setBody(e.target.value)}
                style={{ width: '100%' }}
              />
              {match && <p>Already open on this page as #{match.number}.</p>}
              {(!data || data.needsGrant || notice.startsWith('Save unconfirmed')) && (
                <a
                  className="btn"
                  href={
                    'https://github.com/' +
                    name +
                    '/issues/new?title=' +
                    encodeURIComponent(title) +
                    '&body=' +
                    encodeURIComponent(body)
                  }
                  target="_blank"
                  rel="noreferrer"
                >
                  Review on GitHub ↗
                </a>
              )}
              <button
                className="btn"
                disabled={busy || !title.trim() || !data?.lead || !!data.needsGrant || !!match}
              >
                Create on GitHub
              </button>
            </form>
          )}
          <details>
            <summary>Automate issue updates</summary>
            <p>
              Save{' '}
              <a href="/relay-issues.yml" download>
                relay-issues.yml
              </a>{' '}
              in .github/workflows on the default branch. Set the repository Actions variable RELAY_CI to the exact
              name of your required CI workflow. Run Relay Issues once to prepare labels.
            </p>
            <p>
              Use Relay #42 in a commit message to track progress. Put Relay #42 in the PR description to close
              the issue when the merged revision passes CI. Failed default-branch builds get a tracked issue. See the workflow for details.
            </p>
          </details>
        </>
      )}
      {data && (
        <>
          <div className="kanban">
            {Object.entries(lanes).map(([lane, label]) => {
              const items = data.items.filter((i) => i.lane === lane);
              return (
                <section className="kanban-lane" key={lane}>
                  <h4>
                    {label} <small>{items.length}</small>
                  </h4>
                  {items.map((i) => (
                    <article className="kanban-card stack" key={i.number}>
                      <a
                        href={'https://github.com/' + name + '/issues/' + i.number}
                        target="_blank"
                        rel="noreferrer"
                      >
                        #{i.number} {i.title}
                      </a>
                      <small>{i.assignees.map((a) => '@' + a).join(', ') || 'Unassigned'}</small>
                      {data.lead && !data.needsGrant && (
                        <select
                          aria-label={'Move issue #' + i.number}
                          disabled={busy || !!pending}
                          value={lane}
                          onChange={(e) => setPending({ issue: i, lane: e.target.value })}
                        >
                          {Object.entries(lanes).map(([key, text]) => (
                            <option value={key} key={key}>
                              {text}
                            </option>
                          ))}
                        </select>
                      )}
                    </article>
                  ))}
                </section>
              );
            })}
          </div>
          <div className="btn-row">
            <button
              type="button"
              className="rowbtn"
              disabled={busy || !!pending || page === 1}
              onClick={() => {
                setData(null);
                setPage(page - 1);
              }}
            >
              Previous
            </button>
            Page {page}
            <button
              type="button"
              className="rowbtn"
              disabled={busy || !!pending || !data.more}
              onClick={() => {
                setData(null);
                setPage(page + 1);
              }}
            >
              Next
            </button>
          </div>
        </>
      )}
    </section>
  );
}
