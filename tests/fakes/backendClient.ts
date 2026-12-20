// TEST-ONLY. Stands in for @aws-amplifygen3/backend-client-js in the browser build that the emulated-backend
// end-to-end run uses (see playwright.live.config.ts and next.config.ts). It has the call shapes Relay uses and
// sends them to tests/fakes/bridge.ts, which runs them against the real schema as the signed-in person.
// It is NOT the Amplify SDK: it proves nothing about the SDK's wire format, token handling or the deployed service.

import type { DataClient, Query } from '../../src/live/api.ts';

type Row = Record<string, unknown>;
type Step = { name: 'eq' | 'in' | 'order' | 'limit' | 'range' | 'select'; args: unknown[] };
type Reply = { data: unknown; error: { message: string; code?: string; status?: number } | null };

const TOKEN_KEY = 'relay.fake.session';
const read = (): string | null => {
  try { return window.localStorage.getItem(TOKEN_KEY); } catch { return null; }
};
const write = (t: string | null): void => {
  try { if (t) window.localStorage.setItem(TOKEN_KEY, t); else window.localStorage.removeItem(TOKEN_KEY); } catch { /* storage blocked */ }
};

export function createClient(url: string, _publishableKey: string, _options?: unknown) {
  const base = url.replace(/\/+$/, '');
  const post = async (path: string, body: unknown): Promise<Reply> => {
    const t = read();
    const res = await fetch(`${base}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', ...(t ? { authorization: `Bearer ${t}` } : {}) }, body: JSON.stringify(body) });
    return (await res.json()) as Reply;
  };

  const credential = async (path: string, body: unknown) => {
    const r = await post(path, body);
    const token = (r.data as { token?: string } | null)?.token;
    if (token) write(token);
    return { data: r.data ?? null, error: r.error ?? null };
  };

  const auth = {
    twoFactor: {
      enable: (p: unknown) => post('/auth/two-factor/enable', p),
      verifyTotp: (p: unknown) => credential('/auth/two-factor/verify-totp', p),
      verifyBackupCode: (p: unknown) => credential('/auth/two-factor/verify-backup-code', p),
      generateBackupCodes: (p: unknown) => post('/auth/two-factor/generate-backup-codes', p),
      disable: (p: unknown) => post('/auth/two-factor/disable', p),
    },
    listSessions: () => post('/auth/list-sessions', {}),
    revokeSession: (p: unknown) => post('/auth/revoke-session', p),
    async revokeSessions() {
      const result = await post('/auth/revoke-sessions', {});
      write(null);
      return result;
    },
    resendVerificationEmail: (p: unknown) => post('/auth/send-verification-email', p),
    listAccounts: () => post('/auth/list-accounts', {}),
    linkAccount: (p: { provider: string; callbackURL: string }) => post('/auth/link-social',p),
    getMethods: () => post('/auth/methods', {}),
    signIn: { social: (p: {provider: string; callbackURL: string}) => post('/auth/sign-in/social',p), email: (p: { email: string; password: string }) => credential('/auth/sign-in/email', p) },
    signUp: { email: (p: { email: string; password: string; name?: string }) => credential('/auth/sign-up/email', p) },
    async signOut() {
      const { error } = await post('/auth/sign-out', {}).catch(() => ({error: {message: 'Sign-out failed'}}));
      write(null);
      return { error };
    },
    async $fetch(path: string) {
      if (path !== '/get-session') throw new Error('Unknown auth request');
      const r = await post('/auth' + path, { fresh: true });
      return (r.data as { session: unknown } | null)?.session ?? null;
    },
    async getSession() {
      const r = await post('/auth/get-session', {});
      return { data: { session: (r.data as { session: { user: { id: string; email: string } } | null } | null)?.session ?? null }, error: r.error ?? null };
    },
    requestPasswordReset: (p: { email: string; redirectTo?: string }) => post('/auth/request-password-reset', p),
    resetPassword: (p: { token: string; newPassword: string }) => post('/auth/reset-password', p),
  };

  const builder = (kind: 'select' | 'insert' | 'update' | 'delete', table: string, payload: Row): Query => {
    const steps: Step[] = [];
    const add = (name: Step['name'], ...args: unknown[]) => { steps.push({ name, args }); return q; };
    const q: Query = {
      eq: (c, v) => add('eq', c, v),
      in: (c, vs) => add('in', c, [...vs]),
      order: (c, o) => add('order', c, o ?? {}),
      limit: (n) => add('limit', n),
      range: (a, b) => add('range', a, b),
      select: (c) => add('select', c ?? '*'),
      then: (ok, bad) => post('/data', { kind, table, payload, steps }).then(ok as never, bad as never) as never,
    };
    return q;
  };

  const data: DataClient = {
    from: (table) => ({
      select: (columns) => builder('select', table, { columns }),
      insert: (values) => builder('insert', table, { values: Array.isArray(values) ? values : [values] }),
      update: (values) => builder('update', table, { values }),
      delete: () => builder('delete', table, {}),
    }),
    rpc: (fn, args = {}) => ({ then: (ok, bad) => post('/data', { kind: 'rpc', fn, args }).then(ok as never, bad as never) as never }),
  };

  return { auth, from: data.from, rpc: data.rpc };
}
