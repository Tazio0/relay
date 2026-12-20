'use client';

import { LanguageSelect, useText } from '../preferences/Preferences.tsx';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { accountDestination } from '../../live/nav.ts';
import { Notice, Wordmark } from '../ui/primitives.tsx';
import { linkedProviders, ProviderMark, SocialLogin, useMethods } from './SocialLogin.tsx';
import { SecondStep } from './SecondStep.tsx';
import { allowAttempt, compromised } from '../../live/accountSafety.ts';
import { canSaveSession } from '../../live/auth.ts';
import { BackendProvider, SessionRetry, endSession, notifySessionChange, useBackend, type AuthError } from './backend.tsx';

const duplicateEmail = 'Could not create an account. Sign in or reset your password if you already have one.';
const wrongCredentials = 'Sign-in failed. Check your email and password.';
const passwordHint = 'Use 12 to 128 characters.';
type Mode = 'sign-in' | 'sign-up' | 'forgot' | 'reset';
const TITLE: Record<Mode, string> = { 'sign-in': 'Sign in', 'sign-up': 'Create an account', forgot: 'Reset your password', reset: 'Choose a new password' };

function Form() {
  const tr = useText();
  const { auth, session, refreshSession } = useBackend();
  const [mode, setMode] = useState<Mode>('sign-in');
  const [email, setEmail] = useState('');
  const failures = useRef(0);
  const [reveal, setReveal] = useState(false);
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: 'err' | 'ok'; text: string } | null>(null);
  const [next, setNext] = useState('/app');
  const [githubUser, setGithubUser] = useState<string | null>(null);
  const [challenge, setChallenge] = useState<{ authenticator: boolean } | null>(null);
  const [token, setToken] = useState<string | null>(null);

  const credentials = !challenge && (mode === 'sign-in' || mode === 'sign-up');
  const newPassword = mode === 'sign-up' || mode === 'reset';
  const options = useMethods(false, (credentials || mode === 'forgot') && session.status === 'signed-out');

  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    if (q.get('logout') === 'unconfirmed') setMsg({ tone: 'err', text: 'Signed out here. Sign in again to check your other devices.' });
    if (q.get('consent') === 'failed') setMsg({ tone: 'err', text: 'Sign in again to grant repository access.' });
    setNext(q.getAll('next').length === 1 ? accountDestination(q.get('next')) : '/app');
    if (q.get('mode') === 'sign-up') setMode('sign-up');
    if (q.get('mode') === 'forgot') setMode('forgot');
    if (q.get('error')?.toLowerCase() === 'invalid_token') {
      setMode('forgot');
      setMsg({tone:'err', text:'Request a new password reset link.'});
    } else if (q.has('error')) setMsg({ tone: 'err', text: 'Sign-in did not finish.' });
    const t = q.get('token');
    if (q.has('token')) {
      window.history.replaceState(null, '', '/sign-in');
      if (!t || q.getAll('token').length !== 1 || t.length > 4096) {
        setMode('forgot');
        setMsg({tone:'err', text:'Request a new password reset link.'});
        return;
      }
      setToken(t);
      setMode('reset');
    }
  }, []);

  const redirect = session.status === 'signed-in' && mode !== 'reset' &&
    githubUser !== session.user.id && !busy && !challenge;
  useEffect(() => {
    if (redirect) window.location.replace(next);
  }, [redirect, next]);

  function switchMode(nextMode: Mode) {
    setChallenge(null); setPassword(''); setToken(null); setReveal(false); setMsg(null); setMode(nextMode);
    const query = new URLSearchParams();
    if (next !== '/app') query.set('next', next);
    if (nextMode !== 'sign-in') query.set('mode', nextMode);
    window.history.replaceState(window.history.state, '', '/sign-in' + (query.size ? '?' + query : ''));
  }

  function separateAccount() {
    setEmail('');
    setGithubUser(null);
    switchMode('sign-up');
    setMsg({tone:'ok', text:'Use a different email address to keep this account separate.'});
  }

  async function leaveAccount(separate: boolean) {
    if (busy) return;
    setBusy(true);
    setMsg(null);
    try {
      if ((await endSession(auth)).error) throw new Error('sign-out');
      if (separate) separateAccount();
      else { setEmail(''); setGithubUser(null); switchMode('sign-in'); }
      await refreshSession();
    } catch {
      setMsg({tone:'err', text:'Sign-out failed. Please retry.'});
    } finally {
      setBusy(false);
    }
  }

  function failure(e: AuthError) {
    setReveal(false);
    const code = e.code?.toLowerCase();
    if (mode === 'sign-up' && (code === 'email_exists' || code === 'user_already_exists' ||
        code === 'user_already_exists_use_another_email')) {
      switchMode('sign-in');
      setMsg({ tone: 'err', text: duplicateEmail });
      return;
    }
    if (mode === 'reset' && (code === 'invalid_token' || code === 'token_expired')) {
      switchMode('forgot');
      setMsg({tone:'err', text:'Request a new password reset link.'});
      return;
    }
    const text = e.status === 429 ? 'Too many attempts. Wait a moment before retrying.'
      : e.status === 0 || (e.status ?? 0) >= 500 ? 'Could not reach the server. Check your connection and try again.'
      : code === 'email_not_verified' || code === 'email_not_confirmed' ? 'Check your email for a verification link, then sign in.'
      : code === 'invalid_email' || code === 'email_address_invalid' ? 'Enter a valid email address.'
      : code === 'token_mode_unsupported' ? 'Your session could not be saved. Allow cookies and try again.'
      : mode === 'reset' ? 'Request a new password reset link.'
      : mode === 'sign-in' ? wrongCredentials
      : mode === 'sign-up' ? 'Could not create an account. Check your details or try signing in.'
      : 'Could not request a reset. Please try again.';
    setMsg({ tone: 'err', text });
  }

  async function finishCredentials(verify?: boolean, verifiedId?: string) {
    // A successful registration and saving a usable session are separate steps.
    // Never submit another registration or promise an email on a session failure.
    const active = await auth.getSession().catch(() => null);
    if (!active || active.error || !active.data.session?.user?.id ||
        (verifiedId && active.data.session.user.id !== verifiedId)) {
      switchMode('sign-in');
      setMsg(verify && active && !active.error
        ? { tone: 'ok', text: 'Check your email for a verification link, then sign in.' }
        : { tone: 'err', text: 'Your session could not be saved. Allow cookies and try again.' });
      return;
    }
    setChallenge(null);
    if (mode === 'sign-in') {
      // Only inspect the authenticated user's own methods. An address alone
      // must never be enough to discover a GitHub link.
      setPassword('');
      const accounts = await linkedProviders(auth);
      if (!accounts || accounts.includes('github')) {
        setGithubUser(accounts ? active.data.session.user.id : null);
        await refreshSession();
        return;
      }
    }
    window.location.replace(next);
  }

  async function submit(ev: FormEvent<HTMLFormElement>) {
    ev.preventDefault();
    if (busy) return;
    // Read the submitted values too, since password managers can fill without a change event.
    const fields = new FormData(ev.currentTarget);
    const address = String(fields.get('email') ?? '').trim();
    const secret = String(fields.get('password') ?? '');
    if (mode !== 'reset') setEmail(address);
    setReveal(false);
    if (newPassword && (secret.length < 12 || secret.length > 128)) {
      setMsg({ tone: 'err', text: passwordHint });
      document.getElementById('account-password')?.focus();
      return;
    }
    if (credentials && !canSaveSession()) {
      setMsg({ tone: 'err', text: 'Allow cookies for Relay and try again.' });
      return;
    }
    setBusy(true);
    setMsg(null);
    const back = new URL('/sign-in', window.location.origin);
    if (next !== '/app') back.searchParams.set('next', next);
    try {
      if (newPassword && await compromised(secret)) {
        setMsg({ tone: 'err', text: 'Choose a different password. This one is common or has appeared in a data breach.' });
        return;
      }
      if (mode !== 'reset' && !await allowAttempt(mode === 'sign-up' ? 'registration' : mode === 'sign-in' ? 'login' : 'reset', address)) {
        return failure({ status: 429 });
      }
      if (credentials) {
        const account = { email: address, password: secret };
        const verify = mode === 'sign-up' && options.methods?.verifyEmail;
        if (mode === 'sign-in') {
          const result = await auth.signIn.email(account);
          if (result.error) {
            if (result.error.status === 401 || result.error.code === 'INVALID_EMAIL_OR_PASSWORD') {
              const delay = Math.min(8000, 500 * 2 ** failures.current++);
              await new Promise(resolve => window.setTimeout(resolve, delay));
            }
            return failure(result.error);
          }
          failures.current = 0;
          if (result.data?.twoFactorRedirect) {
            setPassword('');
            const methods = result.data.twoFactorMethods;
            setChallenge({ authenticator: !methods?.length || methods.includes('totp') });
            return;
          }
        } else {
          const result = await auth.signUp.email(verify ? { ...account, callbackURL: back.href } : account);
          if (result.error) return failure(result.error);
        }
        await finishCredentials(verify);
      } else if (mode === 'forgot') {
        if (options.methods?.reset === false) {
          setMsg({ tone: 'err', text: 'Password reset emails are unavailable on this deployment.' });
          return;
        }
        const r = await auth.requestPasswordReset({ email: address, redirectTo: back.href });
        if (r.error && !['USER_NOT_FOUND', 'EMAIL_NOT_FOUND'].includes(r.error.code?.toUpperCase() ?? '')) return failure(r.error);
        setMsg({ tone: 'ok', text: 'If an account exists for that address, a reset link is on its way.' });
      } else {
        const r = await auth.resetPassword({ token: token ?? '', newPassword: secret });
        if (r.error) return failure(r.error);
        notifySessionChange(auth, 'password-reset');
        switchMode('sign-in');
        await refreshSession();
        setMsg({ tone: 'ok', text: 'Your password was changed. Sign in with the new one.' });
      }
    } catch {
      failure({ status: 0 });
    } finally {
      setBusy(false);
    }
  }

  if (session.status === 'unavailable') return <SessionRetry />;
  if (redirect || session.status === 'loading') return <p role="status">{tr("Checking your session…")}</p>;
  if (session.status === 'signed-in' && mode !== 'reset') {
    const linked = githubUser === session.user.id;
    return (
      <div className="stack card account-choice">
        <h1 id="auth-title">{tr(linked ? 'Use your GitHub-linked account?' : 'You are signed in')}</h1>
        <p>{tr("Signed in as")} <b>{session.user.email || 'your account'}</b>.</p>
        <p className="muted small">{tr('A separate account needs a different email. Your current account and workspaces will stay as they are.')}</p>
        <button type="button" className="btn btn-accent" disabled={busy} onClick={() => window.location.replace(next)}>
          {linked && <ProviderMark />}{tr(linked ? 'Continue with linked account' : 'Continue')}
        </button>
        <button type="button" className="btn btn-quiet" disabled={busy} onClick={() => void leaveAccount(true)}>
          {tr('Create a separate account')}
        </button>
        <button type="button" className="rowbtn" disabled={busy} onClick={() => void leaveAccount(false)}>{tr("Sign out")}</button>
        {msg?.tone === 'err' && <Notice tone="err" role="alert">{tr(msg.text)}</Notice>}
      </div>
    );
  }

  if (challenge) return <SecondStep authenticator={challenge.authenticator}
    onBack={expired => {
      switchMode('sign-in');
      if (expired) setMsg({ tone: 'err', text: 'Verification expired. Sign in again.' });
    }}
    onVerified={id => finishCredentials(false, id)} />;

  const suggestAccount = mode === 'sign-in' && (msg?.text === duplicateEmail || msg?.text === wrongCredentials);
  return (
    <form className="stack card" onSubmit={submit} style={{ maxWidth: '28rem' }} aria-labelledby="auth-title">
      <h1 id="auth-title" style={{ fontSize: '1.5rem', margin: 0 }}>{tr(TITLE[mode])}</h1>
      {suggestAccount && options.methods?.enabled.includes('github') && (
        <p className="muted small">{tr('Used GitHub before? Continue with GitHub or use a different email for a separate account.')}</p>
      )}
      {credentials && <SocialLogin next={next} busy={busy} setBusy={setBusy} options={options} />}
      {mode !== 'reset' ? (
        <label>{tr("Email address")}<br />
          <input type="email" name="email" inputMode="email" autoComplete="email" autoCapitalize="none"
            spellCheck={false} required readOnly={busy} value={email}
            onChange={(e) => { setEmail(e.target.value); setMsg(null); }} />
        </label>
      ) : null}
      {mode !== 'forgot' ? (
        <div className="password-field">
          <label htmlFor="account-password">{mode === 'reset' ? tr('New password') : tr('Password')}</label>
          <button type="button" className="rowbtn" disabled={busy} aria-controls="account-password" onClick={()=>setReveal(v=>!v)}>{tr(reveal?'Hide password':'Show password')}</button>
          <input id="account-password" name="password" type={reveal ? 'text' : 'password'}
            autoComplete={mode === 'sign-in' ? 'current-password' : 'new-password'}
            aria-describedby={newPassword ? 'password-hint' : undefined}
            aria-invalid={msg?.text === passwordHint || undefined} required readOnly={busy} value={password}
            onChange={(e) => { setPassword(e.target.value); setMsg(null); }} />
        </div>
      ) : null}
      {newPassword && <p id="password-hint" className={msg?.text === passwordHint ? 'notice err' : 'muted small'}
        role={msg?.text === passwordHint ? 'alert' : undefined}>{tr(passwordHint)}</p>}
      {msg && msg.text !== passwordHint ? <Notice tone={msg.tone === 'err' ? 'err' : 'ok'} role={msg.tone === 'err' ? 'alert' : 'status'}>{tr(msg.text)}</Notice> : null}
      {mode === 'forgot' && msg?.tone === 'ok' && <p className="muted small">
        {tr('Check your spam folder. Reset links expire in an hour. Wait a minute before requesting another link.')}
      </p>}
      <div className="btn-row">
        <button type="submit" className="btn btn-accent" disabled={busy}>
          {busy ? tr('Working…') : mode === 'sign-in' ? tr('Sign in') : mode === 'sign-up' ? tr('Create account') : mode === 'forgot' ? tr('Send reset link') : tr('Change password')}
        </button>
      </div>
      <div className="row small" style={{ gap: '1rem', flexWrap: 'wrap' }}>
        {mode === 'sign-in' ? (<>
          <button type="button" className="rowbtn" disabled={busy} onClick={suggestAccount ? separateAccount : () => switchMode('sign-up')}>{tr(suggestAccount ? 'Create a separate account' : 'Create an account')}</button>
          <button type="button" className="rowbtn" disabled={busy} onClick={() => switchMode('forgot')}>{tr("Forgot your password?")}</button>
        </>) : <button type="button" className="rowbtn" disabled={busy} onClick={() => switchMode('sign-in')}>{tr("Back to sign in")}</button>}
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
