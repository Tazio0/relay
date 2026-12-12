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
    const t = q.get('token');
    if (t) {
      setToken(t);
      setMode('reset');
    }
  }, []);

  const failure = (e: { message?: string } | null) => setMsg({ tone: 'err', text: e?.message?.trim() ? e.message : 'That did not work. Check what you typed and try again.' });

  async function submit(ev: FormEvent) {
    ev.preventDefault();
    setBusy(true);
    setMsg(null);
    try {
      if (mode === 'sign-in' || mode === 'sign-up') {
        const r = mode === 'sign-in' ? await auth.signIn.email({ email: email.trim(), password }) : await auth.signUp.email({ email: email.trim(), password });
        if (r.error) return failure(r.error);
        await refreshSession();
        window.location.assign(next);
      } else if (mode === 'forgot') {
        const r = await auth.requestPasswordReset({ email: email.trim(), redirectTo: `${window.location.origin}/sign-in` });
        if (r.error) return failure(r.error);
        setMsg({ tone: 'ok', text: 'If an account exists for that address, a reset link is on its way. Whether it arrives depends on the backend\'s email being set up.' });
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

  if (session.status === 'signed-in') {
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
    <form className="stack card" onSubmit={submit} style={{ maxWidth: '28rem' }} aria-labelledby="auth-title" noValidate>
      <h1 id="auth-title" style={{ fontSize: '1.5rem', margin: 0 }}>{TITLE[mode]}</h1>
      {mode !== 'reset' ? (
        <label>Email address<br />
          <input type="text" inputMode="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} style={{ width: '100%' }} />
        </label>
      ) : null}
      {mode !== 'forgot' ? (
        <label>{mode === 'reset' ? 'New password' : 'Password'}<br />
          <input type="password" autoComplete={mode === 'sign-in' ? 'current-password' : 'new-password'} required value={password} onChange={(e) => setPassword(e.target.value)} style={{ width: '100%' }} />
        </label>
      ) : null}
      {mode === 'sign-up' ? <p className="muted small" style={{ margin: 0 }}>Use at least 12 characters. The backend enforces the rule and says if a password does not meet it.</p> : null}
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
        <header className="site-header"><Wordmark /><nav aria-label="Main"><a className="btn btn-small btn-quiet" href="/demo">Try the demo</a></nav></header>
        <main id="main" tabIndex={-1} className="stack"><Form /></main>
      </div>
    </BackendProvider>
  );
}
