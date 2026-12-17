import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { b64url } from './appAuth.ts';
import type { FetchLike } from './client.ts';
import { GitHubClient, ProviderError } from './client.ts';
import { INSTALL_BASE, OAUTH_TOKEN_URL } from './constants.ts';

/*
 * Connecting a GitHub App installation to a workspace.
 *
 * What is trusted: the signed-in session (checked by the caller), a signed, expiring intent cookie that
 * names that user and workspace, and what GitHub itself says when asked with the person's own user
 * authorization. What is NOT trusted: the installation id in the redirect, any pasted link, and anything
 * the browser says about the person's role. No personal access token is ever requested.
 */

export const INTENT_COOKIE = 'relay_github_intent';
export const INTENT_TTL_SECONDS = 600;

export type Intent = { v: 1; kind: 'connect' | 'confirm'; userId: string; workspaceId: string; nonce: string; exp: number; repo?: string; includePicker?: boolean };

const sign = (secret: string, payload: string) => b64url(createHmac('sha256', secret).update(`relay-intent.${payload}`).digest());

export function createIntent(secret: string, i: Omit<Intent, 'v' | 'exp'>, now: Date, ttlSeconds = INTENT_TTL_SECONDS): string {
  if (secret.length < 32) throw new Error('RELAY_STATE_SECRET must be at least 32 characters');
  const intent: Intent = { v: 1, ...i, exp: Math.floor(now.getTime() / 1000) + ttlSeconds };
  const payload = b64url(JSON.stringify(intent));
  return `${payload}.${sign(secret, payload)}`;
}

export type IntentRead = { ok: true; intent: Intent } | { ok: false; reason: 'missing' | 'malformed' | 'bad-signature' | 'expired' };

export function readIntent(secret: string, token: string | null | undefined, now: Date): IntentRead {
  if (!token) return { ok: false, reason: 'missing' };
  const parts = token.split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1] || token.length > 2000) return { ok: false, reason: 'malformed' };
  const expected = Buffer.from(sign(secret, parts[0]));
  const given = Buffer.from(parts[1]);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return { ok: false, reason: 'bad-signature' };
  let o: Partial<Intent>;
  try {
    o = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8')) as Partial<Intent>;
  } catch {
    return { ok: false, reason: 'malformed' };
  }
  if (o.v !== 1 || (o.kind !== 'connect' && o.kind !== 'confirm') || typeof o.userId !== 'string' || typeof o.workspaceId !== 'string' || typeof o.nonce !== 'string' || typeof o.exp !== 'number' || (o.repo !== undefined && (typeof o.repo !== 'string' || o.repo.length > 140))) return { ok: false, reason: 'malformed' };
  if (o.includePicker !== undefined && (typeof o.includePicker !== 'boolean' || o.kind !== 'confirm')) return { ok: false, reason: 'malformed' };
  if (o.exp * 1000 <= now.getTime()) return { ok: false, reason: 'expired' };
  return { ok: true, intent: o as Intent };
}

const SLUG = /^[A-Za-z0-9-]{1,40}$/;

/** The page where the person installs the app on chosen repositories. `state` carries our nonce (required on return). */
export function installUrl(appSlug: string, nonce: string): string {
  if (!SLUG.test(appSlug)) throw new Error('GITHUB_APP_SLUG is not a valid app name');
  return `${INSTALL_BASE}/${appSlug}/installations/new?state=${encodeURIComponent(nonce)}`;
}

// Derive a verifier bound to this single signed intent. Never put it in the URL.
function verifier(secret: string, nonce: string) {
  return createHmac('sha256', secret).update('relay-confirm-v1.' + nonce).digest('base64url');
}
function matchesState(query: CallbackQuery, nonce: string) {
  const state = query.get('state');
  return state !== null && Buffer.byteLength(state) === Buffer.byteLength(nonce)
    && timingSafeEqual(Buffer.from(state), Buffer.from(nonce));
}

/** OAuth authorization page used to confirm a member's own access to the repositories. */
export function authorizeUrl(clientId: string, redirectUri: string, nonce: string, secret: string): string {
  const challenge = createHash('sha256').update(verifier(secret, nonce)).digest('base64url');
  const q = new URLSearchParams({ client_id: clientId, redirect_uri: redirectUri, state: nonce,
    code_challenge_method: 'S256', code_challenge: challenge });
  return `https://github.com/login/oauth/authorize?${q.toString()}`;
}

export type AccessibleRepo = { id: number; fullName: string; visibility: 'public' | 'private' | 'internal'; defaultBranch: string | null; archived: boolean };
export type InstallationInfo = { id: number; account: string; repositorySelection: 'all' | 'selected'; permissions: Record<string, string>; suspended: boolean };

export type FailureCode = 'repository-not-selected' | 'no-session' | 'missing-intent' | 'bad-intent' | 'expired-intent' | 'user-mismatch' | 'state-mismatch' | 'bad-installation-id' | 'authorization-required' | 'not-authorised' | 'provider-error';
export type ConnectionResult =
  | { ok: true; workspaceId: string; userId: string; installation: InstallationInfo; repositories: AccessibleRepo[]; /** The repository the person asked to connect, if they named one. */ requested: AccessibleRepo | null }
  | { ok: false; code: FailureCode; message: string };

const fail = (code: FailureCode, message: string): ConnectionResult => ({ ok: false, code, message });

export type ConnectionDeps = {
  stateSecret: string;
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  fetch: FetchLike;
  /** A fresh App JWT (never an installation or user token). */
  appJwt: () => string;
  now: () => Date;
  apiVersion?: string;
  sleep?: (ms: number) => Promise<void>;
};

export type CallbackQuery = { get(name: string): string | null };

type J = Record<string, unknown>;
const obj = (v: unknown): J => (typeof v === 'object' && v !== null ? (v as J) : {});

type Exchange = Pick<ConnectionDeps, 'fetch' | 'clientId' | 'clientSecret' | 'redirectUri'>;

export async function exchangeCode(deps: Exchange, code: string, codeVerifier?: string): Promise<string | null> {
  return (await exchangeGrant(deps, code, codeVerifier))?.token ?? null;
}

async function exchangeGrant(deps: Exchange, code: string, codeVerifier?: string) {
  const res = await deps.fetch(OAUTH_TOKEN_URL, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({ client_id: deps.clientId, client_secret: deps.clientSecret, code, redirect_uri: deps.redirectUri, code_verifier: codeVerifier }),
  });
  if (res.status !== 200) return null;
  // GitHub answers with JSON when asked to; the OAuth default is a form-encoded body, so accept both.
  const text = await res.text().catch(() => '');
  if (text.length > 32768) return null;
  let response: J;
  try {
    response = obj(JSON.parse(text));
  } catch {
    response = Object.fromEntries(new URLSearchParams(text));
  }
  const token = response.access_token;
  const lifetime = Math.min(3600, Math.floor(Number(response.expires_in ?? 3660)) - 60);
  if (response.error || (response.token_type !== undefined && String(response.token_type).toLowerCase() !== 'bearer') ||
      typeof token !== 'string' || !/^[\x21-\x7e]{1,499}$/.test(token) ||
      !Number.isFinite(lifetime) || lifetime < 1) return null;
  return { token, lifetime };
}

function readRepo(r: J): AccessibleRepo | null {
  const id = r.id, name = r.full_name;
  if (typeof id !== 'number' || typeof name !== 'string') return null;
  const visibility = r.visibility === 'public' || r.visibility === 'internal' ? r.visibility : r.private === false ? 'public' : 'private';
  return { id, fullName: name, visibility, defaultBranch: typeof r.default_branch === 'string' ? r.default_branch : null, archived: r.archived === true };
}

/**
 * Finishes the connect flow. Succeeds only when GitHub, asked with this person's own authorization,
 * lists the installation for them, and the installation's details come from the app's own credentials.
 */
export async function completeConnection(
  deps: ConnectionDeps,
  req: { sessionUserId: string | null; intentToken: string | null; query: CallbackQuery },
  onVerified?: (token:string)=>void,
): Promise<ConnectionResult> {
  if (!req.sessionUserId) return fail('no-session', 'Sign in to Relay first, then connect GitHub again.');
  const read = readIntent(deps.stateSecret, req.intentToken, deps.now());
  if (!read.ok) {
    if (read.reason === 'missing') return fail('missing-intent', 'This connection was not started from Relay, or it took too long. Start again from the Repositories page.');
    if (read.reason === 'expired') return fail('expired-intent', 'This connection took more than ten minutes. Start again from the Repositories page.');
    return fail('bad-intent', 'This connection could not be verified. Start again from the Repositories page.');
  }
  const { intent } = read;
  if (intent.kind !== 'connect') return fail('bad-intent', 'This connection could not be verified. Start again from the Repositories page.');
  if (intent.userId !== req.sessionUserId) return fail('user-mismatch', 'You are signed in as a different person than the one who started this connection.');
  if (!matchesState(req.query, intent.nonce)) return fail('state-mismatch', 'This connection could not be verified. Start again from the Repositories page.');
  const idText = req.query.get('installation_id') ?? '';
  if (!/^\d{1,15}$/.test(idText)) return fail('bad-installation-id', 'GitHub did not say which installation to connect.');
  const installationId = Number(idText);
  const code = req.query.get('code');
  if (!code || code.length > 200) return fail('authorization-required', 'GitHub did not ask you to authorise Relay, so your access cannot be checked. Install the app again and approve the authorisation step.');

  const common = { fetch: deps.fetch, ...(deps.apiVersion ? { apiVersion: deps.apiVersion } : {}), ...(deps.sleep ? { sleep: deps.sleep } : {}), maxRetries: 2 };
  try {
    const userToken = await exchangeCode(deps, code);
    if (!userToken) return fail('not-authorised', 'GitHub did not accept the authorisation. Start again from the Repositories page.');
    const asUser = new GitHubClient({ ...common, token: async () => userToken });

    const mine = await asUser.paginate<J>('/user/installations', {}, (b) => (Array.isArray(obj(b).installations) ? (obj(b).installations as J[]) : []), 5);
    if (!mine.items.some((i) => i.id === installationId)) return fail('not-authorised', 'GitHub does not list this installation for your account, so Relay will not connect it.');

    const repos = await asUser.paginate<J>(`/user/installations/${installationId}/repositories`, {}, (b) => (Array.isArray(obj(b).repositories) ? (obj(b).repositories as J[]) : []), 10);
    const repositories = repos.items.map(readRepo).filter((r): r is AccessibleRepo => r !== null);

    const asApp = new GitHubClient({ ...common, token: async () => deps.appJwt() });
    const inst = obj(await asApp.get(`/app/installations/${installationId}`));
    const account = obj(inst.account);
    if (typeof account.login !== 'string') return fail('provider-error', 'GitHub sent installation details in an unexpected shape.');
    const permissions: Record<string, string> = {};
    for (const [k, v] of Object.entries(obj(inst.permissions))) if (typeof v === 'string') permissions[k] = v;
    const requested = intent.repo ? (repositories.find((r) => r.fullName.toLowerCase() === (intent.repo as string).toLowerCase()) ?? null) : null;
    if (intent.repo && !requested) return fail('repository-not-selected', `${intent.repo} is not selected for this installation, or your GitHub account cannot reach it. In GitHub, add it to the Relay app installation, then connect again.`);
    if (requested) onVerified?.(userToken);
    return {
      ok: true, workspaceId: intent.workspaceId, userId: intent.userId, repositories, requested,
      installation: { id: installationId, account: account.login, repositorySelection: inst.repository_selection === 'all' ? 'all' : 'selected', permissions, suspended: typeof inst.suspended_at === 'string' },
    };
  } catch (e) {
    if (e instanceof ProviderError && e.kind === 'rate-limited') return fail('provider-error', 'GitHub is rate limiting Relay. Try again in a few minutes.');
    if (e instanceof ProviderError && (e.kind === 'unauthorized' || e.kind === 'forbidden')) return fail('not-authorised', 'GitHub refused to confirm your access.');
    return fail('provider-error', 'GitHub could not be reached or answered unexpectedly. Try again.');
  }
}

/** Intersect the person's active GitHub installations with the workspace selection. */
export async function memberRepositories(transport: FetchLike, token: string, approvedInstallationIds: number[], sleep?: ConnectionDeps['sleep']) {
  const client = new GitHubClient({ fetch: transport, token: async () => token, maxRetries: 2, ...(sleep ? { sleep } : {}) });
  const mine = await client.paginate<J>('/user/installations', {}, (b) => (Array.isArray(obj(b).installations) ? (obj(b).installations as J[]) : []), 5);
  const have = new Set(mine.items.filter(i => !i.suspended_at).map(i => i.id));
  const reachable = new Map<number, Set<number>>();
  for (const id of approvedInstallationIds) {
    if (!have.has(id)) { reachable.set(id, new Set()); continue; }
    const repos = await client.paginate<J>(`/user/installations/${id}/repositories`, {}, (b) => (Array.isArray(obj(b).repositories) ? (obj(b).repositories as J[]) : []), 10);
    reachable.set(id, new Set(repos.items.map((r) => r.id).filter((x): x is number => typeof x === 'number')));
  }
  return reachable;
}

/**
 * For a member who needs to see a private repository: asks GitHub (with their own authorization) which
 * repositories of the approved installations they can reach. The answer replaces earlier entitlements.
 */
export async function confirmMemberAccess(
  deps: ConnectionDeps,
  req: { sessionUserId: string | null; intentToken: string | null; query: CallbackQuery; approvedInstallationIds: number[] },
  onPickerGrant?: (token: string, lifetime: number) => void,
): Promise<{ ok: true; workspaceId: string; userId: string; minutes: number; reachable: Map<number, Set<number>> } | { ok: false; code: FailureCode; message: string }> {
  if (!req.sessionUserId) return fail('no-session', 'Sign in to Relay first.') as { ok: false; code: FailureCode; message: string };
  const read = readIntent(deps.stateSecret, req.intentToken, deps.now());
  if (!read.ok || read.intent.kind !== 'confirm') return fail('bad-intent', 'This check could not be verified. Start again.') as { ok: false; code: FailureCode; message: string };
  if (read.intent.userId !== req.sessionUserId) return fail('user-mismatch', 'You are signed in as a different person than the one who started this check.') as { ok: false; code: FailureCode; message: string };
  if (!matchesState(req.query, read.intent.nonce)) return fail('state-mismatch', 'This check could not be verified. Start again.') as { ok: false; code: FailureCode; message: string };
  const code = req.query.get('code');
  if (!code || code.length > 200) return fail('authorization-required', 'GitHub did not return an authorisation.') as { ok: false; code: FailureCode; message: string };
  try {
    const issuedAt = deps.now().getTime();
    const grant = await exchangeGrant(deps, code, verifier(deps.stateSecret, read.intent.nonce));
    if (!grant) return fail('not-authorised', 'GitHub did not accept the authorisation.') as { ok: false; code: FailureCode; message: string };
    const reachable = await memberRepositories(deps.fetch, grant.token, req.approvedInstallationIds, deps.sleep);
    const elapsed = Math.max(0, Math.ceil((deps.now().getTime() - issuedAt) / 1000));
    const remaining = grant.lifetime - elapsed;
    // The database accepts whole minutes and requires at least five. Never round up.
    const minutes = Math.floor(remaining / 60);
    if (minutes < 5) return { ok: false, code: 'authorization-required', message: 'Please renew your GitHub authorization.' };
    // Only a signed request can opt in. Keep credentials out of the serializable result.
    if (read.intent.includePicker) onPickerGrant?.(grant.token, remaining);
    return { ok: true, workspaceId: read.intent.workspaceId, userId: read.intent.userId, minutes, reachable };
  } catch {
    return fail('provider-error', 'GitHub could not be reached or answered unexpectedly. Try again.') as { ok: false; code: FailureCode; message: string };
  }
}
