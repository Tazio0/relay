'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { safeNext } from '../../live/nav.ts';
import { Notice, Wordmark } from '../ui/primitives.tsx';
import { BackendProvider, useBackend } from './backend.tsx';

type Mode = 'sign-in' | 'sign-up' | 'forgot' | 'reset';
const TITLE: Record<Mode, string> = { 'sign-in': 'Sign in', 'sign-up': 'Create an account', forgot: 'Reset your password', reset: 'Choose a new password' };

function Form() {
  const { auth, session, refreshSession } = useBackend();
  const [mode, setMode] = useState<Mode>('sign-in');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: 'err' | 'ok'; text: string } | null>(null);
  const [next, setNext] = useState('/app');
  const [token, setToken] = useState<string | null>(null);

  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    setNext(safeNext(q.get('next')));
    if (q.get('mode') === 'sign-up') setMode('sign-up');
    const t = q.get('token');
    if (t) {
      setToken(t);
      setMode('reset');
    }
  }, []);

  const failure = (e: { message?: string } | null) => setMsg({ tone: 'err', text: e?.message?.trim() ? e.message : 'That did not work. Check what you typed and try again.' });

  async function submit(ev: FormEvent) {
    ev.preventDefault();
    if (busy) return;
    if ((mode === 'sign-up' || mode === 'reset') && password.length < 12) {
      setMsg({ tone: 'err', text: 'Choose a password with at least 12 characters.' });
      return;
    }
    setBusy(true);
    setMsg(null);
    try {
      if (mode === 'sign-in' || mode === 'sign-up') {
        const r = mode === 'sign-in' ? await auth.signIn.email({ email: email.trim(), password }) : await auth.signUp.email({ email: email.trim(), password });
        if (r.error) return failure(r.error);
        const active = await auth.getSession();
        if (active.error) return failure(active.error);
        if (!active.data.session?.user?.id) {
          setPassword('');
          setMode('sign-in');
          setMsg(mode === 'sign-up'
            ? { tone: 'ok', text: 'Check your email for a verification link, then sign in.' }
            : { tone: 'err', text: 'Your session could not be saved. Allow cookies and try again.' });
          return;
        }
        window.location.replace(next);
      } else if (mode === 'forgot') {
        const r = await auth.requestPasswordReset({ email: email.trim(), redirectTo: `${window.location.origin}/sign-in` });
        if (r.error) return failure(r.error);
        setMsg({ tone: 'ok', text: 'If an account exists for that address, a reset link is on its way.' });
      } else {
        const r = await auth.resetPassword({ token: token ?? '', newPassword: password });
        if (r.error) return failure(r.error);
        setMsg({ tone: 'ok', text: 'Your password was changed. Sign in with the new one.' });
        setMode('sign-in');
        setPassword('');
        window.history.replaceState(null, '', '/sign-in');
      }
    } catch {
      setMsg({ tone: 'err', text: 'Could not reach the server. Check your connection and try again.' });
    } finally {
      setBusy(false);
    }
  }

  if (session.status === 'loading') return <p role="status">Checking your session…</p>;
  if (session.status === 'signed-in' && mode !== 'reset') {
    return (
      <div className="stack">
        <h1>You are signed in</h1>
        <p>Signed in as <b>{session.user.email || 'your account'}</b>.</p>
        <div className="btn-row">
          <a className="btn btn-accent" href={next}>Continue</a>
          <button type="button" className="btn btn-quiet" onClick={async () => { await auth.signOut(); await refreshSession(); }}>Sign out</button>
        </div>
      </div>
    );
  }

  return (
    <form className="stack card" onSubmit={submit} style={{ maxWidth: '28rem' }} aria-labelledby="auth-title">
      <h1 id="auth-title" style={{ fontSize: '1.5rem', margin: 0 }}>{TITLE[mode]}</h1>
      {mode !== 'reset' ? (
        <label>Email address<br />
          <input type="email" inputMode="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} style={{ width: '100%' }} />
        </label>
      ) : null}
      {mode !== 'forgot' ? (
        <label>{mode === 'reset' ? 'New password' : 'Password'}<br />
          <input type="password" autoComplete={mode === 'sign-in' ? 'current-password' : 'new-password'} required value={password} onChange={(e) => setPassword(e.target.value)} style={{ width: '100%' }} />
        </label>
      ) : null}
      {mode === 'sign-up' ? <p className="muted small" style={{ margin: 0 }}>Use at least 12 characters.</p> : null}
      {msg ? <Notice tone={msg.tone === 'err' ? 'err' : 'ok'} role={msg.tone === 'err' ? 'alert' : 'status'}>{msg.text}</Notice> : null}
      <div className="btn-row">
        <button type="submit" className="btn btn-accent" disabled={busy || (mode !== 'reset' && !email.trim()) || (mode !== 'forgot' && !password)}>
          {busy ? 'Working…' : mode === 'sign-in' ? 'Sign in' : mode === 'sign-up' ? 'Create account' : mode === 'forgot' ? 'Send reset link' : 'Change password'}
        </button>
      </div>
      <div className="row small" style={{ gap: '1rem', flexWrap: 'wrap' }}>
        {mode === 'sign-in' ? (<>
          <button type="button" className="rowbtn" onClick={() => { setMode('sign-up'); setMsg(null); }}>Create an account</button>
          <button type="button" className="rowbtn" onClick={() => { setMode('forgot'); setMsg(null); }}>Forgot your password?</button>
        </>) : <button type="button" className="rowbtn" onClick={() => { setMode('sign-in'); setMsg(null); }}>Back to sign in</button>}
      </div>
    </form>
  );
}

export function SignInScreen() {
  return (
    <BackendProvider>
      <div className="shell">
        <header className="site-header"><Wordmark /><nav aria-label="Main"><a className="btn btn-small btn-quiet" href="/connect">GitHub access</a></nav></header>
        <main id="main" tabIndex={-1} className="stack"><Form /></main>
      </div>
    </BackendProvider>
  );
}
