import { createSign } from 'node:crypto';
import { API_BASE, API_VERSION, USER_AGENT } from './constants.ts';
import type { FetchLike } from './client.ts';

export const b64url = (b: Buffer | string): string => Buffer.from(b).toString('base64url');

/** GitHub App JWT: RS256, issued 60 s in the past for clock drift, valid for at most 10 minutes, iss = App ID. */
export function createAppJwt(opts: { appId: string; privateKeyPem: string; nowSeconds: number }): string {
  if (!/^\d{1,20}$/.test(opts.appId)) throw new Error('GITHUB_APP_ID must be the numeric App ID');
  const header = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const payload = b64url(JSON.stringify({ iat: opts.nowSeconds - 60, exp: opts.nowSeconds + 9 * 60, iss: opts.appId }));
  const signer = createSign('RSA-SHA256');
  signer.update(`${header}.${payload}`);
  return `${header}.${payload}.${b64url(signer.sign(opts.privateKeyPem))}`;
}

export type TokenRequest = {
  installationId: number;
  /** Restricts the token to these repositories (the approved selection). Always send it. */
  repositoryIds: number[];
  /** Optional subset of the app's permissions. Omitted: the app's own (read-only) grants, narrowed to the repositories. */
  permissions?: Record<string, 'read'>;
};

type Cached = { token: string; expiresAtMs: number };

/**
 * Mints and caches short-lived installation tokens, always narrowed to the approved repositories
 * and to read permissions. A token is refreshed when under a minute is left.
 */
export function createInstallationTokenProvider(deps: { appId: string; privateKeyPem: string; fetch: FetchLike; now: () => Date }) {
  const cache = new Map<string, Cached>();
  return {
    async get(req: TokenRequest): Promise<string> {
      if (req.repositoryIds.length === 0) throw new Error('A token needs at least one approved repository');
      const key = `${req.installationId}|${[...req.repositoryIds].sort((a, b) => a - b).join(',')}|${JSON.stringify(Object.entries(req.permissions ?? {}).sort())}`;
      const hit = cache.get(key);
      const nowMs = deps.now().getTime();
      if (hit && hit.expiresAtMs - nowMs > 60_000) return hit.token;
      const jwt = createAppJwt({ appId: deps.appId, privateKeyPem: deps.privateKeyPem, nowSeconds: Math.floor(nowMs / 1000) });
      const res = await deps.fetch(`${API_BASE}/app/installations/${encodeURIComponent(String(req.installationId))}/access_tokens`, {
        method: 'POST',
        headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${jwt}`, 'X-GitHub-Api-Version': API_VERSION, 'User-Agent': USER_AGENT, 'Content-Type': 'application/json' },
        body: JSON.stringify({ repository_ids: req.repositoryIds, ...(req.permissions ? { permissions: req.permissions } : {}) }),
      });
      if (res.status !== 201) throw new Error(`GitHub refused to create an installation token (HTTP ${res.status})`);
      const body = (await res.json()) as { token?: unknown; expires_at?: unknown };
      if (typeof body.token !== 'string' || typeof body.expires_at !== 'string') throw new Error('Unexpected installation token response');
      const expiresAtMs = Date.parse(body.expires_at);
      if (!Number.isFinite(expiresAtMs)) throw new Error('Unexpected installation token expiry');
      cache.set(key, { token: body.token, expiresAtMs });
      return body.token;
    },
  };
}
