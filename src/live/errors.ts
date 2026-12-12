export type ApiError = { message: string; code?: string };
export type Res<T> = { ok: true; data: T } | { ok: false; error: ApiError };

export const ok = <T>(data: T): Res<T> => ({ ok: true, data });
export const fail = (message: string, code?: string): Res<never> => ({ ok: false, error: code ? { message, code } : { message } });

/**
 * Database messages are for developers; people get a sentence that says what to do. Messages that the
 * migrations raise on purpose for people (errcode P0001, such as "This join link is not valid") pass through.
 */
const sentence = (t: string) => {
  const u = t.charAt(0).toUpperCase() + t.slice(1);
  return /[.!?]$/.test(u) ? u : `${u}.`;
};

export function friendlyError(e: { message?: string; code?: string } | null | undefined): ApiError {
  const code = e?.code;
  const raw = (e?.message ?? '').trim();
  if (code === '28000' || /jwt|not authenticated|sign in required/i.test(raw)) return { message: 'Your session has ended. Sign in again.', ...(code ? { code } : {}) };
  // The migrations raise 42501 with a plain sentence on purpose ("only an owner can create join links"): keep it.
  // PostgreSQL's own wording for a refused row or privilege is generic on purpose, so people get one safe sentence.
  const builtIn = /row-level security|permission denied|violates|^not allowed$/i.test(raw);
  if (code === '42501' && raw && !builtIn && raw.length <= 140) return { message: sentence(raw), code };
  if (code === '42501' || /permission denied|row-level security|not allowed/i.test(raw)) return { message: 'Your role in this workspace does not allow that.', ...(code ? { code } : {}) };
  if (code === '40001' || /stale_/i.test(raw)) return { message: 'Someone changed this while you were looking. The page now shows the latest version; review it and try again.', code: code ?? '40001' };
  if (code === '23505') return { message: 'That already exists.', code };
  if (code === '23514' || code === '22023' || code === '22001') return { message: 'That value is not accepted. Check its length and format.', code };
  if (code === 'P0001' && raw && raw.length <= 160 && !/[{}\\]/.test(raw)) return { message: raw, code };
  if (/failed to fetch|networkerror|load failed|fetch failed/i.test(raw)) return { message: 'Could not reach the server. Check your connection; Relay will retry.', ...(code ? { code } : {}) };
  return { message: 'Something went wrong. Try again in a moment.', ...(code ? { code } : {}) };
}
