export type ApiError = { message: string; code?: string };
export type Res<T> = { ok: true; data: T } | { ok: false; error: ApiError };

export const ok = <T>(data: T): Res<T> => ({ ok: true, data });
export const fail = (message: string, code?: string): Res<never> => ({ ok: false, error: code ? { message, code } : { message } });

// Only reviewed, static application messages may cross the database boundary.
// SQL errors can contain schema names, row values and provider diagnostics.
const publicMessages = new Set([
  'This join link is not valid',
  'Verify your email and set up two-step verification in Settings before managing access.',
  'Choose a current contributor, lead or owner.',
  'Choose an active team member.',
  'You can create ten invitations per hour. Please try again later.',
  'You can request ten repository syncs per minute. Please try again later.',
  'You can link up to three projects per installation.',
  'A workspace can monitor at most 50 repositories',
  'a workspace keeps at least one owner',
  'nobody changes their own role',
  'only an owner can change access',
  'only an owner can change scope',
  'only an owner can create join links',
  'contributors cannot reassign or re-estimate tasks',
  'cannot assign another member',
  'workspace limit reached',
]);
const sentence = (t: string) => {
  const u = t.charAt(0).toUpperCase() + t.slice(1);
  return /[.!?]$/.test(u) ? u : `${u}.`;
};

export function friendlyError(e: { message?: string; code?: string } | null | undefined): ApiError {
  const code = e?.code;
  const raw = (e?.message ?? '').trim();
  if (code === '28000' || /jwt|not authenticated|sign in required/i.test(raw)) return { message: 'Your session has ended. Sign in again.', ...(code ? { code } : {}) };
  if ((code === '42501' || code === 'P0001') && publicMessages.has(raw))
    return { message: code === '42501' ? sentence(raw) : raw, code };
  if (code === '42501' || /permission denied|row-level security|not allowed/i.test(raw)) return { message: 'Your role in this workspace does not allow that.', ...(code ? { code } : {}) };
  if (code === '40001' || /stale_/i.test(raw)) return { message: 'Someone changed this while you were looking. Review the latest version and try again.', code: code ?? '40001' };
  if (code === '23505') return { message: 'That already exists.', code };
  if (code === '23514' || code === '22023' || code === '22001') return { message: 'That value is not accepted. Check its length and format.', code };
  if (code === 'P0001') return { message: 'That action is unavailable. Refresh and check your selection.', code };
  if (/failed to fetch|networkerror|load failed|fetch failed/i.test(raw)) return { message: 'Could not reach the server. Check your connection and try again.', ...(code ? { code } : {}) };
  return { message: 'Something went wrong. Try again in a moment.', ...(code ? { code } : {}) };
}
