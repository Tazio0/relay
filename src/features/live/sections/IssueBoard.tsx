'use client';
import { useEffect, useState, useRef } from 'react';
import { providerRequest } from '../RepoPicker.tsx';
import type { Ctx } from '../common.tsx';
import { Kanban } from './Kanban.tsx';

type Issue = { number: number; title: string; lane: string; updated: string; assignees: string[] };
type Listing = { items: Issue[]; lead: boolean; more: boolean };
const lanes = { todo: 'To do', doing: 'In progress', review: 'In review', done: 'Done' };
export function Boards({ c }: { c: Ctx }) {
  const [github, setGithub] = useState(false);
  const repo = c.snap.repositories.find(
    (r) => r.id === c.selectedId && r.status === 'active' && r.provider !== 'gitlab',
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
        <Issues key={repo.id} workspace={c.snap.workspace.id} repository={repo.id} name={repo.full_name} />
      ) : (
        <Kanban c={c} />
      )}
    </>
  );
}

function Issues({ workspace, repository, name }: { workspace: string; repository: string; name: string }) {
  const [page, setPage] = useState(1),
    [reload, refresh] = useState(0);
  const [data, setData] = useState<Listing | null>(null);
  const [title, setTitle] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [notice, setNotice] = useState('');
  const [pending, setPending] = useState<{ issue: Issue; lane: string } | null>(null);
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
  async function save() {
    if (saving.current) return;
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
        : { action: 'issueCreate', title };
      const item = await providerRequest('github', { workspace, repository, ...action });
      setNotice('Saved #' + item.number + ' on GitHub.');
      if (!pending) setTitle('');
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
      {data?.lead && (
        <>
          {pending ? (
            <div className="btn-row">
              <strong>
                Update #{pending.issue.number} on GitHub to {lanes[pending.lane as keyof typeof lanes]}?
              </strong>
              <button type="button" className="btn" disabled={busy} onClick={() => void save()}>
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
                if (title.trim()) void save();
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
              <button className="btn" disabled={busy || !title.trim()}>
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
              Use Relay #42 in a commit message or PR description. A passing check on the merged revision closes
              the linked issue. Failed default-branch builds get a tracked issue. See the workflow for details.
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
                      {data.lead && (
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
