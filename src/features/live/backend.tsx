'use client';

import type { AuthClientApi, TwoFactorApi } from '@aws-amplifygen3/auth-js';
import { Icon } from '../ui/Icon.tsx';
import { useText } from '../preferences/Preferences.tsx';
import { browserClient, confirmedUser } from '../../live/auth.ts';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createLiveApi, type DataClient, type LiveApi } from '../../live/api.ts';
import type { SignInProvider } from '../../live/providers.ts';
import { liveConfig } from '../../live/config.ts';
import { Notice, Wordmark } from '../ui/primitives.tsx';

import { capSessionCookies, idleMs, lastActivity, recordActivity } from '../../live/sessionActivity.ts';
import { FirstVisit } from './Tutorial.tsx';

export type AuthError = { message?: string; status?: number; code?: string };
type AuthResult = { data?: unknown; error: AuthError | null };
/** The few auth calls Relay makes. The Amplify auth client satisfies this shape. */
export interface AuthPort {
  listSessions: AuthClientApi['listSessions'];
  revokeSession: AuthClientApi['revokeSession'];
  revokeSessions: AuthClientApi['revokeSessions'];
  resendVerificationEmail: AuthClientApi['resendVerificationEmail'];
  listAccounts(): Promise<{data: {accounts: {providerId: string}[]} | null; error: AuthError | null}>;
  linkAccount(p: {provider: SignInProvider; callbackURL: string}): Promise<{data?: {url:string|null} | null;error:unknown}>;
  getMethods: AuthClientApi['getMethods'];
  twoFactor: Pick<TwoFactorApi, 'enable' | 'verifyTotp' | 'verifyBackupCode' | 'generateBackupCodes' | 'disable'>;
  signIn: { social(p: {provider:SignInProvider;callbackURL:string}): Promise<{data?:{url:string|null};error:unknown}>; email: AuthClientApi['signIn']['email'] };
  signUp: { email(p: { email: string; password: string; name?: string; callbackURL?: string }): Promise<AuthResult> };
  signOut(): Promise<{ error: { message?: string } | null }>;
  $fetch(path: string): Promise<unknown>;
  getSession(): Promise<{ data: { session: { user?: { id?: string; email?: string | null } } | null }; error: { message?: string } | null }>;
  requestPasswordReset(p: { email: string; redirectTo?: string }): Promise<AuthResult>;
  resetPassword(p: { token: string; newPassword: string }): Promise<AuthResult>;
}

export type SessionState = { status: 'loading' | 'unavailable' } | { status: 'signed-out' } | { status: 'signed-in'; user: NonNullable<Awaited<ReturnType<typeof confirmedUser>>> };

type Backend = { api: LiveApi; auth: AuthPort; session: SessionState; refreshSession: () => Promise<void> };
const Ctx = createContext<Backend | null>(null);
const sessionChannel = 'relay:session';
const channels = new WeakMap<AuthPort, BroadcastChannel>();

function clearProviderCookies() {
  return fetch('/api/providers', {
    method: 'DELETE', cache: 'no-store', redirect: 'error', keepalive: true, signal: AbortSignal.timeout(5000),
  }).then(response => response.text()).catch(() => undefined);
}

export function useBackend(): Backend {
  const b = useContext(Ctx);
  if (!b) throw new Error('useBackend must be used inside BackendProvider');
  return b;
}

/** Wrap a screen that needs the backend. Shows the honest "not set up" state instead of any sample data. */
export function BackendProvider({ children }: { children: ReactNode }) {
  const config = useMemo(() => liveConfig(), []);
  const built = useMemo(() => {
    if (!config.configured) return null;
    try {
      const client = browserClient(config);
      return { auth: client.auth as unknown as AuthPort, api: createLiveApi(client as unknown as DataClient), error: null as string | null };
    } catch (e) {
      return { auth: null, api: null, error: e instanceof Error ? e.message : 'The backend address is not valid.' };
    }
  }, [config]);
  const [session, setSession] = useState<SessionState>({ status: 'loading' });

  const generation = useRef(0);
  const signedIn = useRef(false);
  const refreshSession = useCallback(async () => {
    const current = ++generation.current;
    if (!built?.auth || !config.configured) return;
    let user;
    let expired = false;
    try {
      user = await confirmedUser(built.auth, () => { expired = true; });
    } catch {
      if (generation.current === current) setSession({ status: 'unavailable' });
      return;
    }
    if (generation.current !== current) return;
    const last = lastActivity();
    const now = Date.now();
    if (user) {
      const previous = Math.max(last, user.signedInAt);
      if (previous && now - previous >= idleMs) {
        setSession({ status: 'loading' });
        await endSession(built.auth).catch(() => undefined);
        if (generation.current !== current) return;
        signedIn.current = false;
        setSession({ status: 'signed-out' });
        return;
      }
      // Opening a page counts. Polls, focus events and background tabs do not.
      if (!signedIn.current || !last || last > now) recordActivity(now);
      capSessionCookies(config.url, idleMs - (now - (lastActivity() || now)));
    }
    if (generation.current !== current) return;
    if (!user && (signedIn.current || last)) {
      // Remove private content now, but let the browser process Set-Cookie before navigating.
      setSession({ status: 'loading' });
      // Leave another tab's new identity alone when just the cached user ID differs.
      if (expired) capSessionCookies(config.url, 0);
      recordActivity(0);
      await clearProviderCookies();
      if (generation.current !== current) return;
    }
    signedIn.current = !!user;
    setSession(user ? { status: 'signed-in', user } : { status: 'signed-out' });
  }, [built, config]);

  useEffect(() => {
    if (session.status !== 'unavailable') return;
    const timer = window.setTimeout(() => void refreshSession(), 10_000);
    return () => window.clearTimeout(timer);
  }, [session, refreshSession]);

  useEffect(() => {
    void refreshSession();
    // Never send a session or account identifier to another tab.
    let channel: BroadcastChannel | undefined;
    try {
      channel = new BroadcastChannel(sessionChannel);
      if (built?.auth) channels.set(built.auth, channel);
      channel.onmessage = (event) => {
        if (event.data === 'password-reset' && signedIn.current) {
          setSession({ status: 'loading' });
          void refreshSession();
          return;
        }
        if (event.data !== 'signed-out') return;
        generation.current += 1;
        signedIn.current = false;
        setSession({ status: 'signed-out' });
      };
    } catch { /* Focus, visibility and heartbeat checks also work without channel support. */ }
    const onActivity = () => {
      if (!signedIn.current || !config.configured) return;
      const now = Date.now();
      const age = now - lastActivity();
      if (age >= idleMs) { void refreshSession(); return; }
      if (age >= 30_000) {
        recordActivity(now);
        capSessionCookies(config.url, idleMs);
      }
    };
    const events = ['pointerdown', 'keydown', 'scroll', 'touchstart'];
    for (const event of events) window.addEventListener(event, onActivity, { passive: true });
    const onFocus = () => void refreshSession();
    const onVisibility = () => { if (document.visibilityState === 'visible') void refreshSession(); };
    const onShow = (event: PageTransitionEvent) => { if (event.persisted) { setSession({ status: 'loading' }); void refreshSession(); } };
    const heartbeat = window.setInterval(() => {
      if (document.visibilityState === 'visible') void refreshSession();
    }, 60_000);
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('online', onFocus);
    window.addEventListener('focus', onFocus);
    window.addEventListener('pageshow', onShow);
    return () => {
      generation.current += 1;
      if (built?.auth) channels.delete(built.auth);
      channel?.close();
      document.removeEventListener('visibilitychange', onVisibility);
      window.clearInterval(heartbeat);
      for (const event of events) window.removeEventListener(event, onActivity);
      window.removeEventListener('online', onFocus);
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('pageshow', onShow);
    };
  }, [refreshSession, built, config]);

  if (!config.configured) return <NotConfigured />;
  if (!built || !built.auth || !built.api) return <NotConfigured />;
  return <Ctx.Provider value={{ api: built.api, auth: built.auth, session, refreshSession }}>{children}</Ctx.Provider>;
}

function NotConfigured() {
  const tr = useText();
  return (
    <div className="shell">
      <header className="site-header"><Wordmark /></header>
      <main id="main" tabIndex={-1} className="walkthrough">
        <h1>{tr("Sign-in is unavailable")}</h1>
        <Notice tone="warn" role="status">{tr("This deployment is missing its account connection. Contact the person who manages Relay.")}</Notice>
        <div className="btn-row"><a className="btn" href="/">{tr("Home")}</a><a className="btn btn-quiet" href="/import">{tr("Check a manifest locally")}</a></div>
      </main>
    </div>
  );
}

export function notifySessionChange(auth: AuthPort, change: 'signed-out' | 'password-reset') {
  try {
    channels.get(auth)?.postMessage(change);
  } catch { /* Other tabs still revalidate on focus and on the heartbeat. */ }
}

export async function endSession(auth: AuthPort, all = false) {
  const clearing = clearProviderCookies();
  try {
    return all ? await auth.revokeSessions() : await auth.signOut();
  } finally {
    // revokeSessions can fail after removing only the in-memory session.
    const config = liveConfig();
    if (config.configured) capSessionCookies(config.url, 0);
    recordActivity(0);
    notifySessionChange(auth, 'signed-out');
    await clearing;
  }
}

export function SignOut() {
  const tr = useText();
  const { auth, refreshSession } = useBackend();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  async function leave() {
    setBusy(true);
    try {
      if (!(await endSession(auth)).error) { window.location.replace('/sign-in'); return; }
    } catch { /* Check whether local credentials are still present. */ }
    await refreshSession();
    setBusy(false);
    setError(true);
  }
  return <>
    <button type="button" className="mini-icon" aria-label={tr("Sign out")} title={tr("Sign out")} disabled={busy} onClick={() => void leave()}><Icon name="exit" /></button>
    {error ? <span role="alert">{tr("Sign-out failed. Please retry.")}</span> : null}
  </>;
}

export function SessionRetry() {
  const tr = useText();
  const { refreshSession } = useBackend();
  return <div className="stack card">
    <p role="status">{tr('Could not check your session. Retrying automatically…')}</p>
    <button type="button" className="btn" onClick={() => void refreshSession()}>{tr('Try again')}</button>
  </div>;
}

/** Renders `children(user)` for a signed-in person, otherwise sends them to sign in. */
export function RequireSession({ children, next }: { children: (user: { id: string; email: string }) => ReactNode; next: string }) {
  const tr = useText();
  const { session, api } = useBackend();
  useEffect(() => {
    if (session.status !== 'signed-out') return;
    // Pass through the join screen, never its private invitation fragment.
    const destination = next === '/app' && location.hash === '#join' ? '/app#join' : next;
    const query = new URLSearchParams({ next: destination });
    if (new URLSearchParams(location.search).has('error')) query.set('error', 'failed');
    window.location.replace('/sign-in?' + query);
  }, [session.status, next]);
  if (session.status === 'signed-in') return <FirstVisit api={api} key={session.user.id} userId={session.user.id}>{children(session.user)}</FirstVisit>;
  return (
    <div className="shell"><main id="main" tabIndex={-1}>{session.status === 'unavailable' ? <SessionRetry /> : <p role="status" className="muted">{session.status === 'loading' ? tr('Checking your session…') : tr('Taking you to sign in…')}</p>}</main></div>
  );
}
