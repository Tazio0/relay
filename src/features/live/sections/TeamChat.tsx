'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { memberName } from '../../../live/derive.ts';
import type { Message } from '../../../domain/suggestions.ts';
import { useText } from '../../preferences/Preferences.tsx';
import { when, type Ctx } from '../common.tsx';
import { useTeamFeed } from '../teamFeed.ts';

export function TeamChat({ c }: { c: Ctx }) {
  const t = useText();
  const { api, snap } = c;
  const workspace = snap.workspace.id;
  const [limit, setLimit] = useState(60);
  const [reply, setReply] = useState<Message | null>(null);
  const [busy, setBusy] = useState(false);
  const [warning, setWarning] = useState('');
  const log = useRef<HTMLDivElement>(null),
    input = useRef<HTMLTextAreaElement>(null);
  const stick = useRef(true);
  const draft = c.drafts.teamChat ?? '';
  const {
    data: feed,
    error,
    reload,
  } = useTeamFeed(
    useCallback(() => api.messages(workspace, limit, snap.members), [api, workspace, limit, snap.members]),
    2500,
    workspace + '/' + limit,
  );
  const data = feed?.messages;
  const roster = feed ?? snap;
  const latest = data?.[0]?.id;
  useEffect(() => {
    if (log.current && stick.current) log.current.scrollTop = log.current.scrollHeight;
  }, [latest]);
  const messages = new Map((data ?? []).map((m) => [m.id, m]));
  async function send() {
    if (!draft.trim() || busy) return;
    setBusy(true);
    const r = await api.sendMessage(workspace, draft.trim(), reply?.id ?? null);
    if (r.ok) {
      stick.current = true;
      c.clearDraft('teamChat');
      setReply(null);
      setWarning('');
      await reload();
    } else setWarning(r.error.message);
    setBusy(false);
    requestAnimationFrame(() => input.current?.focus());
  }
  const write = snap.me.role !== 'viewer';
  return (
    <div className="stack">
      <div className="row between">
        <h2 id="section-heading" tabIndex={-1}>
          {t('Team chat')}
        </h2>
        <span className="small muted">
          {roster.members.length} {t('members')} · {t('Visible to everyone in this workspace')}
        </span>
      </div>
      <div className="team-chat">
        {data?.length === limit && limit < 1000 && (
          <button
            type="button"
            className="btn btn-small"
            onClick={() => {
              stick.current = false;
              setLimit(Math.min(1000, limit + 60));
            }}
          >
            {t('Earlier messages')}
          </button>
        )}
        {error && <p role="alert">{error}</p>}
        <div
          className="team-history"
          role="log"
          aria-label={t('Conversation')}
          ref={log}
          onScroll={(e) => {
            const el = e.currentTarget;
            stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
          }}
        >
          {data?.length === 0 && <p className="muted">{t('Start a conversation with your team.')}</p>}
          {data
            ?.slice()
            .reverse()
            .map((m) => {
              const name = memberName(roster, m.author);
              const parent = m.reply_to ? messages.get(m.reply_to) : null;
              return (
                <article key={m.id} className="team-message">
                  <span className="team-avatar" aria-hidden="true">
                    {name.slice(0, 2).toUpperCase()}
                  </span>
                  <div>
                    <div className="row">
                      <b>{name}</b>
                      <time className="muted small" dateTime={m.created_at}>
                        {when(m.created_at)}
                      </time>
                      {write && (
                        <button
                          type="button"
                          className="rowbtn small"
                          onClick={() => {
                            setReply(m);
                            input.current?.focus();
                          }}
                        >
                          {t('Reply')}
                        </button>
                      )}
                    </div>
                    {m.reply_to && (
                      <blockquote>
                        {parent
                          ? memberName(roster, parent.author) + ' · ' + parent.body.slice(0, 130)
                          : t('Earlier message')}
                      </blockquote>
                    )}
                    <p>{m.body}</p>
                  </div>
                </article>
              );
            })}
        </div>
        {limit === 1000 && data?.length === 1000 && (
          <p className="muted small">Showing the last 1,000 messages.</p>
        )}
        {warning && <p role="alert">{warning}</p>}
        {write ? (
          <form
            className="team-compose"
            onSubmit={(e) => {
              e.preventDefault();
              void send();
            }}
          >
            {reply && (
              <div className="row between">
                <span>
                  {t('Reply')} · {memberName(roster, reply.author)} · {reply.body.slice(0, 80)}
                </span>
                <button className="rowbtn" type="button" onClick={() => setReply(null)}>
                  {t('Cancel')}
                </button>
              </div>
            )}
            <label htmlFor="team-text">{t('Message the team')}</label>
            <textarea
              id="team-text"
              ref={input}
              rows={2}
              maxLength={2000}
              value={draft}
              readOnly={busy}
              onChange={(e) => c.setDraft('teamChat', e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  void send();
                }
              }}
            />
            <div className="row between">
              <small className="muted">{t('Shift + Enter for a new line')}</small>
              <button className="btn btn-primary" type="submit" disabled={busy || !draft.trim()}>
                {t('Send')}
              </button>
            </div>
          </form>
        ) : (
          <p className="muted">{t('Viewers can read this conversation.')}</p>
        )}
      </div>
    </div>
  );
}
