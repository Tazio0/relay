'use client';

import { LanguageSelect, useText } from '../preferences/Preferences.tsx';
import { useEffect, useState, type FormEvent } from 'react';
import { safeNext } from '../../live/nav.ts';
import { Notice, Wordmark } from '../ui/primitives.tsx';
import { SocialLogin } from './SocialLogin.tsx';
import { BackendProvider, endSession, useBackend } from './backend.tsx';

type Mode = 'sign-in' | 'sign-up' | 'forgot' | 'reset';
const TITLE: Record<Mode, string> = { 'sign-in': 'Sign in', 'sign-up': 'Create an account', forgot: 'Reset your password', reset: 'Choose a new password' };

function Form() {
  const tr = useText();
  const { auth, session, refreshSession } = useBackend();
  const [mode, setMode] = useState<Mode>('sign-in');
  const [email, setEmail] = useState('');
  const [reveal, setReveal] = useState(false);
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: 'err' | 'ok'; text: string } | null>(null);
  const [next, setNext] = useState('/app');
  const [token, setToken] = useState<string | null>(null);

  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    if (q.get('consent') === 'failed') setMsg({ tone: 'err', text: 'Sign in again to grant repository access.' });
    setNext(safeNext(q.get('next')));
    if (q.get('mode') === 'sign-up') setMode('sign-up');
    const t = q.get('token');
    if (q.has('token')) {
      window.history.replaceState(null, '', '/sign-in');
      if (!t || q.getAll('token').length !== 1 || t.length > 4096) {
        setMsg({tone:'err', text:'Request a new password reset link.'});
        return;
      }
      setToken(t);
      setMode('reset');
    }
  }, []);

  function failure(e: { status?: number; message?: string }) {
    setReveal(false);
    const text = e.status === 429 ? 'Too many attempts. Wait a moment before retrying.'
      : mode === 'reset' ? 'Request a new password reset link.'
      : mode === 'sign-in' ? 'Sign-in failed. Check your email and password.'
      : mode === 'sign-up' ? 'Could not create an account. Check your details or try signing in.'
      : 'Could not request a reset. Please try again.';
    setMsg({ tone: 'err', text });
  }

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
        setToken(null);
        setReveal(false);
        setPassword('');
        window.history.replaceState(null, '', '/sign-in');
      }
    } catch {
      setMsg({ tone: 'err', text: 'Could not reach the server. Check your connection and try again.' });
    } finally {
      setBusy(false);
    }
  }

  function switchMode(nextMode: Mode) {
    setPassword(''); setToken(null); setReveal(false); setMsg(null); setMode(nextMode);
  }

  if (session.status === 'loading') return <p role="status">{tr("Checking your session…")}</p>;
  if (session.status === 'signed-in' && mode !== 'reset') {
    return (
      <div className="stack">
        <h1>{tr("You are signed in")}</h1>
        <p>{tr("Signed in as")} <b>{session.user.email || 'your account'}</b>.</p>
        <div className="btn-row">
          <a className="btn btn-accent" href={next}>{tr("Continue")}</a>
          <button type="button" className="btn btn-quiet" onClick={async () => { await endSession(auth); await refreshSession(); }}>{tr("Sign out")}</button>
        </div>
      </div>
    );
  }

  return (
    <form className="stack card" onSubmit={submit} style={{ maxWidth: '28rem' }} aria-labelledby="auth-title">
      <h1 id="auth-title" style={{ fontSize: '1.5rem', margin: 0 }}>{tr(TITLE[mode])}</h1>
      {mode === 'sign-in' || mode === 'sign-up' ? <SocialLogin next={next} disabled={busy} /> : null}
      {mode !== 'reset' ? (
        <label>{tr("Email address")}<br />
          <input type="email" inputMode="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} style={{ width: '100%' }} />
        </label>
      ) : null}
      {mode !== 'forgot' ? (
        <div className="password-field">
          <label htmlFor="account-password">{mode === 'reset' ? tr('New password') : tr('Password')}</label>
          <button type="button" className="rowbtn" aria-controls="account-password" onClick={()=>setReveal(v=>!v)}>{tr(reveal?'Hide password':'Show password')}</button>
          <input id="account-password" type={reveal?'text':'password'} autoComplete={mode === 'sign-in' ? 'current-password' : 'new-password'} required value={password} onChange={(e) => setPassword(e.target.value)} />
        </div>
      ) : null}
      {mode === 'sign-up' ? <p className="muted small" style={{ margin: 0 }}>{tr("Use at least 12 characters.")}</p> : null}
      {msg ? <Notice tone={msg.tone === 'err' ? 'err' : 'ok'} role={msg.tone === 'err' ? 'alert' : 'status'}>{tr(msg.text)}</Notice> : null}
      <div className="btn-row">
        <button type="submit" className="btn btn-accent" disabled={busy || (mode !== 'reset' && !email.trim()) || (mode !== 'forgot' && !password)}>
          {busy ? tr('Working…') : mode === 'sign-in' ? tr('Sign in') : mode === 'sign-up' ? tr('Create account') : mode === 'forgot' ? tr('Send reset link') : tr('Change password')}
        </button>
      </div>
      <div className="row small" style={{ gap: '1rem', flexWrap: 'wrap' }}>
        {mode === 'sign-in' ? (<>
          <button type="button" className="rowbtn" onClick={() => switchMode('sign-up')}>{tr("Create an account")}</button>
          <button type="button" className="rowbtn" onClick={() => switchMode('forgot')}>{tr("Forgot your password?")}</button>
        </>) : <button type="button" className="rowbtn" onClick={() => switchMode('sign-in')}>{tr("Back to sign in")}</button>}
      </div>
    </form>
  );
}

export function SignInScreen() {
  const tr = useText();
  return (
    <BackendProvider>
      <div className="shell">
        <header className="site-header"><Wordmark /><nav aria-label={tr("Main")}><a className="btn btn-small btn-quiet" href="/connect">{tr("Repository access")}</a></nav></header>
        <main id="main" tabIndex={-1} className="auth-wrap">
          <Form />
          <LanguageSelect />
        </main>
      </div>
    </BackendProvider>
  );
}
