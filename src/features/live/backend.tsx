'use client';

import { createClient } from '@aws-amplifygen3/backend-client-js';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { createLiveApi, type DataClient, type LiveApi } from '../../live/api.ts';
import { liveConfig } from '../../live/config.ts';
import { Notice, Wordmark } from '../ui/primitives.tsx';

type AuthResult = { data?: unknown; error: { message?: string; status?: number } | null };
/** The few auth calls Relay makes. The Amplify auth client satisfies this shape. */
export interface AuthPort {
  signIn: { email(p: { email: string; password: string }): Promise<AuthResult> };
  signUp: { email(p: { email: string; password: string; name?: string }): Promise<AuthResult> };
  signOut(): Promise<{ error: { message?: string } | null }>;
  getSession(): Promise<{ data: { session: { user?: { id?: string; email?: string | null } } | null }; error: { message?: string } | null }>;
  requestPasswordReset(p: { email: string; redirectTo?: string }): Promise<AuthResult>;
  resetPassword(p: { token: string; newPassword: string }): Promise<AuthResult>;
}

export type SessionState = { status: 'loading' } | { status: 'signed-out' } | { status: 'signed-in'; user: { id: string; email: string } };

type Backend = { api: LiveApi; auth: AuthPort; session: SessionState; refreshSession: () => Promise<void> };
const Ctx = createContext<Backend | null>(null);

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
      // 'cookie' keeps the session where the server routes can verify it (the GitHub connection uses it).
      const client = createClient(config.url, config.key, { auth: { sessionStore: 'cookie' } });
      return { auth: client.auth as unknown as AuthPort, api: createLiveApi(client as unknown as DataClient), error: null as string | null };
    } catch (e) {
      return { auth: null, api: null, error: e instanceof Error ? e.message : 'The backend address is not valid.' };
    }
  }, [config]);
  const [session, setSession] = useState<SessionState>({ status: 'loading' });

  const refreshSession = useCallback(async () => {
    if (!built?.auth) return;
    try {
      const { data } = await built.auth.getSession();
      const u = data.session?.user;
      setSession(u?.id ? { status: 'signed-in', user: { id: u.id, email: u.email ?? '' } } : { status: 'signed-out' });
    } catch {
      setSession({ status: 'signed-out' });
    }
  }, [built]);

  useEffect(() => {
    void refreshSession();
    const onFocus = () => void refreshSession();
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [refreshSession]);

  if (!config.configured) return <NotConfigured missing={config.missing} />;
  if (!built || !built.auth || !built.api) return <NotConfigured missing={[]} problem={built?.error ?? 'The backend address is not valid.'} />;
  return <Ctx.Provider value={{ api: built.api, auth: built.auth, session, refreshSession }}>{children}</Ctx.Provider>;
}

export function NotConfigured({ missing, problem }: { missing: string[]; problem?: string }) {
  return (
    <div className="shell">
      <header className="site-header"><Wordmark /><nav aria-label="Main"><a className="btn btn-small btn-quiet" href="/demo">Try the demo</a></nav></header>
      <main id="main" tabIndex={-1} className="stack">
        <h1>Accounts are not set up in this deployment</h1>
        <Notice tone="warn" role="status">
          This deployment has no Amplify backend connected{problem ? `: ${problem}` : missing.length ? `, so ${missing.join(' and ')} ${missing.length === 1 ? 'is' : 'are'} not set` : ''}. Relay does not show sample data in place of your own, so signing in and workspaces are unavailable here. The demo needs no account.
        </Notice>
        <p className="muted">Whoever deploys this app: create the Amplify app with a backend, then set the two variables named in <span className="mono">.env.example</span>. The steps are in the README.</p>
        <div className="btn-row"><a className="btn btn-accent" href="/demo">Try the demo</a><a className="btn btn-quiet" href="/import">Try a manifest</a></div>
      </main>
    </div>
  );
}

/** Renders `children(user)` for a signed-in person, otherwise sends them to sign in. */
export function RequireSession({ children, next }: { children: (user: { id: string; email: string }) => ReactNode; next: string }) {
  const { session } = useBackend();
  useEffect(() => {
    if (session.status === 'signed-out') window.location.replace(`/sign-in?next=${encodeURIComponent(next)}`);
  }, [session.status, next]);
  if (session.status === 'signed-in') return <>{children(session.user)}</>;
  return (
    <div className="shell"><main id="main" tabIndex={-1}><p role="status" className="muted">{session.status === 'loading' ? 'Checking your session…' : 'Taking you to sign in…'}</p></main></div>
  );
}
