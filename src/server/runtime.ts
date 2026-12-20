import { randomBytes } from 'node:crypto';
import { createServerAuth } from '@aws-amplifygen3/auth-js/server';
import { cookies } from 'next/headers';
import { createInstallationTokenProvider } from '../integrations/github/appAuth.ts';
import type { FetchLike } from '../integrations/github/client.ts';
import { backendConfig, githubConfig, sameOrigin } from './config.ts';
import { createServiceDb } from './dataApi.ts';
import type { ConnectDeps } from './handlers/connect.ts';
import type { SyncRouteDeps } from './handlers/sync.ts';
import type { WebhookRouteDeps } from './handlers/webhook.ts';
import { createRunnerStore, createWebhookStore } from './stores.ts';

/** The one place that reads the environment and builds real dependencies. Route files stay thin. */
const nativeFetch: FetchLike = (url, init) => fetch(url, { ...init, redirect: 'error', cache: 'no-store', signal: init?.signal ?? AbortSignal.timeout(12000) }) as unknown as ReturnType<FetchLike>;

export async function sessionOf(req: Request): Promise<{ userId: string } | null> {
  const be = backendConfig();
  if (!be.configured) return null;
  try {
    const auth = createServerAuth({
      baseUrl: `${be.url}/auth`,
      publishableKey: be.publishableKey,
      cookies: await cookies(),
      fetch: (input, init) => fetch(input, { ...init, cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(12_000) }),
    });
    const { data } = await auth.getUser();
    const id = data?.user?.id;
    return typeof id === 'string' && id.length > 0 && req.method !== '' ? { userId: id } : null;
  } catch {
    return null;
  }
}

export function webhookDeps(): WebhookRouteDeps {
  const be = backendConfig();
  return { secret: process.env.GITHUB_WEBHOOK_SECRET?.trim() || undefined, store: be.configured ? createWebhookStore(createServiceDb(be.url)) : null, now: () => new Date() };
}

export function connectDeps(req: Request): ConnectDeps {
  const be = backendConfig();
  const gh = githubConfig();
  return {
    github: gh.configured ? gh : null,
    ...(gh.configured ? {} : { githubStatus: { missing: gh.missing, invalid: gh.invalid } }),
    db: be.configured ? createServiceDb(be.url) : null,
    session: sessionOf, fetch: nativeFetch, now: () => new Date(), nonce: () => randomBytes(18).toString('base64url'), origin: sameOrigin(req),
  };
}

export function syncDeps(): SyncRouteDeps {
  const be = backendConfig();
  const gh = githubConfig();
  return {
    store: be.configured ? createRunnerStore(createServiceDb(be.url)) : null,
    scopedStore: (repositoryId, userId) => be.configured ? createRunnerStore(createServiceDb(be.url), { repositoryId, userId }) : null,
    tokens: gh.configured ? createInstallationTokenProvider({ appId: gh.appId, privateKeyPem: gh.privateKey, fetch: nativeFetch, now: () => new Date() }) : null,
    fetch: nativeFetch, now: () => new Date(), worker: `web-${randomBytes(4).toString('hex')}`,
    ...(gh.configured && gh.apiVersion ? { apiVersion: gh.apiVersion } : {}),
    syncToken: process.env.RELAY_SYNC_TOKEN?.trim() || undefined, session: sessionOf,
  };
}
