export type LiveConfig = { configured: true; url: string; key: string } | { configured: false; missing: string[] };

/**
 * The backend the browser talks to. Next.js replaces these two property reads with their build-time
 * values (see `env` in next.config.ts), so they must be written exactly like this. Both are safe in
 * browser code: the key is publishable and grants only the anon role or the signed-in person's role.
 */
export function liveConfig(): LiveConfig {
  const url = (process.env.AMPLIFY_BACKEND_URL ?? '').trim();
  const key = (process.env.AMPLIFY_BACKEND_PUBLISHABLE_KEY ?? '').trim();
  const missing = [...(url ? [] : ['AMPLIFY_BACKEND_URL']), ...(key ? [] : ['AMPLIFY_BACKEND_PUBLISHABLE_KEY'])];
  return missing.length ? { configured: false, missing } : { configured: true, url, key };
}
