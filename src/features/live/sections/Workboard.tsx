'use client';

import { Boards } from './IssueBoard.tsx';
import { useText } from '../../preferences/Preferences.tsx';
import { useEffect, useMemo, useState } from 'react';
import { blockedBy, canEditTask, canLead, memberName } from '../../../live/derive.ts';
import type { CommentRow, TaskRow } from '../../../live/types.ts';
import { StatePill } from '../../ui/primitives.tsx';
import { when, type Ctx } from '../common.tsx';

type Filter = 'all' | 'mine' | 'blocked' | 'help';
const STATUS_WORD: Record<TaskRow['status'], string> = { todo: 'To do', doing: 'In progress', done: 'Done', cancelled: 'Cancelled' };

function Comments({ c, task }: { c: Ctx; task: TaskRow }) {
  const tr = useText();
  const [rows, setRows] = useState<CommentRow[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const key = `note:${task.id}`;
  const draft = c.drafts[key] ?? '';
  const writer = c.snap.me.role !== 'viewer';

  // Reload when a refresh lands, so a comment from another browser appears. The draft below is untouched by this.
  useEffect(() => {
    let live = true;
    void c.api.loadComments([task.id]).then((r) => {
      if (!live) return;
      if (r.ok) { setRows(r.data); setProblem(null); } else setProblem(r.error.message);
    });
    return () => { live = false; };
  }, [c.api, task.id, c.snap.fetchedAt]);

  return (
    <div className="stack" role="group" aria-label={`Comments on ${task.title}`}>
      {problem ? <p className="small" role="alert" style={{ color: 'var(--red)' }}>{problem}</p> : null}
      {rows === null ? <p className="muted small">{tr("Loading comments…")}</p> : rows.length === 0 ? <p className="muted small">{tr("No comments yet.")}</p> : (
        <ul className="tight" style={{ margin: 0 }}>{rows.map((m) => <li key={m.id}><b>{memberName(c.snap, m.author)}</b> <span className="muted small">{when(m.created_at)}</span><br />{m.body}</li>)}</ul>
      )}
      {writer ? (
        <form onSubmit={async (e) => {
          e.preventDefault();
          const body = draft.trim();
          if (!body) return;
          await c.act('Comment added.', c.api.addComment(c.snap.workspace.id, task.id, body), () => c.setDraft(key, ''));
        }}>
          <label htmlFor={`cm-${task.id}`} className="small">{tr("Add a comment")}</label><br />
          <textarea id={`cm-${task.id}`} rows={2} disabled={c.busy} maxLength={500} value={draft} onChange={(e) => c.setDraft(key, e.target.value)} style={{ width: '100%' }} />
          <div className="btn-row"><button type="submit" className="btn btn-small" disabled={c.busy || !draft.trim()}>{tr("Post comment")}</button></div>
        </form>
      ) : <p className="muted small">{tr("Viewers can read comments but not write them.")}</p>}
    </div>
  );
}

export function WorkboardSection({ c }: { c: Ctx }) {
  const tr = useText();
  const { snap } = c;
  const lead = canLead(snap.me.role);
  const [filter, setFilter] = useState<Filter>('all');
  const [open, setOpen] = useState<string | null>(null);
  const planRelease = useMemo(() => new Map(snap.plans.map((p) => [p.id, snap.releases.find((r) => r.id === p.release_id)?.name ?? 'a release'])), [snap.plans, snap.releases]);
  const resourceLabel = (id: string | null) => (id ? snap.resources.find((r) => r.id === id)?.label ?? 'a resource you cannot see' : null);

  const visible = useMemo(() => {
    const approved = new Set(snap.plans.filter(p => p.status === 'approved').map(p => p.id));
    return snap.tasks.filter(t => approved.has(t.plan_id));
  }, [snap.plans, snap.tasks]);
  const tasks = useMemo(() => {
    return visible.filter((t) => {
      if (filter === 'mine') return t.owner_user_id === snap.meId;
      if (filter === 'blocked') return t.status !== 'done' && t.status !== 'cancelled' && blockedBy(t, snap.tasks).length > 0;
      if (filter === 'help') return t.help_requested && t.status !== 'done' && t.status !== 'cancelled';
      return true;
    }).sort((a, b) => (a.plan_id === b.plan_id ? (a.key < b.key ? -1 : 1) : a.plan_id < b.plan_id ? -1 : 1));
  }, [visible, snap.tasks, snap.meId, filter]);
  const counts = { todo: 0, doing: 0, done: 0 };
  for (const t of visible) if (t.status === 'todo' || t.status === 'doing' || t.status === 'done') counts[t.status] += 1;

  const mutate = (t: TaskRow, patch: Parameters<Ctx['api']['updateTask']>[2], text: string) => c.act(text, c.api.updateTask(t.id, t.version, patch));

  return (
    <div className="stack">
      <h2 id="section-heading" tabIndex={-1}>{tr("Workboard")}</h2>
      <Boards c={c} />
      <h3>{tr('Recovery tasks')}</h3>
      {visible.length === 0 ? (
        <p className="muted">Approved recovery plans add their tasks here.</p>
      ) : (
        <>
          <p role="status">{counts.todo} to do, {counts.doing} in progress, {counts.done} {tr("done.")}</p>
          <div className="btn-row" role="group" aria-label={tr("Show")}>
            {(['all', 'mine', 'blocked', 'help'] as const).map((f) => (
              <button key={f} type="button" className={`btn btn-small ${filter === f ? 'btn-primary' : 'btn-quiet'}`} aria-pressed={filter === f} onClick={() => setFilter(f)}>
                {{ all: 'All tasks', mine: 'Mine', blocked: 'Blocked', help: 'Needs help' }[f]}
              </button>
            ))}
          </div>
          {tasks.length === 0 ? <p className="muted">{tr("Nothing matches.")}</p> : (
            <ul className="stack" style={{ listStyle: 'none', padding: 0, margin: 0 }}>
              {tasks.map((t) => {
                const edit = canEditTask(snap.me.role, snap.meId, t);
                const waiting = t.status === 'todo' || t.status === 'doing' ? blockedBy(t, snap.tasks) : [];
                const waitTitles = waiting.map((k) => snap.tasks.find((x) => x.plan_id === t.plan_id && x.key === k)?.title ?? k);
                const live = t.status === 'todo' || t.status === 'doing';
                return (
                  <li key={t.id} className="card stack" data-task={t.key} data-status={t.status}>
                    <div className="row between">
                      <b>{t.title}</b>
                      <span className="row"><StatePill state={t.status === 'done' ? 'done' : waiting.length ? 'blocked' : t.status === 'doing' ? 'pending' : 'open'} label={waiting.length && live ? 'Blocked' : STATUS_WORD[t.status]} />{t.help_requested && live ? <span className="tag">{tr("Help requested")}</span> : null}</span>
                    </div>
                    <p className="muted small" style={{ margin: 0 }}>
                      {planRelease.get(t.plan_id)}{resourceLabel(t.resource_id) ? <> · on {resourceLabel(t.resource_id)}</> : null} · {t.minutes === null ? tr('estimate unknown') : `${t.minutes} min`}
                      {t.completed_at ? <> · done {when(t.completed_at)} {tr("by")} {memberName(snap, t.completed_by)}</> : null}
                    </p>
                    {waiting.length ? <p className="small" style={{ margin: 0 }}>Waiting for: {waitTitles.join('; ')}.</p> : null}
                    <div className="row" style={{ flexWrap: 'wrap' }}>
                      {lead && live ? (
                        <span>
                          <label className="small" htmlFor={`own-${t.id}`}>{tr("Owner")}</label>{' '}
                          <select id={`own-${t.id}`} value={t.owner_user_id ?? ''} disabled={c.busy} onChange={(e) => void mutate(t, { owner_user_id: e.target.value || null }, 'Owner changed.')}>
                            <option value="">{tr("Unassigned")}</option>
                            {snap.members.filter(m => m.role !== 'viewer').map((m) => <option key={m.user_id} value={m.user_id}>{m.display_name}</option>)}
                          </select>
                        </span>
                      ) : <span className="small">{tr("Owner:")} <b>{memberName(snap, t.owner_user_id)}</b></span>}
                      {t.status === 'todo' && edit ? <button type="button" className="btn btn-small" disabled={c.busy} onClick={() => void mutate(t, { status: 'doing' }, 'Started.')}>{tr("Start")}</button> : null}
                      {live && edit ? <button type="button" className="btn btn-small btn-primary" disabled={c.busy || waiting.length > 0} aria-describedby={waiting.length ? `why-${t.id}` : undefined} onClick={() => void mutate(t, { status: 'done' }, 'Marked done.')}>{tr("Mark done")}</button> : null}
                      {t.status === 'doing' && edit ? <button type="button" className="btn btn-small btn-quiet" disabled={c.busy} onClick={() => void mutate(t, { status: 'todo' }, 'Moved back to to-do.')}>{tr("Back to to-do")}</button> : null}
                      {t.status === 'done' && edit ? <button type="button" className="btn btn-small btn-quiet" disabled={c.busy} onClick={() => void mutate(t, { status: 'todo' }, 'Reopened.')}>{tr("Reopen")}</button> : null}
                      {live && edit ? <button type="button" className="btn btn-small btn-quiet" aria-pressed={t.help_requested} disabled={c.busy} onClick={() => void mutate(t, { help_requested: !t.help_requested }, t.help_requested ? 'Help request withdrawn.' : 'Help requested.')}>{t.help_requested ? 'Withdraw help request' : 'Ask for help'}</button> : null}
                      <button type="button" className="btn btn-small btn-quiet" aria-expanded={open === t.id} onClick={() => setOpen(open === t.id ? null : t.id)}>{open === t.id ? 'Hide comments' : 'Comments'}</button>
                    </div>
                    {waiting.length ? <span id={`why-${t.id}`} className="small muted">{tr("Finish the tasks above first, then this one.")}</span> : null}
                    {!edit && live ? <p className="muted small" style={{ margin: 0 }}>You can change tasks you own; a lead can change any task.</p> : null}
                    {open === t.id ? <Comments c={c} task={t} /> : null}
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}
    </div>
  );
}
