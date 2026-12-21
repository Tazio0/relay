import { backendConfig } from './config.ts';
import { createServiceDb } from './dataApi.ts';
import { call, type ServiceDb } from './serviceDb.ts';
import { createHash } from 'node:crypto';
import { jsonResponse } from './http.ts';

const windowMs = 60_000;
const perMinute = { assistant: 10, consent: 15, provider: 90, sync: 10 };
type Action = keyof typeof perMinute;
type Bucket = { timestamps: number[]; blockedUntil: number; active: boolean };

// A per-worker backstop. Provider quotas and edge limits remain independent.
// Only a digest of the verified Relay account and the operation is retained.
export function createRequestLimits(now: () => number = Date.now, capacity = 4096) {
  const buckets = new Map<string, Bucket>();
  const key = (user: string, action: Action) =>
    createHash('sha256')
      .update(JSON.stringify([action, user]))
      .digest('hex');
  function admit(user: string, action: Action) {
    const at = now();
    const id = key(user, action);
    let bucket = buckets.get(id);
    if (!bucket) {
      if (buckets.size >= capacity) {
        for (const [k, b] of buckets) {
          if (!b.active && b.blockedUntil <= at && (b.timestamps.at(-1) ?? 0) + windowMs <= at) buckets.delete(k);
        }
        if (buckets.size >= capacity) return rejected(action, 60);
      }
      bucket = { timestamps: [], blockedUntil: 0, active: false };
      buckets.set(id, bucket);
    }
    bucket.timestamps = bucket.timestamps.filter((t) => t > at - windowMs);
    const retryAt = Math.max(
      bucket.blockedUntil,
      bucket.timestamps.length >= perMinute[action] ? bucket.timestamps[0]! + windowMs : 0,
    );
    if (retryAt > at) return rejected(action, Math.ceil((retryAt - at) / 1000));
    if (bucket.active) return rejected(action, 2);
    bucket.timestamps.push(at);
    if (action === 'assistant') bucket.active = true;
    return {
      release: () => {
        bucket.active = false;
      },
      pause: (seconds: number) => {
        bucket.blockedUntil = Math.max(bucket.blockedUntil, now() + seconds * 1000);
      },
    };
  }
  return { admit };
}

export function rejected(action: Action, seconds: number) {
  return jsonResponse(
    429,
    { error: action === 'assistant' ? 'limit' : 'rate-limit' },
    { 'Retry-After': String(seconds) },
  );
}

export function retrySeconds(value: string | null, now: number = Date.now()) {
  const seconds = value && /^\d+$/.test(value) ? Number(value) : value ? (Date.parse(value) - now) / 1000 : NaN;
  return Number.isFinite(seconds) ? Math.max(1, Math.min(86_400, Math.ceil(seconds))) : 60;
}

type Admission = ReturnType<ReturnType<typeof createRequestLimits>['admit']>;
export type Limits = { admit(user: string, action: Action): Admission | Promise<Admission> };

export async function takeSlot(db: ServiceDb, subject: string, action: Action | 'registration' | 'reset' | 'login') {
  const seconds = await call<number>(db, 'take_request_slot', {
    p_subject: createHash('sha256').update(subject).digest('hex'), p_operation: action,
  });
  if (!Number.isSafeInteger(seconds) || seconds < 0 || seconds > 3600) throw new Error('Limit unavailable');
  return seconds;
}

export function sharedLimits(database: () => ServiceDb | null): Limits {
  const local = createRequestLimits();
  return {
    async admit(user, action) {
      const admission = local.admit(user, action);
      if (admission instanceof Response) return admission;
      try {
        const db = database();
        if (!db) return admission;
        const wait = await takeSlot(db, user, action);
        if (!wait) return admission;
        admission.release();
        return rejected(action, wait);
      } catch {
        admission.release();
        return jsonResponse(503, { error: 'limit-unavailable' }, { 'Retry-After': '10' });
      }
    },
  };
}

export const requestLimits = sharedLimits(() => {
  const config = backendConfig();
  return config.configured ? createServiceDb(config.url) : null;
});
