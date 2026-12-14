'use client';

import { useState } from 'react';
import { type AlertSettings, type Alert } from '../../live/notifications.ts';
import { useText } from '../preferences/Preferences.tsx';
import { Icon } from '../ui/Icon.tsx';
import { Dialog } from './Dialog.tsx';
import { when, type Ctx } from './common.tsx';

const settings = [
  ['changes','Repository changes'],
  ['failures','Failed release checks'],
  ['activity','Repository connections and access'],
] as const;

export function Inbox({ c, events, close, manage }: {
  c: Ctx; events: Alert[]; close: () => void; manage: boolean;
}) {
  const { snap } = c;
  const t = useText();
  const [editing, setEditing] = useState(manage);
  const [filter, setFilter] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(false);
  const [draft, setDraft] = useState<AlertSettings | null>(null);
  const prefs = snap.inbox;
  const form = draft ?? prefs;
  const visible = events.filter(e => !filter || !e.read);
  const unread = events.filter(e => !e.read);
  const edit = (v: boolean) => { setEditing(v); setDraft(null); setError(false); };
  async function save(keys?: string[], destination?: Alert['section']) {
    if (!form || saving) return;
    setSaving(true); setError(false);
    const result = keys
      ? await c.api.readNotifications(snap.workspace.id,keys)
      : await c.api.configureNotifications(snap.workspace.id, {
          ...form, muted: form.muted.filter(id => snap.repositories.some(r=>r.id===id)),
        });
    if (!result.ok) { setError(true); setSaving(false); return; }
    await c.refresh();
    setSaving(false);
    if (!keys) edit(false);
    if (destination) { close(); c.go(destination); }
  }

  return <Dialog title={t(editing ? 'Notification settings' : 'Notifications')} kind="inbox" close={close}>
    {!form ? <p role="alert">{t('Notifications could not load. Refresh the workspace.')}</p> :
      editing ? <>
        <p className="muted">{t('In-app alerts for this workspace. Only you can see your choices.')}</p>
        <fieldset className="inbox-options" disabled={saving}>
          <legend>{t('Notify me about')}</legend>
          {settings.map(([key,label])=><label key={key}><input type="checkbox" checked={form[key]}
            onChange={()=>setDraft({...form,[key]:!form[key]})}/>{t(label)}</label>)}
        </fieldset>
        <fieldset className="inbox-options" disabled={saving}>
          <legend>{t('Watched repositories')}</legend>
          {snap.repositories.map(r=><label key={r.id}><input type="checkbox" checked={!form.muted.includes(r.id)}
            onChange={e=>setDraft({...form,muted:e.target.checked? form.muted.filter(x=>x!==r.id):[...form.muted,r.id]})}/>
            <span>{r.full_name}</span><small>{r.provider==='gitlab'?'GitLab':'GitHub'}</small></label>)}
          {!snap.repositories.length && <p className="muted">{t('No repository is connected.')}</p>}
        </fieldset>
        <footer className="row between">
          <button className="rowbtn" disabled={saving} onClick={()=>edit(false)}>{t('Back')}</button>
          <button className="btn btn-primary" disabled={saving} onClick={()=>void save()}>{t('Save preferences')}</button>
        </footer>
      </> : <>
        <div className="inbox-tools">
          <button aria-pressed={filter} className="btn btn-small" onClick={()=>setFilter(!filter)}>{t('Unread')} · {unread.length}</button>
          <button className="rowbtn" disabled={saving || !unread.length} onClick={()=>void save(unread.map(e=>e.key))}>{t('Mark all as read')}</button>
          <button className="mini-icon" aria-label={t('Notification settings')} title={t('Notification settings')} onClick={()=>edit(true)}><Icon name="tune"/></button>
        </div>
        {!visible.length && <div className="quiet-empty"><Icon name="bell" size={24}/><b>{t(filter?'No unread notifications':'No notifications yet')}</b>
          <p>{t('Matching events from your repositories will appear here.')}</p></div>}
        <ul className="events">{visible.map(e=><li key={e.key} data-unread={!e.read}>
          <button className="event-link" disabled={saving} onClick={()=>{
            if (e.read) {close();c.go(e.section);} else void save([e.key],e.section);
          }}>
            <span>{e.repo} · {t(e.section==='impact'?'Impact':e.section==='releases'?'Failed':'Repositories')}</span>
            <b>{e.title}</b><time dateTime={e.time}>{when(e.time)}</time>
          </button>
          {!e.read && <button className="mini-icon" aria-label={t('Mark as read') + ' · ' + e.title} title={t('Mark as read')} disabled={saving}
            onClick={()=>void save([e.key])}><Icon name="tick"/></button>}
        </li>)}</ul>
        <footer className="small muted">{t('Up to 50 recent events visible to you.')}</footer>
      </>}
    {error && <p className="notice err" role="alert">{t('Changes could not be saved. Try again.')}</p>}
  </Dialog>;
}
