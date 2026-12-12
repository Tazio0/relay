import { hasControlChars } from '../domain/util.ts';

/** A same-site path to go to after signing in. Anything else (another site, a protocol-relative URL) becomes the default. */
export function safeNext(raw: string | null | undefined, fallback = '/app'): string {
  if (!raw || raw.length > 300) return fallback;
  if (!raw.startsWith('/') || raw.startsWith('//') || raw.startsWith('/\\') || hasControlChars(raw)) return fallback;
  return raw;
}

/** The join token from `#t=<token>`. It lives in the fragment so it is never sent to a server or a log. */
export function tokenFromHash(hash: string): string | null {
  const m = /^#t=([A-Za-z0-9_-]{16,200})$/.exec(hash);
  return m?.[1] ?? null;
}
