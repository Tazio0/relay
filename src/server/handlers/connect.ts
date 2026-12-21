import { scanImport } from '../project.ts';
import { providerReader } from '../providerRepos.ts';
import { createAppJwt } from '../../integrations/github/appAuth.ts';
import { ProviderError, type FetchLike } from '../../integrations/github/client.ts';
import { CALLBACK_PATH } from '../../integrations/github/constants.ts';
import { authorizeUrl, completeConnection, confirmMemberAccess, createIntent, INTENT_COOKIE, INTENT_TTL_SECONDS, installUrl, memberRepositories, readIntent } from '../../integrations/github/connection.ts';
import { parseRepositoryInput } from '../../domain/repository.ts';
import { call, type ServiceDb } from '../serviceDb.ts';
import { sameOrigin, type GitHubConfig } from '../config.ts';
import { grantCookie, removeGrant } from '../providerAuth.ts';
import { requestLimits } from '../requestLimits.ts';
import { jsonResponse, readObject, sameSiteRequest, readCookie, setCookie, UUID } from '../http.ts';

export type ConnectDeps = {
  github: Extract<GitHubConfig, { configured: true }> | null;
  githubStatus?: { missing: string[]; invalid: string[] };
  db: ServiceDb | null;
  /** The signed-in person of this request, as verified by the auth backend. Never taken from the body. */
  session: (req: Request) => Promise<{ userId: string; adminSecurity: boolean } | null>;
  fetch: FetchLike;
  now: () => Date;
  nonce: () => string;
  origin: string;
};

const notConfigured = (d: ConnectDeps) => jsonResponse(503, { error: 'not-configured', missing: d.githubStatus?.missing ?? [], invalid: d.githubStatus?.invalid ?? [] });
const see = (d: ConnectDeps, path: string, extra: string[] = []) => {
  const h = new Headers({ Location: `${d.origin}${path}`, 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer' });
  for (const c of extra) h.append('Set-Cookie', c);
  return new Response(null, { status: 303, headers: h });
};
const clearIntent = (d: ConnectDeps) => setCookie(INTENT_COOKIE, '', { origin: d.origin, path: '/api/github', maxAge: 0 });

/**
 * POST /api/github/start
 * { workspaceId, repository }  → { url } to install the app on that repository
 * { workspaceId, purpose: "confirm" } → { url } to confirm the person's own access
 * The person and their authority come from the verified session and the database, never the body.
 */
export async function startRoute(req: Request, d: ConnectDeps): Promise<Response> {
  if (!d.github || !d.db) return notConfigured(d);
  if (!sameSiteRequest(req) || sameOrigin(req) !== d.origin) return jsonResponse(403, { error: 'bad-origin' });
  const me = await d.session(req);
  if (!me) return jsonResponse(401, { error: 'sign-in-required', message: 'Sign in to Relay first.' });
  const body = await readObject(req);
  if (body instanceof Response) return body;
  if (typeof body.workspaceId !== 'string' || !UUID.test(body.workspaceId)) return jsonResponse(400, { error: 'bad-workspace' });
  const admission = await requestLimits.admit(me.userId, 'consent');
  if (admission instanceof Response) return admission;
  const confirm = body.purpose === 'confirm';

  let repo: string | undefined;
  if (!confirm) {
    if (!me.adminSecurity) return jsonResponse(403, { error: 'security', message: 'Verify your email and set up two-step verification in Settings before managing access.' });
    const parsed = parseRepositoryInput(typeof body.repository === 'string' ? body.repository : '');
    if (!parsed.ok) return jsonResponse(400, { error: 'bad-repository', message: parsed.reason });
    repo = parsed.fullName;
    const allowed = await call<boolean>(d.db, 'user_can_connect', { p_workspace: body.workspaceId, p_user: me.userId });
    if (allowed !== true) return jsonResponse(403, { error: 'not-allowed', message: 'Only an owner, or a lead the owner has allowed to connect repositories, can do this.' });
  }
  const nonce = d.nonce();
  const token = createIntent(d.github.stateSecret, { kind: confirm ? 'confirm' : 'connect', userId: me.userId, workspaceId: body.workspaceId, nonce, ...(confirm && body.includePicker === true ? { includePicker: true } : {}), ...(repo ? { repo } : {}) }, d.now());
  const url = confirm ? authorizeUrl(d.github.clientId, `${d.origin}${CALLBACK_PATH}`, nonce, d.github.stateSecret) : installUrl(d.github.appSlug, nonce);
  return jsonResponse(200, { url, ...(repo ? { repository: repo } : {}) }, { 'Set-Cookie': setCookie(INTENT_COOKIE, token, { origin: d.origin, path: '/api/github', maxAge: INTENT_TTL_SECONDS }) });
}

const FAIL_PATH = (ws: string | null, code: string) => (ws ? `/app/${ws}?tab=repositories&error=${encodeURIComponent(code)}` : `/app?error=${encodeURIComponent(code)}`);

type Connection = { external_installation_id: number; repositories: { id: string; provider_repo_id: number }[] };
async function connections(db: ServiceDb, workspace: string) {
  return (await call<Connection[]>(db, 'workspace_connections', { p_workspace: workspace })) ?? [];
}

async function recordAccess(db: ServiceDb, conns: Connection[], workspace: string, user: string, reachable: Map<number, Set<number>>, minutes: number) {
  const ids = conns.flatMap(c => c.repositories.filter(repo => reachable.get(Number(c.external_installation_id))?.has(Number(repo.provider_repo_id))).map(repo => repo.id));
  // An empty list also matters. It revokes previous GitHub access in this workspace.
  const count = await call<number>(db, 'record_entitlements', { p_workspace: workspace, p_user: user, p_repositories: ids, p_minutes: minutes });
  return ids.length > 0 && count > 0;
}

/** Explicit member confirmation using an existing user-bound picker grant. Never extend its lifetime. */
export async function renewFromPicker(db: ServiceDb, user: string, workspace: string, access: { token: string; expires: number }, transport: FetchLike, now = Date.now) {
  const remaining = () => Math.min(60, Math.floor((access.expires - now()) / 60000));
  if (remaining() < 5) throw new Error('authorize');
  const conns = await connections(db, workspace);
  try {
    const reachable = await memberRepositories(transport, access.token, conns.map(c => Number(c.external_installation_id)));
    const minutes = remaining();
    if (minutes < 5) throw new Error('authorize');
    return await recordAccess(db, conns, workspace, user, reachable, minutes);
  } catch (e) {
    if (e instanceof ProviderError && e.kind === 'unauthorized') throw new Error('authorize');
    if (e instanceof ProviderError && e.kind === 'rate-limited') throw new Error('rate-limit');
    throw e;
  }
}

/** GET /api/github/callback: the return from GitHub, for both the install and the access-confirmation flows. */
export async function callbackRoute(req: Request, d: ConnectDeps): Promise<Response> {
  if (!d.github || !d.db) return see(d, '/app?error=not-configured', [clearIntent(d)]);
  const me = await d.session(req);
  const intentToken = readCookie(req, INTENT_COOKIE);
  const peek = readIntent(d.github.stateSecret, intentToken, d.now());
  const workspace = peek.ok ? peek.intent.workspaceId : null;
  const query = new URL(req.url).searchParams;
  const clear = [clearIntent(d)];
  // A failed or cancelled renewal must not leave a previous picker grant in use.
  if (peek.ok && peek.intent.includePicker && peek.intent.userId === me?.userId) {
    clear.push(removeGrant(d.origin, 'github'));
  }
  // An installation started on GitHub has no signed workspace intent. Discard all
  // callback data and return to the picker, which checks access independently.
  if (me && !intentToken && !query.has('state') && query.get('setup_action') === 'install' && query.has('installation_id')) return see(d, '/app?pick=github');
  if (query.has('error') || ['state', 'code', 'installation_id'].some(key => query.getAll(key).length > 1))
    return see(d, FAIL_PATH(workspace, 'bad-intent'), clear);
  const gh = d.github;
  const deps = {
    stateSecret: gh.stateSecret, clientId: gh.clientId, clientSecret: gh.clientSecret, redirectUri: `${d.origin}${CALLBACK_PATH}`, fetch: d.fetch, now: d.now,
    appJwt: () => createAppJwt({ appId: gh.appId, privateKeyPem: gh.privateKey, nowSeconds: Math.floor(d.now().getTime() / 1000) }),
    ...(gh.apiVersion ? { apiVersion: gh.apiVersion } : {}),
  };

  try {
    if (peek.ok && peek.intent.kind === 'confirm') {
      const conns = await connections(d.db, peek.intent.workspaceId);
      let pickerCookie: string | undefined;
      const r = await confirmMemberAccess(deps, {
        sessionUserId: me?.userId ?? null, intentToken, query,
        approvedInstallationIds: conns.map((c) => Number(c.external_installation_id)),
      }, (token, seconds) => {
        const config = { clientId: gh.clientId, clientSecret: gh.clientSecret, key: gh.stateSecret };
        pickerCookie = grantCookie({ provider: 'github', origin: d.origin, user: peek.intent.userId, config }, token, seconds);
      });
      if (!r.ok) return see(d, FAIL_PATH(workspace, r.code), clear);
      const recorded = await recordAccess(d.db, conns, r.workspaceId, r.userId, r.reachable, r.minutes);
      if (!recorded) return see(d, FAIL_PATH(workspace, 'no-repository-access'), clear);
      return see(d, `/app/${r.workspaceId}?tab=repositories&confirmed=1`, pickerCookie ? [clearIntent(d), pickerCookie] : clear);
    }
    let verifiedToken: string | undefined;
    if (me && !me.adminSecurity) return see(d, FAIL_PATH(workspace, 'security'), clear);
    const r = await completeConnection(deps, { sessionUserId: me?.userId ?? null, intentToken, query }, token=>{verifiedToken=token;});
    if (!r.ok) return see(d, FAIL_PATH(workspace, r.code), clear);
    const installation = await call<string>(d.db, 'connect_installation', { p_workspace: r.workspaceId, p_user: r.userId, p_external_id: r.installation.id, p_account: r.installation.account, p_permissions: r.installation.permissions });
    if (!r.requested) return see(d, `/app/${r.workspaceId}?tab=repositories&installed=1`, clear);
    const repository = await call<string>(d.db, 'connect_repository', {
      p_workspace: r.workspaceId, p_user: r.userId, p_installation: installation, p_provider_repo_id: r.requested.id, p_full_name: r.requested.fullName,
      p_visibility: r.requested.visibility, p_default_branch: r.requested.defaultBranch, p_entitlement_minutes: 60,
    });
    if(verifiedToken && UUID.test(repository)){
      const read=providerReader('github',verifiedToken,fetch,r.workspaceId);
      const report=await scanImport(d.db,r.userId,r.workspaceId,repository,'github',read).catch(()=>null);
      return see(d,`/app/${r.workspaceId}?tab=repositories&connected=1&inspect=${repository}${report?'':'&scan=retry'}`,clear);
    }
    return see(d, `/app/${r.workspaceId}?tab=repositories&connected=1`, clear);
  } catch {
    return see(d, FAIL_PATH(workspace, 'server-error'), clear);
  }
}
