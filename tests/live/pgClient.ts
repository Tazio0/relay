import type { DataClient, Query } from '../../src/live/api.ts';
import type { Db, Who } from '../db/harness.ts';

// An in-process stand-in for the Data API that speaks the same builder interface as the SDK client
// and executes against the real schema as the `authenticated` role, one transaction per call, exactly
// as the Data API does: so grants, row policies, triggers and functions are all exercised.
// It is NOT the deployed Data API (no HTTP, no JWT verification, no PostgREST parsing).

type Row = Record<string, unknown>;
type Result = { data: unknown; error: { message: string; code?: string } | null };
const IDENT = /^[a-z_][a-z0-9_]*$/;
const ident = (s: string) => {
  if (!IDENT.test(s)) throw new Error(`bad identifier ${s}`);
  return s;
};
const cols = (s: string) => s.split(',').map((c) => ident(c.trim())).join(', ');

type Op = { kind: 'select' | 'insert' | 'update' | 'delete'; table: string; columns?: string; values?: Row[]; patch?: Row };

export function pgDataClient(db: Db, who: Who): DataClient & { calls: string[] } {
  const calls: string[] = [];
  const run = (sql: string, params: unknown[]): Promise<Result> =>
    db.as(who, (q) => q(sql, params)).then(
      (r) => ({ data: r, error: null }),
      (e: { message?: string; code?: string }) => {
        calls.push(`ERR ${e.code ?? ''} ${String(e.message ?? e)}`);
        return { data: null, error: { message: String(e.message ?? e), ...(e.code ? { code: e.code } : {}) } };
      },
    );

  function builder(op: Op): Query {
    const where: string[] = [];
    const params: unknown[] = [];
    const orders: string[] = [];
    let limit: number | null = null;
    let offset = 0;
    let returning: string | null = op.kind === 'select' ? (op.columns ?? '*') : null;
    const add = (v: unknown) => (params.push(v), `$${params.length}`);

    const exec = async (): Promise<Result> => {
      const w = where.length ? ` where ${where.join(' and ')}` : '';
      const t = `public.${ident(op.table)}`;
      let sql: string;
      if (op.kind === 'select') {
        sql = `select ${cols(returning ?? '*')} from ${t}${w}${orders.length ? ` order by ${orders.join(', ')}` : ''}${limit !== null ? ` limit ${limit}` : ''}${offset ? ` offset ${offset}` : ''}`;
      } else if (op.kind === 'insert') {
        const rows = op.values ?? [];
        const names = [...new Set(rows.flatMap((r) => Object.keys(r)))].map(ident);
        const vals = rows.map((r) => `(${names.map((n) => add(jsonParam(r[n]))).join(', ')})`).join(', ');
        sql = `insert into ${t} (${names.join(', ')}) values ${vals}${returning ? ` returning ${cols(returning)}` : ''}`;
      } else if (op.kind === 'update') {
        const sets = Object.entries(op.patch ?? {}).map(([k, v]) => `${ident(k)} = ${add(jsonParam(v))}`);
        sql = `update ${t} set ${sets.join(', ')}${w}${returning ? ` returning ${cols(returning)}` : ''}`;
      } else {
        sql = `delete from ${t}${w}${returning ? ` returning ${cols(returning)}` : ''}`;
      }
      calls.push(`${op.kind} ${op.table}`);
      const r = await run(sql, params);
      if (r.error) return r;
      // Match the transport: timestamps arrive as ISO strings, not Date objects.
      return { data: op.kind === 'select' || returning ? JSON.parse(JSON.stringify((r.data as { rows: Row[] }).rows)) : null, error: null };
    };

    // Filters are applied in the order called, as in PostgREST. `where` is built lazily, so values are bound at exec time.
    const q: Query = {
      eq: (c, v) => (where.push(`${ident(c)} = ${add(v)}`), q),
      in: (c, vs) => (where.push(`${ident(c)}::text = any(${add(vs.map(String))}::text[])`), q),
      order: (c, o) => (orders.push(`${ident(c)} ${o?.ascending === false ? 'desc' : 'asc'}`), q),
      limit: (n) => ((limit = n), q),
      range: (a, b) => ((offset = a), (limit = b - a + 1), q),
      select: (c = '*') => ((returning = c), q),
      then: (ok, bad) => exec().then(ok as never, bad as never) as never,
    };
    return q;
  }

  return {
    calls,
    from: (table) => ({
      select: (columns) => builder({ kind: 'select', table, columns }),
      insert: (values) => builder({ kind: 'insert', table, values: Array.isArray(values) ? values : [values] }),
      update: (patch) => builder({ kind: 'update', table, patch }),
      delete: () => builder({ kind: 'delete', table }),
    }),
    rpc: (fn, args = {}) => ({
      then: (ok, bad) => {
        const names = Object.keys(args).map(ident);
        const params = names.map((n) => jsonParam(args[n]));
        const sql = `select * from public.${ident(fn)}(${names.map((n, i) => `${n} => $${i + 1}`).join(', ')})`;
        calls.push(`rpc ${fn}`);
        return run(sql, params).then((r) => {
          if (r.error) return r;
          const res = r.data as { rows: Row[]; fields: { name: string }[] };
          // A function returning one scalar column named after itself yields the bare value, as PostgREST does.
          if (res.fields.length === 1 && res.fields[0]?.name === fn) return { data: res.rows[0]?.[fn] ?? null, error: null };
          return { data: res.rows, error: null };
        }).then(ok as never, bad as never) as never;
      },
    }),
  };
}

/** node-postgres sends JS arrays as Postgres arrays; objects and arrays of objects are JSON. */
function jsonParam(v: unknown): unknown {
  if (Array.isArray(v) && v.some((x) => typeof x === 'object' && x !== null)) return JSON.stringify(v);
  if (v !== null && typeof v === 'object' && !Array.isArray(v)) return JSON.stringify(v);
  return v;
}
