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

type SessionDetails = { id: string; createdAt: string; userAgent: string; email: string };
export async function sessionOf(req: Request, history = false): Promise<{ userId: string; adminSecurity: boolean; details?: SessionDetails } | null> {
  const be = backendConfig();
  if (!be.configured) return null;
  try {
    let details: SessionDetails | undefined;
    const auth = createServerAuth({
      baseUrl: `${be.url}/auth`,
      publishableKey: be.publishableKey,
      cookies: await cookies(),
      fetch: async (input, init) => {
        const response = await fetch(input, { ...init, cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(12_000) });
        // The SDK maps getUser to user fields only. For history, take the session
        // metadata from that same authoritative response, never the request body.
        if (history && response.ok) {
          const { session, user } = await response.clone().json();
          if (session?.id && session.userId === user?.id && Number.isFinite(Date.parse(session.createdAt))) {
            details = { id: session.id, createdAt: session.createdAt, userAgent: session.userAgent ?? '', email: user.emailVerified ? user.email : '' };
          }
        }
        return response;
      },
    });
    const { data } = await auth.getUser();
    const id = data?.user?.id;
    return typeof id === 'string' && id.length > 0 && req.method !== '' ? {
      ...(details ? { details } : {}), userId: id, adminSecurity: data.user?.emailVerified === true && data.user.twoFactorEnabled === true,
    } : null;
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
