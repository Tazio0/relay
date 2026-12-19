'use client';

import { useEffect, useState } from 'react';
import { createClient } from '@aws-amplifygen3/backend-client-js';
import { liveConfig } from '../../live/config.ts';
import { afterSocialLogin, consentUrl, names, signInProviders, type Provider } from '../../live/providers.ts';
import { useText } from '../preferences/Preferences.tsx';
import { useBackend } from './backend.tsx';

// Cross-origin Amplify sign-ins land on / before the SDK exchanges its one-time code
// and navigates to the original callback. Do not create a second SDK client on that page.
let returning = false;
export function SocialReturn() {
  const [problem, setProblem] = useState(false);
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    if (!q.has('amplifygen3_resume') && !q.has('amplifygen3_code')) return;
    if (returning) return;
    returning = true;
    const config = liveConfig();
    if (!config.configured) { setProblem(true); return; }
    const client = createClient(config.url, config.key, { auth: { sessionStore: 'cookie' } });
    void client.auth.getSession().then(result => { if (!result.data?.session) setProblem(true); }).catch(() => setProblem(true));
  }, []);
  return problem ? <p role="alert">Sign-in did not finish. <a href="/sign-in">Return to sign in</a></p> : null;
}

// A failed methods request cannot tell us whether the server has registered a provider.
function useMethods(withAccounts: boolean) {
  const { auth } = useBackend();
  const [attempt, setAttempt] = useState(0);
  const [methods, setMethods] = useState<{ enabled: Provider[]; linked: string[] } | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  useEffect(() => {
    let active = true;
    void (async () => {
      const data = (await auth.getMethods?.())?.data;
      if (!active) return;
      if (!data) throw new Error('methods');
      const entries = [...data.social, ...data.oauth];
      const enabled = signInProviders.filter(p => entries.some(item => item.id === p));
      let linked: string[] = [];
      if (withAccounts && enabled.length) {
        const result = await auth.listAccounts();
        if (!result.data) throw new Error('accounts');
        linked = result.data.accounts.map(account => account.providerId);
      }
      if (active) setMethods({ enabled, linked });
    })().catch(() => { if (active) setUnavailable(true); });
    return () => { active = false; };
  }, [auth, attempt, withAccounts]);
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

export function SocialLogin({ next, disabled }: { next: string; disabled: boolean }) {
  const { auth } = useBackend();
  const t = useText();
  const { methods, unavailable, retry } = useMethods(false);
  const enabled = methods?.enabled;
  const [pending, setPending] = useState<Provider | null>(null);
  const [failed, setFailed] = useState(false);
  async function login(provider: Provider) {
    setFailed(false); setPending(provider);
    try {
      const callbackURL = window.location.origin + afterSocialLogin(provider, next);
      const result = await auth.signIn.social({ provider, callbackURL });
      const url = consentUrl(provider, result.data?.url);
      if (url && !result.error) { window.location.assign(url); return; }
    } catch { /* Never show the OAuth response to the browser. */ }
    setPending(null); setFailed(true);
  }
  return <div className="social">
    {signInProviders.map(p => <button type="button" className="btn btn-quiet" key={p} disabled={disabled || !!pending || !enabled?.includes(p)}
      onClick={() => void login(p)}>
      <ProviderMark provider={p} />
      {t(pending === p ? 'Connecting…' : 'Continue with ' + names[p])}
    </button>)}
    {unavailable && <MethodsRetry retry={retry} />}
    {enabled && signInProviders.some(p => !enabled.includes(p)) && <small className="muted">{signInProviders.filter(p=>!enabled.includes(p)).map(p=>names[p]).join(' / ')} · {t('Sign-in unavailable on this server')}</small>}
    {failed && <p className="notice err" role="alert">{t('Unable to start sign-in. Try again or use email.')}</p>}
    <div className="separator">{t('or use email')}</div>
  </div>;
}

export function ProviderMark({ provider }: {provider: Provider}) {
  return provider === 'gitlab'
    ? <svg aria-hidden="true" width="21" height="21" viewBox="0 0 24 24"><path d="M12 22 1 13 4.5 2 8 10h8l3.5-8L23 13Z" fill="#fc6d26"/><path fill="#e24329" d="M8 10h8l-4 12Z"/><path fill="#fca326" d="m1 13 7-3 4 12zm22 0-7-3-4 12z"/></svg>
    : <svg aria-hidden="true" width="21" height="21" viewBox="0 0 24 24" fill="currentColor"><path d="M12 .8a11.5 11.5 0 0 0-3.64 22.4c.58.1.79-.25.79-.55v-2.14c-3.22.7-3.9-1.37-3.9-1.37-.52-1.33-1.28-1.68-1.28-1.68-1.04-.72.08-.7.08-.7 1.15.08 1.76 1.19 1.76 1.19 1.03 1.76 2.69 1.25 3.35.95.1-.74.4-1.25.73-1.54-2.56-.3-5.26-1.28-5.26-5.7 0-1.27.45-2.3 1.19-3.12-.12-.3-.51-1.48.11-3.08 0 0 .97-.31 3.17 1.18a11 11 0 0 1 5.78 0c2.2-1.5 3.16-1.18 3.16-1.18.63 1.6.24 2.78.12 3.08.74.82 1.19 1.85 1.19 3.12 0 4.43-2.7 5.4-5.28 5.69.42.36.79 1.06.79 2.14v3.16c0 .31.21.66.8.55A11.5 11.5 0 0 0 12 .8Z"/></svg>;
}

export function LoginMethods() {
  const { auth } = useBackend();
  const t = useText();
  const { methods, unavailable, retry } = useMethods(true);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(false);
  async function link(provider: Provider) {
    setPending(true);
    setError(false);
    try {
      const response = await auth.linkAccount({provider, callbackURL: location.href});
      const url = consentUrl(provider, response.data?.url);
      if (!response.error && url) { location.assign(url); return; }
    } catch { /* Do not display details of the provider error. */ }
    setPending(false);
    setError(true);
  }
  if (unavailable) return <section className="stack card"><h2>{t('Sign-in methods')}</h2><MethodsRetry retry={retry} /></section>;
  if (!methods?.enabled.length) return null;
  const { enabled: available, linked } = methods;
  return <section className="stack card">
    <h2>{t('Sign-in methods')}</h2>
    <p className="muted">{t('Add another way to sign in to this account. Repository access is separate.')}</p>
    <div className="btn-row">{available.map(p => <button type="button" className="btn btn-quiet" key={p}
      disabled={pending || linked.includes(p)} onClick={() => void link(p)}>
      <ProviderMark provider={p}/>{names[p]} · {t(linked.includes(p) ? 'Linked' : 'Link account')}
    </button>)}</div>
    {error && <p role="alert">{t('Unable to link this account. Please try again.')}</p>}
  </section>;
}
