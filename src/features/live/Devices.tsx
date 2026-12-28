'use client';

import { SignInHistory } from './SignInHistory.tsx';

import { browserFamily } from '../../live/securityHistory.ts';
import { useState } from 'react';
import { useText } from '../preferences/Preferences.tsx';
import { endSession, useBackend } from './backend.tsx';

type Device = { id: string; browser: string; started: string; current: boolean };

export function Devices() {
  const { auth, session, refreshSession } = useBackend();
  const tr = useText();
  const [devices, setDevices] = useState<Device[] | null>(null);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [stale, setStale] = useState(false);
  if (session.status !== 'signed-in') return null;
  const user = session.user;

  async function run(task: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setMessage('');
    try { await task(); }
    catch { setMessage('Could not confirm the change. Check your settings and try again.'); }
    finally { setBusy(false); }
  }

  async function verify() {
    const result = await auth.resendVerificationEmail({ email: user.email, callbackURL: location.origin + '/app/settings' });
    if (result.error) throw new Error();
    setMessage('Check your email for a verification link.');
  }

  async function review(remove?: string) {
    const active = await auth.$fetch('/get-session') as { session?: { id?: string }; user?: { id?: string } } | null;
    if (active?.user?.id !== user.id || !active.session?.id) { await refreshSession(); throw new Error(); }
    const result = await auth.listSessions();
    if (result.error?.code === 'SESSION_NOT_FRESH') { setStale(true); setDevices(null); return; }
    if (result.error || !result.data?.sessions) throw new Error();
    const own = result.data.sessions.filter(item => item.userId === user.id);
    const current = active.session.id;
    if (!own.some(item => item.id === current)) throw new Error();
    if (remove) {
      // Re-fetch just in time. Never put a session token in state, storage or the DOM.
      const target = own.find(item => item.id === remove && item.id !== current);
      if (!target?.token || (await auth.revokeSession({ token: target.token })).error) throw new Error();
      setMessage('Session ended.');
    }
    setDevices(own.filter(s => s.id !== remove).map(s => ({
      id: s.id, browser: browserFamily(s.userAgent), started: new Date(s.createdAt).toLocaleString(), current: s.id === current,
    })));
  }

  async function leave(all: boolean) {
    try {
      const { error } = await endSession(auth, all);
      if (error) { location.replace('/sign-in?logout=unconfirmed'); return; }
      location.replace(all ? '/sign-in' : '/sign-in?next=%2Fapp%2Fsettings');
    } catch { await refreshSession(); throw new Error(); }
  }

  return <section className="card stack" aria-labelledby="devices-title">
    <h2 id="devices-title">{tr('Signed-in devices')}</h2>
    <p className="muted">{tr('After 30 days without activity, this browser signs out automatically.')}</p>
    <SignInHistory expanded />
    {!user.emailVerified && <>
      <p>{tr(user.twoFactorEnabled
        ? 'Verify your email before managing access.'
        : 'Verify your email and set up two-step verification in Settings before managing access.')}</p>
      <button type="button" className="btn" disabled={busy} onClick={() => void run(verify)}>{tr('Send verification email')}</button>
    </>}
    {stale ? <>
      <p>{tr('Sign in again to review your devices.')}</p>
      <button type="button" className="btn" disabled={busy} onClick={() => void run(() => leave(false))}>{tr('Sign out and sign in again')}</button>
    </> : <div>
      <button type="button" className="btn btn-quiet" disabled={busy} onClick={() => void run(() => review())}>{tr('Review devices')}</button>
    </div>}
    {devices?.map(device => <div className="row" key={device.id} style={{ flexWrap: 'wrap' }}>
      <span>{tr(device.browser)} · {device.started}</span>
      {device.current ? <strong>{tr('This browser')}</strong> :
        <button type="button" className="btn btn-small" disabled={busy} onClick={() => void run(() => review(device.id))}>{tr('End session')}</button>}
    </div>)}
    {devices && devices.length > 1 && <p className="notice warn">{tr('If you don’t recognize a sign-in, end that session and reset your password.')}</p>}
    <div className="btn-row">
      {!confirm ? <button type="button" className="btn" disabled={busy} onClick={() => setConfirm(true)}>{tr('Sign out everywhere')}</button> : <>
        <button type="button" className="btn btn-accent" disabled={busy} onClick={() => void run(() => leave(true))}>{tr('Sign out of all devices, including this one')}</button>
        <button type="button" className="btn btn-quiet" disabled={busy} onClick={() => setConfirm(false)}>{tr('Cancel')}</button>
      </>}
    </div>
    {message && <p role="status">{tr(message)}</p>}
  </section>;
}
