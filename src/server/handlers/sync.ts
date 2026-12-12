import type { TokenRequest } from '../../integrations/github/appAuth.ts';
import type { FetchLike } from '../../integrations/github/client.ts';
import { runNextSyncJob, type SyncRunnerStore } from '../../integrations/github/runner.ts';
import { jsonResponse, secretsEqual } from '../http.ts';

export type SyncRouteDeps = {
  store: SyncRunnerStore | null;
  scopedStore?: (repositoryId: string, userId: string) => SyncRunnerStore | null;
  tokens: { get(req: TokenRequest): Promise<string> } | null;
  fetch: FetchLike;
  now: () => Date;
  worker: string;
  apiVersion?: string;
  /** RELAY_SYNC_TOKEN: lets a scheduler call this route. Optional. */
  syncToken: string | undefined;
  session: (req: Request) => Promise<{ userId: string } | null>;
  /** Jobs per call and a time budget keep one request short. */
  maxJobs?: number;
  budgetMs?: number;
};

/**
 * POST /api/sync: runs queued syncs. There is no background worker on the free plan, so this runs when
 * a signed-in person opens a workspace or presses Sync now, and when a scheduler calls it with the token.
 * It reads only what members have already approved: jobs exist only for connected repositories.
 */
export async function syncRoute(req: Request, d: SyncRouteDeps): Promise<Response> {
  const bearer = /^Bearer (.+)$/.exec(req.headers.get('authorization') ?? '')?.[1];
  const scheduled = Boolean(d.syncToken && d.syncToken.length >= 32 && bearer && secretsEqual(bearer, d.syncToken));
  let store = d.store;
  if (!scheduled) {
    const session = await d.session(req);
    if (!session) return jsonResponse(401, { error: 'sign-in-required' });
    if (req.headers.get('origin') !== new URL(req.url).origin) return jsonResponse(403, { error: 'origin' });
    let body: unknown;
    try { body = await req.json(); } catch { return jsonResponse(400, { error: 'repository-required' }); }
    const id = body && typeof body === 'object' && 'repositoryId' in body ? body.repositoryId : null;
    if (typeof id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
      return jsonResponse(400, { error: 'repository-required' });
    }
    store = d.scopedStore?.(id, session.userId) ?? null;
  }
  if (!store || !d.tokens) return jsonResponse(503, { error: 'not-configured' });
  const started = d.now().getTime();
  const results: { status: string; reason?: string }[] = [];
  try {
    for (let i = 0; i < Math.min(d.maxJobs ?? 3, 10); i += 1) {
      if (d.now().getTime() - started > (d.budgetMs ?? 20_000)) break;
      const r = await runNextSyncJob({ store, tokens: d.tokens, fetch: d.fetch, now: d.now, worker: d.worker, ...(d.apiVersion ? { apiVersion: d.apiVersion } : {}) });
      if (r.status === 'idle') break;
      results.push({ status: r.status, ...(scheduled && 'reason' in r ? { reason: r.reason } : {}) });
    }
  } catch {
    return jsonResponse(500, { error: 'sync-failed' });
  }
  return jsonResponse(200, { ran: results.length, results });
}
