// TEST-ONLY. A loopback server for the emulated-backend end-to-end run. It stands in for the Amplify auth service
// and Data API: people sign up and in here, and every data call runs against a real PostgreSQL with the real
// migrations as the `authenticated` role with that person's id (or `anon` with no session), so grants, row policies,
// triggers and functions all apply. It is NOT the deployed service: there is no JWT, no PostgREST and no Amplify SDK.
// Never start it anywhere but a developer machine or CI.

import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { randomBytes, randomUUID } from 'node:crypto';
import { startDb, type Db } from '../db/harness.ts';
import type { Query } from '../../src/live/api.ts';
import { pgDataClient } from '../live/pgClient.ts';

const PORT = Number(process.env.BRIDGE_PORT ?? 3299);
const ALLOW_ORIGIN = process.env.BRIDGE_ALLOW_ORIGIN ?? 'http://127.0.0.1:3198';
const TEST_KEY = process.env.BRIDGE_TEST_KEY ?? 'e2e-live-test-key';
const MIN_PASSWORD = 12;

type User = { id: string; email: string; name: string; password: string };
const users = new Map<string, User>();
const sessions = new Map<string, string>();
const devices = new Map<string, { id: string; createdAt: string }>();
let db: Db;

const send = (res: ServerResponse, status: number, body: unknown) => {
  res.writeHead(status, {
    'content-type': 'application/json',
    'access-control-allow-origin': ALLOW_ORIGIN,
    'access-control-allow-headers': 'authorization, content-type, x-test-key',
    'access-control-allow-methods': 'POST, GET, OPTIONS',
    vary: 'origin',
    'cache-control': 'no-store',
  });
  res.end(JSON.stringify(body));
};

async function readBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > 2_000_000) throw new Error('body too large');
    chunks.push(c as Buffer);
  }
  const text = Buffer.concat(chunks).toString('utf8');
  return text ? (JSON.parse(text) as Record<string, unknown>) : {};
}

const bearer = (req: IncomingMessage): string | null => {
  const h = req.headers.authorization;
  return h?.startsWith('Bearer ') ? h.slice(7) : null;
};
const who = (req: IncomingMessage): User | null => {
  const t = bearer(req);
  const id = t ? sessions.get(t) : undefined;
  return id ? [...users.values()].find((u) => u.id === id) ?? null : null;
};
const err = (message: string, status: number, code?: string) => ({ data: null, error: { message, status, ...(code ? { code } : {}) } });

function startSession(u: User) {
  const token = randomBytes(24).toString('base64url');
  sessions.set(token, u.id);
  devices.set(token, { id: randomUUID(), createdAt: new Date().toISOString() });
  return { data: { token, user: { id: u.id, email: u.email, name: u.name } }, error: null };
}

const STEPS = new Set(['eq', 'in', 'order', 'limit', 'range', 'select']);

async function data(req: IncomingMessage, body: Record<string, unknown>) {
  const u = who(req);
  const client = pgDataClient(db, u ? { role: 'authenticated', uid: u.id } : { role: 'anon' });
  if (body.kind === 'rpc') {
    return (await client.rpc(String(body.fn), (body.args ?? {}) as Record<string, unknown>)) as unknown;
  }
  const table = String(body.table);
  const payload = (body.payload ?? {}) as Record<string, unknown>;
  const t = client.from(table);
  let q: Query;
  if (body.kind === 'select') q = t.select(String(payload.columns ?? '*'));
  else if (body.kind === 'insert') q = t.insert(payload.values as Record<string, unknown>[]);
  else if (body.kind === 'update') q = t.update(payload.values as Record<string, unknown>);
  else if (body.kind === 'delete') q = t.delete();
  else return err('unknown operation', 400);
  for (const s of (body.steps ?? []) as { name: string; args: unknown[] }[]) {
    if (!STEPS.has(s.name)) return err('unknown step', 400);
    q = (q as unknown as Record<string, (...a: unknown[]) => Query>)[s.name]!(...s.args);
  }
  return (await q) as unknown;
}

const server = createServer(async (req, res) => {
  try {
    if (req.method === 'OPTIONS') return send(res, 204, {});
    const path = new URL(req.url ?? '/', 'http://x').pathname;
    if (req.method === 'GET' && path === '/health') return send(res, 200, { ok: true, bridge: 'emulated' });
    const body = req.method === 'POST' ? await readBody(req) : {};

    if (path === '/auth/methods') return send(res, 200, {data: {social: [], oauth: []}, error: null});
    if (path === '/auth/sign-up/email') {
      const email = String(body.email ?? '').trim().toLowerCase();
      const password = String(body.password ?? '');
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return send(res, 200, err('Invalid email', 400, 'INVALID_EMAIL'));
      if (password.length < MIN_PASSWORD) return send(res, 200, err(`Password is too short: use at least ${MIN_PASSWORD} characters`, 400, 'PASSWORD_TOO_SHORT'));
      if (users.has(email)) return send(res, 200, err('User already exists', 422, 'USER_ALREADY_EXISTS'));
      const u: User = { id: randomUUID(), email, name: String(body.name ?? email.split('@')[0]), password };
      users.set(email, u);
      return send(res, 200, startSession(u));
    }
    if (path === '/auth/sign-in/email') {
      const u = users.get(String(body.email ?? '').trim().toLowerCase());
      if (!u || u.password !== String(body.password ?? '')) return send(res, 200, err('Invalid email or password', 401, 'INVALID_EMAIL_OR_PASSWORD'));
      return send(res, 200, startSession(u));
    }
    if (path === '/auth/list-accounts') {
      return send(res, 200, who(req) ? {data: {accounts: [{providerId: 'credential'}]}, error: null} : err('Sign in', 401, 'UNAUTHORIZED'));
    }
    if (path === '/auth/list-sessions' || path === '/auth/revoke-sessions' || path === '/auth/revoke-session') {
      const u = who(req);
      if (!u) return send(res, 200, err('Sign in', 401));
      const own = [...sessions].filter(([, id]) => id === u.id);
      if (path === '/auth/list-sessions') return send(res, 200, { data: {
        sessions: own.map(([token, userId]) => ({ token, userId, ...devices.get(token), userAgent: 'Chrome' })),
      }, error: null });
      for (const [token] of own) {
        if (path === '/auth/revoke-sessions' || token === body.token) {
          sessions.delete(token);
          devices.delete(token);
        }
      }
      return send(res, 200, { data: { success: true }, error: null });
    }
    if (path === '/auth/get-session') {
      const u = who(req);
      return send(res, 200, { data: { session: u ? { session: { id: devices.get(bearer(req)!)?.id }, user: { id: u.id, email: u.email, emailVerified: true } } : null }, error: null });
    }
    if (path === '/auth/sign-out') {
      const t = bearer(req);
      if (t) { sessions.delete(t); devices.delete(t); }
      return send(res, 200, { data: null, error: null });
    }
    if (path === '/auth/request-password-reset' || path === '/auth/reset-password') return send(res, 200, { data: null, error: null });
    if (path === '/data') return send(res, 200, await data(req, body));

    // Test-only seeding, standing in for trusted server code (the GitHub App's webhook handler and sync).
    if (path === '/__test/sql') {
      if (req.headers['x-test-key'] !== TEST_KEY) return send(res, 403, err('forbidden', 403));
      const r = await db.admin(String(body.sql), (body.params ?? []) as unknown[]);
      return send(res, 200, { data: r.rows, error: null });
    }
    if (path === '/__test/users') {
      if (req.headers['x-test-key'] !== TEST_KEY) return send(res, 403, err('forbidden', 403));
      return send(res, 200, { data: Object.fromEntries([...users.values()].map((u) => [u.email, u.id])), error: null });
    }
    return send(res, 404, err('not found', 404));
  } catch (e) {
    return send(res, 200, err(e instanceof Error ? e.message : String(e), 500));
  }
});

async function main() {
  db = await startDb();
  server.listen(PORT, '127.0.0.1', () => process.stdout.write(`bridge listening on http://127.0.0.1:${PORT} (emulated backend: real schema, emulated auth)\n`));
  const stop = () => {
    server.close();
    void db.stop().finally(() => process.exit(0));
  };
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}
void main().catch((e) => {
  process.stderr.write(`bridge failed to start: ${e instanceof Error ? e.message : String(e)}\n`);
  process.exit(1);
});
