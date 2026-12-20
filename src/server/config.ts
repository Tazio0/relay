import { backendOrigin } from '../live/config.ts';

export type Env = Record<string, string | undefined>;

export type BackendConfig = { configured: true; url: string; publishableKey: string } | { configured: false; missing: string[] };

/** The Amplify backend the app talks to. Missing values are reported by name, never by value. */
export function backendConfig(env: Env = process.env): BackendConfig {
  const url = backendOrigin(env.AMPLIFY_BACKEND_URL);
  const publishableKey = env.AMPLIFY_BACKEND_PUBLISHABLE_KEY?.trim();
  const missing = [...(url ? [] : ['AMPLIFY_BACKEND_URL']), ...(publishableKey ? [] : ['AMPLIFY_BACKEND_PUBLISHABLE_KEY'])];
  if (missing.length || !url || !publishableKey) return { configured: false, missing };
  return { configured: true, url, publishableKey };
}

export type GitHubConfig =
  | { configured: true; appId: string; appSlug: string; clientId: string; clientSecret: string; privateKey: string; webhookSecret: string; stateSecret: string; apiVersion: string | undefined }
  | { configured: false; missing: string[]; invalid: string[] };

/** The GitHub App. Every value is checked for shape; the report names variables only. */
export function githubConfig(env: Env = process.env): GitHubConfig {
  const get = (n: string) => env[n]?.trim() || undefined;
  const required = ['GITHUB_APP_ID', 'GITHUB_APP_SLUG', 'GITHUB_APP_CLIENT_ID', 'GITHUB_APP_CLIENT_SECRET', 'GITHUB_APP_PRIVATE_KEY', 'GITHUB_WEBHOOK_SECRET', 'RELAY_STATE_SECRET'];
  const missing = required.filter((n) => !get(n));
  const invalid: string[] = [];
  const appId = get('GITHUB_APP_ID'), slug = get('GITHUB_APP_SLUG'), key = get('GITHUB_APP_PRIVATE_KEY'), hook = get('GITHUB_WEBHOOK_SECRET'), state = get('RELAY_STATE_SECRET');
  if (appId && !/^\d{1,20}$/.test(appId)) invalid.push('GITHUB_APP_ID');
  if (slug && !/^[A-Za-z0-9-]{1,40}$/.test(slug)) invalid.push('GITHUB_APP_SLUG');
  const pem = key?.replace(/\\n/g, '\n');
  if (pem && !/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]+-----END [A-Z ]*PRIVATE KEY-----/.test(pem)) invalid.push('GITHUB_APP_PRIVATE_KEY');
  if (hook && hook.length < 16) invalid.push('GITHUB_WEBHOOK_SECRET');
  if (state && state.length < 32) invalid.push('RELAY_STATE_SECRET');
  if (missing.length || invalid.length) return { configured: false, missing, invalid };
  return { configured: true, appId: appId as string, appSlug: slug as string, clientId: get('GITHUB_APP_CLIENT_ID') as string, clientSecret: get('GITHUB_APP_CLIENT_SECRET') as string, privateKey: pem as string, webhookSecret: hook as string, stateSecret: state as string, apiVersion: get('GITHUB_API_VERSION') };
}

/** Public, value-free status: which modes this deployment can run. */
export function runtimeStatus(env: Env = process.env) {
  return { backend: backendConfig(env).configured, github: githubConfig(env).configured, scheduledSync: (env.RELAY_SYNC_TOKEN?.trim().length ?? 0) >= 32 };
}

/** Where this deployment is reachable, for redirects. Only the request's own origin is ever used. */
export function sameOrigin(req: Request): string {
  const url = new URL(req.url);
  // Next normalizes local IPs to localhost. Keep the exact browser address for
  // same-site checks and callbacks, but only on this loopback listener and port.
  if (url.hostname === 'localhost') {
    const suffix = url.port ? ':' + url.port : '';
    const host = req.headers.get('host');
    if (host === '127.0.0.1' + suffix || host === '[::1]' + suffix) return url.protocol + '//' + host;
  }
  return url.origin;
}
