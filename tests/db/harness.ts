import { execFileSync } from 'node:child_process';
import { appendFileSync, chmodSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import pg from 'pg';
import { setTimeout as delay } from 'node:timers/promises';

/**
 * Disposable PostgreSQL for the migration tests.
 *  - RELAY_TEST_DATABASE_URL (a superuser URL, e.g. a CI service container): a fresh database is created in it.
 *  - Otherwise PostgreSQL 14+ server binaries are started in a temp directory on a private unix socket.
 *  - Otherwise the suite is skipped with a stated reason. It is never silently "passed".
 */
const ROOT = resolve(import.meta.dirname, '..', '..');

export type Who = { role: 'anon' | 'authenticated' | 'service_role'; uid?: string; verified?: boolean; mfa?: boolean };
export type Query = (text: string, params?: unknown[]) => Promise<pg.QueryResult>;

export type Db = {
  admin: Query;
  as<T>(who: Who, fn: (q: Query) => Promise<T>): Promise<T>;
  stop(): Promise<void>;
};

// Cluster-wide test roles are created by emulation.sql. Serialise migration setup
// so parallel test files cannot observe and create the same role concurrently.
let setupQueue: Promise<void> = Promise.resolve();
async function serialized<T>(work: () => Promise<T>): Promise<T> {
  let release!: () => void;
  const previous = setupQueue;
  setupQueue = new Promise<void>((resolve) => { release = resolve; });
  await previous;
  try {
    return await work();
  } finally {
    release();
  }
}

function findBinDir(): string | null {
  const fromEnv = process.env.PG_BIN;
  if (fromEnv && existsSync(join(fromEnv, 'pg_ctl'))) return fromEnv;
  const base = '/usr/lib/postgresql';
  if (!existsSync(base)) return null;
  const versions = readdirSync(base).filter((v) => /^\d+$/.test(v)).sort((a, b) => Number(b) - Number(a));
  for (const v of versions) if (existsSync(join(base, v, 'bin', 'pg_ctl'))) return join(base, v, 'bin');
  return null;
}

/** Why the DB suites cannot run here, or null when they can. */
export function dbUnavailableReason(): string | null {
  if (process.env.RELAY_TEST_DATABASE_URL) return null;
  return findBinDir() ? null : 'no PostgreSQL server binaries found and RELAY_TEST_DATABASE_URL is not set';
}

function migrationFiles(): string[] {
  const dir = join(ROOT, 'migrations');
  return readdirSync(dir).filter((f) => /^\d{14}_[a-z0-9_]+\.sql$/.test(f)).sort();
}

type UpgradeFixture = { before: string; seed: (query: Query) => Promise<void> };

async function apply(admin: Query, fixture?: UpgradeFixture): Promise<void> {
  await admin(readFileSync(join(ROOT, 'tests', 'db', 'emulation.sql'), 'utf8'));
  const files = migrationFiles();
  if (fixture && !files.includes(fixture.before)) throw new Error('Unknown upgrade boundary: ' + fixture.before);
  for (const f of files) {
    const sql = readFileSync(join(ROOT, 'migrations', f), 'utf8');
    try {
      if (fixture?.before === f) {
        await admin('begin');
        await fixture.seed(admin);
        await admin('commit');
      }
      await admin('begin');
      await admin(sql);
      await admin('commit');
    } catch (e) {
      await admin('rollback').catch(() => undefined);
      throw new Error(`migration ${f} failed: ${(e as Error).message}`);
    }
  }
}

function wrap(pool: pg.Pool, stop: () => Promise<void>): Db {
  const admin: Query = (text, params) => pool.query(text, params as unknown[]);
  return {
    admin,
    async as(who, fn) {
      const c = await pool.connect();
      try {
        // Normal test identities model verified, MFA-enrolled accounts. Tests can
        // explicitly disable either claim or exercise a stale/missing server check.
        if (who.role === 'authenticated' && who.uid && who.mfa !== false) {
          await c.query('select public.confirm_admin_security($1,true)', [who.uid]);
        }
        await c.query('begin');
        await c.query("select set_config('request.jwt.claim.verified', $1, true)", [String(who.verified !== false)]);
        await c.query(`set local role ${who.role}`);
        await c.query(`select set_config('request.jwt.claim.sub', $1, true)`, [who.uid ?? '']);
        const out = await fn((text, params) => c.query(text, params as unknown[]));
        await c.query('commit');
        return out;
      } catch (e) {
        await c.query('rollback').catch(() => undefined);
        throw e;
      } finally {
        c.release();
      }
    },
    stop,
  };
}

async function initialize(pool: pg.Pool, db: Db, fixture?: UpgradeFixture): Promise<Db> {
  try {
    await serialized(async () => {
      // Transactions and the fixture's session claims must stay on one connection.
      const client = await pool.connect();
      try {
        await apply((text, params) => client.query(text, params), fixture);
      } finally {
        client.release();
      }
    });
    return db;
  } catch (e) {
    await db.stop();
    throw e;
  }
}

export async function startDb(fixture?: UpgradeFixture): Promise<Db> {
  const url = process.env.RELAY_TEST_DATABASE_URL;
  if (url) {
    const name = `relay_test_${Date.now().toString(36)}_${Math.floor(Math.random() * 1e6)}`;
    const root = new pg.Pool({ connectionString: url, max: 1 });
    await root.query(`create database ${name}`);
    const u = new URL(url);
    u.pathname = `/${name}`;
    const pool = new pg.Pool({ connectionString: u.toString(), max: 8 });
    const db = wrap(pool, async () => {
      try {
        await pool.end();
        // A pool can finish draining before PostgreSQL observes all socket closes.
        // Never terminate a still-closing connection: wait for normal teardown.
        for (let attempt = 0; ; attempt += 1) {
          try {
            await root.query(`drop database if exists ${name}`);
            break;
          } catch (e) {
            if ((e as { code?: string }).code !== '55006' || attempt >= 7) throw e;
            await delay(250);
          }
        }
      } finally {
        await root.end();
      }
    });
    return initialize(pool, db, fixture);
  }

  const bin = findBinDir();
  if (!bin) throw new Error('no PostgreSQL binaries');
  const dir = mkdtempSync(join(tmpdir(), 'relay-pg-'));
  const asRoot = typeof process.getuid === 'function' && process.getuid() === 0;
  if (asRoot) {
    execFileSync('chown', ['postgres', dir]);
    chmodSync(dir, 0o755);
  }
  const data = join(dir, 'data');
  const run = (cmd: string, args: string[]) => {
    if (asRoot) execFileSync('su', ['postgres', '-s', '/bin/sh', '-c', [cmd, ...args].map((a) => `'${a.replace(/'/g, `'\\''`)}'`).join(' ')], { stdio: 'pipe' });
    else execFileSync(cmd, args, { stdio: 'pipe' });
  };
  run(join(bin, 'initdb'), ['-D', data, '-A', 'trust', '-U', 'postgres', '--no-sync', '-E', 'UTF8', '--locale=C']);
  appendFileSync(join(data, 'postgresql.conf'), `\nlisten_addresses = ''\nunix_socket_directories = '${dir}'\nfsync = off\nsynchronous_commit = off\nfull_page_writes = off\nmax_connections = 40\n`);
  run(join(bin, 'pg_ctl'), ['-D', data, '-w', '-l', join(dir, 'server.log'), 'start']);
  const pool = new pg.Pool({ host: dir, user: 'postgres', database: 'postgres', max: 8 });
  const db = wrap(pool, async () => {
    await pool.end();
    try { run(join(bin, 'pg_ctl'), ['-D', data, '-m', 'immediate', '-w', 'stop']); } catch { /* already stopped */ }
    rmSync(dir, { recursive: true, force: true });
  });
  return initialize(pool, db, fixture);
}
