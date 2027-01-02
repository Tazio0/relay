'use client';

import { useCallback, useMemo, useState } from 'react';
import { lanes, train, type Card, type Lane } from '../../../domain/suggestions.ts';
import { canLead, memberName } from '../../../live/derive.ts';
import { useText } from '../../preferences/Preferences.tsx';
import { Field, type Ctx } from '../common.tsx';
import { Dialog } from '../Dialog.tsx';
import { useTeamFeed } from '../teamFeed.ts';

const label: Record<Lane, string> = {
  todo: 'To do',
  doing: 'In progress',
  review: 'In review',
  done: 'Done',
  archived: 'Archived',
};
const priorities = { high: 'High', normal: 'Normal', low: 'Low' };
const rank = { high: 0, normal: 1, low: 2 };

export function Kanban({ c }: { c: Ctx }) {
  const t = useText();
  const { api, snap } = c;
  const me = snap.meId,
    workspace = snap.workspace.id;
  const lead = canLead(snap.me.role),
    writer = snap.me.role !== 'viewer';
  const { data, error, reload } = useTeamFeed(
    useCallback(() => api.teamBoard(workspace, snap.members), [api, workspace, snap.members]),
    5000,
    workspace,
  );
  const [editor, setEditor] = useState<Card | null>(null);
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const [mode, setMode] = useState('team');
  const [search, setSearch] = useState('');
  const [drag, setDrag] = useState<Card | null>(null);
  const [over, setOver] = useState<Lane | null>(null);
  const cards = data?.cards ?? [];
  const visible = cards
    .filter(
      (card) =>
        (mode === 'archive') === (card.lane === 'archived') &&
        (mode !== 'mine' || card.assignee === me) &&
        (card.title + ' ' + card.detail + ' ' + card.resolution)
          .toLowerCase()
          .includes(search.trim().toLowerCase()),
    )
    .sort((a, b) => rank[a.priority] - rank[b.priority] || b.updated_at.localeCompare(a.updated_at));
  const suggest = useMemo(() => train(data?.cards ?? [], data?.ratings ?? [], me), [data, me]);
  const canEdit = (card: Card) => writer && (lead || card.creator === me || card.assignee === me);
  function create() {
    setProblem('');
    setEditor({
      id: '',
      version: 0,
      title: '',
      detail: '',
      assignee: me,
      creator: me,
      priority: 'normal',
      lane: 'todo',
      resolution: '',
      updated_at: '',
    });
  }
  async function save(card: Card) {
    if (busy || !card.title.trim()) return;
    setBusy(true);
    const r = await api.saveCard(workspace, card);
    if (r.ok) {
      setEditor(null);
      setProblem('');
      if (!card.id) {
        setSearch('');
        setMode('team');
      }
    } else setProblem(r.error.message);
    await reload();
    setBusy(false);
  }
  async function rate(card: string | null, source: string | null, vote: boolean | null) {
    setBusy(true);
    const r = await api.rateFix(workspace, card, source, vote);
    setProblem(r.ok ? '' : r.error.message);
    await reload();
    setBusy(false);
  }
  const options = [...lanes, 'archived'] as const;
  const choices = options.map((l) => (
    <option key={l} value={l}>
      {t(label[l])}
    </option>
  ));
  return (
    <section className="stack" aria-label={t('Kanban')}>
      <div className="row between team-toolbar">
        <div className="btn-row">
          <h3>{t('Kanban')}</h3>
          <select aria-label={t('Card filter')} value={mode} onChange={(e) => setMode(e.target.value)}>
            <option value="team">{t('Team cards')}</option>
            <option value="mine">{t('My cards')}</option>
            <option value="archive">{t('Archived')}</option>
          </select>
          <input
            type="search"
            aria-label={t('Find cards')}
            placeholder={t('Find cards')}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        {writer && (
          <button type="button" className="btn btn-primary" disabled={!data} onClick={create}>
            {t('New card')}
          </button>
        )}
      </div>
      <details className="small muted">
        <summary>{t('Personal fix suggestions')}</summary>
        <p>
          Relay matches cards assigned to you with similar problems the team solved. Write a “What fixed it?” note
          on a Done card to share a solution. Your own fixes and private ratings help rank future suggestions.
          Matching runs in this browser and uses no chat messages or external AI service.
        </p>
        <p>
          {cards.filter((k) => k.lane === 'done' && k.resolution).length} examples · {data?.ratings.length ?? 0}{' '}
          private ratings
        </p>
        <button
          type="button"
          className="btn btn-small"
          disabled={busy || !data?.ratings.length}
          onClick={() => void rate(null, null, null)}
        >
          {t('Reset my feedback')}
        </button>
      </details>
      {(error || (!editor && problem)) && <p role="alert">{error || problem}</p>}
      {data?.truncated && <p role="status">Showing the first 10,000 cards.</p>}
      {data && (
        <div className="kanban">
          {(mode === 'archive' ? (['archived'] as const) : lanes).map((lane) => {
            const list = visible.filter((k) => k.lane === lane);
            return (
              <section
                className="kanban-lane"
                key={lane}
                data-lane={lane}
                aria-label={t(label[lane])}
                data-over={over === lane}
                onDragOver={(e) => {
                  if (drag && !busy) {
                    e.preventDefault();
                    setOver(lane);
                  }
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  if (drag && drag.lane !== lane) void save({ ...drag, lane });
                  setOver(null);
                  setDrag(null);
                }}
              >
                <h4>
                  <span aria-hidden="true" />
                  {t(label[lane])} <small>{list.length}</small>
                </h4>
                {list.length === 0 && <p className="muted small">{t('No cards')}</p>}
                {list.map((card) => {
                  const edit = canEdit(card);
                  const fixes = suggest(card);
                  return (
                    <article
                      className="kanban-card"
                      key={card.id}
                      data-priority={card.priority}
                      draggable={edit && !busy}
                      onDragStart={(e) => {
                        e.dataTransfer.setData('text/plain', card.id);
                        setDrag(card);
                      }}
                      onDragEnd={() => {
                        setOver(null);
                        setDrag(null);
                      }}
                    >
                      <div className="row between small">
                        <span className="card-priority">{t(priorities[card.priority])}</span>
                        {edit && (
                          <button
                            type="button"
                            className="rowbtn"
                            onClick={() => {
                              setEditor(card);
                              setProblem('');
                            }}
                          >
                            {t(card.lane === 'done' && !card.resolution ? 'Record fix' : 'Edit')}
                          </button>
                        )}
                      </div>
                      <b>{card.title}</b>
                      {card.detail && <p className="muted small">{card.detail}</p>}
                      {card.resolution && (
                        <details className="small">
                          <summary>{t('What fixed it?')}</summary>
                          <p>{card.resolution}</p>
                        </details>
                      )}
                      {fixes.map(({ source, common, liked }) => (
                        <details className="fix-hint" key={source.id}>
                          <summary>
                            {t('Suggested fix')} · {source.title}
                          </summary>
                          <p>{source.resolution}</p>
                          <small>
                            {t('Shared terms')} · {common.join(', ')}
                          </small>
                          <div className="btn-row">
                            <button
                              className="btn btn-small"
                              type="button"
                              disabled={busy || liked}
                              onClick={() => void rate(card.id, source.id, true)}
                            >
                              {liked ? '✓ ' : ''}
                              {t('Helpful')}
                            </button>
                            <button
                              className="btn btn-small"
                              type="button"
                              disabled={busy}
                              onClick={() => void rate(card.id, source.id, false)}
                            >
                              {t('Dismiss')}
                            </button>
                          </div>
                        </details>
                      ))}
                      <span className="small muted">
                        {card.assignee ? memberName(data, card.assignee) : t('Unassigned')}
                      </span>
                      {edit && (
                        <select
                          aria-label={t('Move card') + ' · ' + card.title}
                          disabled={busy}
                          value={lane}
                          onChange={(e) => void save({ ...card, lane: e.target.value as Lane })}
                        >
                          {choices}
                        </select>
                      )}
                    </article>
                  );
                })}
              </section>
            );
          })}
        </div>
      )}
      {editor && (
        <Dialog
          title={t(editor.id ? 'Edit card' : 'New card')}
          close={() => {
            if (!busy) {
              setEditor(null);
              setProblem('');
            }
          }}
          kind="team-edit"
        >
          <form
            className="stack"
            onSubmit={(e) => {
              e.preventDefault();
              void save(editor);
            }}
          >
            <p className="small muted">{t('Visible to everyone in this workspace')}</p>
            <Field label={t('Card title')}>
              <input
                data-start
                required
                maxLength={160}
                value={editor.title}
                onChange={(e) => setEditor({ ...editor, title: e.target.value })}
              />
            </Field>
            <Field label={t('Details')}>
              <textarea
                rows={3}
                maxLength={3000}
                value={editor.detail}
                onChange={(e) => setEditor({ ...editor, detail: e.target.value })}
              />
            </Field>
            <div className="row">
              <Field label={t('Column')}>
                <select
                  value={editor.lane}
                  onChange={(e) => setEditor({ ...editor, lane: e.target.value as Lane })}
                >
                  {choices}
                </select>
              </Field>
              <Field label={t('Priority')}>
                <select
                  value={editor.priority}
                  onChange={(e) => setEditor({ ...editor, priority: e.target.value as Card['priority'] })}
                >
                  {Object.entries(priorities).map(([v, n]) => (
                    <option key={v} value={v}>
                      {t(n)}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label={t('Assignee')}>
                <select
                  value={editor.assignee ?? ''}
                  onChange={(e) => setEditor({ ...editor, assignee: e.target.value || null })}
                >
                  <option value="" disabled={!lead && !!editor.id && !!editor.assignee}>
                    {t('Unassigned')}
                  </option>
                  {(data ?? snap).members
                    .filter(
                      (m) => m.role !== 'viewer' && (lead || m.user_id === me || m.user_id === editor.assignee),
                    )
                    .map((m) => (
                      <option key={m.user_id} value={m.user_id}>
                        {m.display_name}
                      </option>
                    ))}
                </select>
              </Field>
            </div>
            <Field label={t('What fixed it?')}>
              <textarea
                maxLength={1500}
                rows={3}
                value={editor.resolution}
                onChange={(e) => setEditor({ ...editor, resolution: e.target.value })}
              />
            </Field>
            <small className="muted">
              Optional. Done cards with a fix teach Relay what to suggest on similar work.
            </small>
            {problem && <p role="alert">{problem}</p>}
            <button className="btn btn-primary" type="submit" disabled={busy || !editor.title.trim()}>
              {t('Save card')}
            </button>
          </form>
        </Dialog>
      )}
    </section>
  );
}
