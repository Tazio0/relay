'use client';

import { useEffect, useRef, useState } from 'react';
import { Wordmark } from '../ui/primitives.tsx';
import { browserClient, canSaveSession } from '../../live/auth.ts';
import { accountDestination } from '../../live/nav.ts';
import { liveConfig } from '../../live/config.ts';
import { afterSocialLogin, consentUrl, names, signInProviders, type SignInProvider } from '../../live/providers.ts';
import { useText } from '../preferences/Preferences.tsx';
import { TwoFactorSettings } from './TwoFactorSettings.tsx';
import { useBackend, type AuthPort } from './backend.tsx';

// Amplify owns the exchange and navigation. Reuse one promise across React effect replays.
export function SocialReturn() {
  const t = useText();
  const session = useRef<Promise<boolean> | null>(null);
  const [state, setState] = useState<'waiting' | 'failed' | 'continue'>('waiting');
  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    session.current ??= (async () => {
      const config = liveConfig();
      if (!config.configured) return false;
      const { data, error } = await browserClient(config).auth.getSession();
      return !error && !!data?.session;
    })().catch(() => false);
    void session.current.then(ok => {
      if (!active) return;
      // A successful exchange normally navigates immediately. Offer a way forward if it doesn't.
      if (ok) timer = setTimeout(() => setState('continue'), 3000);
      else setState('failed');
    });
    return () => { active = false; clearTimeout(timer); };
  }, []);
  return (
    <div className="shell">
      <header className="site-header"><Wordmark /></header>
      <main id="main" tabIndex={-1} className="auth-wrap">
        {state === 'failed' ? (
          <p role="alert">{t('Sign-in did not finish.')} <a href="/sign-in">{t('Back to sign in')}</a></p>
        ) : state === 'continue' ? (
          <a className="btn btn-accent" href="/app">{t('Continue')}</a>
        ) : (
          <h1 id="auth-title"><span role="status">{t('Finishing sign-in…')}</span></h1>
        )}
      </main>
    </div>
  );
}

// Amplify may return an empty accounts array alongside a lookup error.
export async function linkedProviders(auth: AuthPort) {
  const result = await auth.listAccounts().catch(() => null);
  if (!result?.data || result.error) return null;
  return result.data.accounts.map(account => account.providerId);
}

// A failed methods request cannot tell us whether the server has registered a provider.
export function useMethods(withAccounts: boolean, activeScreen = true) {
  const { auth } = useBackend();
  const [attempt, setAttempt] = useState(0);
  const [methods, setMethods] = useState<{ enabled: SignInProvider[]; linked: string[]; verifyEmail: boolean; reset: boolean; totp: boolean } | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  useEffect(() => {
    if (!activeScreen) return;
    let active = true;
    void (async () => {
      const data = (await auth.getMethods()).data;
      if (!active) return;
      if (!data) throw new Error('methods');
      const entries = data.social;
      const enabled = signInProviders.filter(p => entries.some(item => item.id === p));
      let linked: string[] = [];
      const totp = data.twoFactor?.totp === true;
      if (withAccounts && (totp || enabled.length)) {
        const accounts = await linkedProviders(auth);
        if (!accounts) throw new Error('accounts');
        linked = accounts;
      }
      if (active) setMethods({
        enabled, linked, totp, verifyEmail: data.emailAndPassword?.requireEmailVerification === true,
        reset: data.emailAndPassword?.passwordReset !== false,
      });
    })().catch(() => { if (active) setUnavailable(true); });
    return () => { active = false; };
  }, [auth, attempt, withAccounts, activeScreen]);
  function retry() {
    setUnavailable(false);
    setAttempt(previous => previous + 1);
  }
  return { methods, unavailable, retry };
}

function MethodsRetry({ retry }: { retry: () => void }) {
  const t = useText();
  return <div className="notice err" role="alert">
    {t('Could not load sign-in methods.')} <button type="button" className="btn btn-small" onClick={retry}>{t('Try again')}</button>
  </div>;
}

export function SocialLogin({ next, busy, setBusy, options }: {
  next: string;
  busy: boolean;
  setBusy: (value: boolean) => void;
  options: ReturnType<typeof useMethods>;
}) {
  const { auth } = useBackend();
  const t = useText();
  const { methods, unavailable, retry } = options;
  const enabled = methods?.enabled;
  const [pending, setPending] = useState<SignInProvider | null>(null);
  const [failed, setFailed] = useState('');
  async function login(provider: SignInProvider) {
    if (busy) return;
    if (!canSaveSession()) { setFailed('Allow cookies for Relay and try again.'); return; }
    setFailed(''); setPending(provider); setBusy(true);
    try {
      const callbackURL = window.location.origin + afterSocialLogin(provider, next);
      const result = await auth.signIn.social({ provider, callbackURL });
      const url = consentUrl(provider, result.data?.url);
      if (url && !result.error) { window.location.assign(url); return; }
    } catch { /* Never show the OAuth response to the browser. */ }
    setPending(null); setBusy(false); setFailed('Unable to start sign-in. Try again or use email.');
  }
  if (unavailable) return <MethodsRetry retry={retry} />;
  if (!enabled?.length) return null;
  return <div className="social">
    {enabled.map(p => <button type="button" className="btn btn-quiet" key={p} disabled={busy}
      onClick={() => void login(p)}>
      <ProviderMark provider={p} />
      {t(pending === p ? 'Connecting…' : 'Continue with ' + names[p])}
    </button>)}
    {failed && <p className="notice err" role="alert">{t(failed)}</p>}
    <div className="separator">{t('or use email')}</div>
  </div>;
}

export function ProviderMark({provider = 'github'}: {provider?: SignInProvider}) {
  if (provider === 'google') return <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24">
    <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.76h3.56c2.08-1.92 3.28-4.74 3.28-8.09Z"/>
    <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.56-2.76c-.99.66-2.25 1.05-3.72 1.05a6.61 6.61 0 0 1-6.17-4.56H2.16v2.84A11 11 0 0 0 12 23Z"/>
    <path fill="#FBBC05" d="M5.83 14.07a6.6 6.6 0 0 1 0-4.14V7.09H2.16a11 11 0 0 0 0 9.82Z"/>
    <path fill="#EA4335" d="M12 5.37c1.62 0 3.07.56 4.21 1.65l3.15-3.15A10.57 10.57 0 0 0 12 1a11 11 0 0 0-9.84 6.09l3.67 2.84A6.61 6.61 0 0 1 12 5.37Z"/>
  </svg>;
  if (provider === 'linkedin') return <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24">
    <rect width="24" height="24" rx="2" fill="#0A66C2"/>
    <circle cx="5.4" cy="5.4" r="2" fill="white"/>
    <path fill="white" d="M3.6 9h3.6v11.4H3.6zM9.5 9h3.4v1.56h.05a3.76 3.76 0 0 1 3.38-1.86c3.6 0 4.27 2.37 4.27 5.45v6.25h-3.55v-5.54c0-1.32-.03-3.03-1.85-3.03-1.85 0-2.14 1.44-2.14 2.93v5.64H9.5z"/>
  </svg>;
  return <svg aria-hidden="true" width="21" height="21" viewBox="0 0 24 24" fill="currentColor"><path d="M12 .8a11.5 11.5 0 0 0-3.64 22.4c.58.1.79-.25.79-.55v-2.14c-3.22.7-3.9-1.37-3.9-1.37-.52-1.33-1.28-1.68-1.28-1.68-1.04-.72.08-.7.08-.7 1.15.08 1.76 1.19 1.76 1.19 1.03 1.76 2.69 1.25 3.35.95.1-.74.4-1.25.73-1.54-2.56-.3-5.26-1.28-5.26-5.7 0-1.27.45-2.3 1.19-3.12-.12-.3-.51-1.48.11-3.08 0 0 .97-.31 3.17 1.18a11 11 0 0 1 5.78 0c2.2-1.5 3.16-1.18 3.16-1.18.63 1.6.24 2.78.12 3.08.74.82 1.19 1.85 1.19 3.12 0 4.43-2.7 5.4-5.28 5.69.42.36.79 1.06.79 2.14v3.16c0 .31.21.66.8.55A11.5 11.5 0 0 0 12 .8Z"/></svg>;
}

export function LoginMethods() {
  const { auth, session } = useBackend();
  const t = useText();
  const { methods, unavailable, retry } = useMethods(true);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(false);
  async function link(provider: SignInProvider) {
    setPending(true);
    setError(false);
    try {
      const callbackURL = location.origin + accountDestination(location.pathname + location.search);
      const response = await auth.linkAccount({ provider, callbackURL });
      const url = consentUrl(provider, response.data?.url);
      if (!response.error && url) { location.assign(url); return; }
    } catch { /* Do not display details of the provider error. */ }
    setPending(false);
    setError(true);
  }
  if (unavailable) return <section className="stack card"><h2>{t('Sign-in methods')}</h2><MethodsRetry retry={retry} /></section>;
  if (!methods) return null;
  const { enabled: available, linked } = methods;
  const verified = session.status === 'signed-in' && session.user.emailVerified;
  return <>
    {available.length > 0 && <section className="stack card">
      <h2>{t('Sign-in methods')}</h2>
      <p className="muted">{t('Add another way to sign in to this account. Repository access is separate.')}</p>
      <div className="btn-row">{available.map(p => <button type="button" className="btn btn-quiet" key={p}
        disabled={!verified || pending || linked.includes(p)} onClick={() => void link(p)}>
        <ProviderMark provider={p} />{names[p]} · {t(linked.includes(p) ? 'Linked' : 'Link account')}
      </button>)}</div>
      {error && <p role="alert">{t('Unable to link this account. Please try again.')}</p>}
    </section>}
    {verified && methods.totp && <TwoFactorSettings reset={methods.reset} hasPassword={linked.includes('credential')} />}
  </>;
}
