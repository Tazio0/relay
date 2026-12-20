export type LiveConfig = { configured: true; url: string; key: string } | { configured: false; missing: string[] };

/** Only send credentials to an HTTPS origin or the loopback development stack. */
export function backendOrigin(value: string | undefined): string {
  if (!value?.trim()) return '';
  try {
    const u = new URL(value.trim());
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname);
    if (u.protocol !== 'https:' && !(local && u.protocol === 'http:')) return '';
    if (u.username || u.password || u.href !== u.origin + '/') return '';
    return u.origin;
  } catch { return ''; }
}

/**
 * The backend the browser talks to. Next.js replaces these two property reads with their build-time
 * values (see `env` in next.config.ts), so they must be written exactly like this. Both are safe in
 * browser code: the key is publishable and grants only the anon role or the signed-in person's role.
 */
export function liveConfig(): LiveConfig {
  const url = backendOrigin(process.env.AMPLIFY_BACKEND_URL);
  const key = (process.env.AMPLIFY_BACKEND_PUBLISHABLE_KEY ?? '').trim();
  const missing = [...(url ? [] : ['AMPLIFY_BACKEND_URL']), ...(key ? [] : ['AMPLIFY_BACKEND_PUBLISHABLE_KEY'])];
  return missing.length ? { configured: false, missing } : { configured: true, url, key };
}
