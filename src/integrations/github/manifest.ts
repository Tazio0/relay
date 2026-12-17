import { CALLBACK_PATH, EVENTS, PERMISSIONS, WEBHOOK_PATH } from './constants.ts';

/**
 * The GitHub App settings Relay needs. The same object is committed as docs/github-app.manifest.json
 * (a test keeps them identical) and can be used as a checklist or posted to GitHub's "register from
 * manifest" page. It lists names and read levels only: no secret is ever part of it.
 */
export function buildAppManifest(baseUrl: string, name = 'Relay release readiness', external = false): Record<string, unknown> {
  const u = new URL(baseUrl);
  const local = u.hostname === 'localhost' || u.hostname === '127.0.0.1';
  if (u.protocol !== 'https:' && !(local && u.protocol === 'http:')) throw new Error('The app URL must be https (http only for localhost)');
  if (u.username || u.password || u.pathname !== '/' || u.search || u.hash) throw new Error('Use the site origin without a path or credentials');
  if (external && (local || u.hostname === '[::1]' || u.hostname.endsWith('.example') || u.hostname.endsWith('.localhost'))) {
    throw new Error('Provide the hosted HTTPS origin for an externally installable app');
  }
  const origin = u.origin;
  return {
    name,
    url: origin,
    description: 'Read-only. Relay compares what changed after work was marked done with the evidence recorded for a release. It never writes to a repository.',
    public: external,
    // GitHub cannot deliver to loopback. Even a disabled hook object requires a URL.
    ...(local ? {} : { hook_attributes: { url: `${origin}${WEBHOOK_PATH}`, active: true } }),
    callback_urls: [`${origin}${CALLBACK_PATH}`, `${origin}/api/providers/github`],
    request_oauth_on_install: true,
    default_events: local ? [] : [...EVENTS],
    default_permissions: Object.fromEntries(Object.entries(PERMISSIONS).map(([k, v]) => [k, v.access])),
  };
}

/** Environment variable names the server reads. Values are set per environment in a secret store, never in the repository. */
export const ENV_VARS = [
  { name: 'GITHUB_APP_ID', secret: false, note: 'Numeric App ID, shown on the app settings page.' },
  { name: 'GITHUB_APP_SLUG', secret: false, note: 'The app name in its URL (github.com/apps/<slug>).' },
  { name: 'GITHUB_APP_CLIENT_ID', secret: false, note: 'Client ID of the app.' },
  { name: 'GITHUB_APP_CLIENT_SECRET', secret: true, note: 'Generated on the app settings page.' },
  { name: 'GITHUB_APP_PRIVATE_KEY', secret: true, note: 'PEM downloaded from the app settings page; newlines may be written as \\n.' },
  { name: 'GITHUB_WEBHOOK_SECRET', secret: true, note: 'The secret you typed into the webhook field of the app.' },
  { name: 'RELAY_STATE_SECRET', secret: true, note: 'At least 32 random characters; signs the short-lived connection cookie.' },
  { name: 'GITHUB_API_VERSION', secret: false, note: 'Optional. Defaults to the pinned version.' },
] as const;
