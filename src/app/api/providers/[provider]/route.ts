import { issueBoard } from '../../../../server/issues.ts';
import { scanImport } from '../../../../server/project.ts';
import { isProvider } from '../../../../live/providers.ts';
import { sessionOf } from '../../../../server/runtime.ts';
import { backendConfig, githubConfig, sameOrigin } from '../../../../server/config.ts';
import { createServiceDb } from '../../../../server/dataApi.ts';
import { call, DataApiError } from '../../../../server/serviceDb.ts';
import { requestLimits } from '../../../../server/requestLimits.ts';
import { jsonResponse, readObject, sameSiteRequest, UUID } from '../../../../server/http.ts';
import { renewFromPicker } from '../../../../server/handlers/connect.ts';
import { finishGrant, currentGrant, grantConfig, removeGrant, startGrant } from '../../../../server/providerAuth.ts';
import { inspect } from '../../../../server/inspect.ts';
import { attachGithub, attachGitlab, browse, positive, providerReader, RateLimit } from '../../../../server/providerRepos.ts';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
type Route = { params: Promise<{ provider: string }> };

export async function GET(req: Request, route: Route) {
  const { provider } = await route.params;
  if (!isProvider(provider)) return jsonResponse(404, {});
  const origin = sameOrigin(req);
  const config = grantConfig(provider);
  const me = await sessionOf(req);
  if (!me || !config) {
    const headers = new Headers({Location: origin + '/sign-in?consent=failed', 'Cache-Control':'private, no-store', 'Referrer-Policy':'no-referrer'});
    for (const kind of ['grant', 'state']) headers.append('Set-Cookie', removeGrant(origin, provider, kind));
    return new Response(null, {status:303, headers});
  }
  return finishGrant(req, { provider, origin, user: me.userId, config });
}

export async function POST(req: Request, route: Route) {
  const { provider } = await route.params;
  if (!isProvider(provider)) return jsonResponse(404, {});
  const origin = sameOrigin(req);
  if (!sameSiteRequest(req)) return jsonResponse(403, {});
  const config = grantConfig(provider), be = backendConfig();
  if (!config || !be.configured) return jsonResponse(503, { error: 'configuration' });
  const me = await sessionOf(req);
  if (!me) return jsonResponse(401, { error: 'session' });
  const ctx = { user: me.userId, origin, provider, config };
  const b = await readObject(req);
  if (b instanceof Response) return b;
  if (typeof b.action !== 'string') return jsonResponse(400, {});
  const admission = requestLimits.admit(me.userId, b.action === 'authorize' || b.action === 'renew' ? 'consent' : 'provider');
  if (admission instanceof Response) return admission;
  if (b.action === 'authorize') {
    const result = startGrant(ctx, b.workspace);
    const response = jsonResponse(200, { url: result.url }, { 'Set-Cookie': result.cookie });
    response.headers.append('Set-Cookie', removeGrant(origin, provider));
    return response;
  }
  const access = currentGrant(req, ctx);
  if (!access && provider==='github' && b.action==='issueList'){
    try{return jsonResponse(200,await issueBoard(createServiceDb(be.url),ctx.user,'',b))}
    catch(e){return e instanceof Error&&e.message==='authorize'?jsonResponse(401,{error:'authorize'}):jsonResponse(403,{error:'access'})}
  }
  if (!access) return jsonResponse(401, { error: 'authorize' });
  const page = b.page ?? 1, accountPage = b.accountPage ?? 1;
  if (!positive(page) || !positive(accountPage)) return jsonResponse(400, {});
  const read = providerReader(provider, access.token, fetch, JSON.stringify([ctx.user,b.workspace]));
  try {
    if(provider==='github'&&['issueList','issueCreate','issueMove'].includes(b.action)){
      const db=createServiceDb(be.url);
      try { return jsonResponse(200,await issueBoard(db,ctx.user,access.token,b)); }
      catch(error){
        if(b.action==='issueList' && error instanceof Error && ['access','authorize'].includes(error.message)){
          return jsonResponse(200,await issueBoard(db,ctx.user,'',b));
        }
        throw error;
      }
    }
    if (provider === 'github' && b.action === 'renew') {
      if (typeof b.workspace !== 'string' || !UUID.test(b.workspace)) return jsonResponse(400, {});
      const confirmed = await renewFromPicker(createServiceDb(be.url), ctx.user, b.workspace, access,
        (url, init) => fetch(url, { ...init, cache: 'no-store', redirect: 'error', credentials: 'omit' }));
      if (!confirmed) return jsonResponse(403, { error: 'no-repository-access' }, { 'Set-Cookie': removeGrant(origin, provider) });
      return jsonResponse(200, { confirmed });
    }
    if (b.action==='diagnose') {
      if(typeof b.workspace!=='string'||typeof b.repository!=='string')return jsonResponse(400,{error:'selection'});
      return jsonResponse(200,await scanImport(createServiceDb(be.url),ctx.user,b.workspace,b.repository,provider,read));
    }
    if (['explore','monitor','refresh'].includes(b.action)) {
      return jsonResponse(200, await inspect(createServiceDb(be.url),ctx.user,provider,read,b));
    }
    if (b.action === 'list') {
      const result = await browse(provider, read, page, b.installation, accountPage);
      const github = githubConfig();
      if (provider === 'github' && github.configured) result.installUrl = 'https://github.com/apps/' + github.appSlug + '/installations/new';
      return jsonResponse(200, result);
    }
    if (typeof b.workspace !== 'string' || !UUID.test(b.workspace) || !positive(b.id) ||
      (b.action !== 'connect' && !(provider === 'gitlab' && (b.action === 'sync' || b.action === 'confirm')))) return jsonResponse(400, {});
    const db = createServiceDb(be.url);
    if (b.action === 'connect' && !(await call<boolean>(db,'user_can_connect',{p_workspace:b.workspace,p_user:ctx.user}))) {
      return jsonResponse(403, { error: 'role' });
    }
    const target = { user: ctx.user, workspace: b.workspace, id: b.id, db };
    const id = provider === 'github' ? await attachGithub(target, read, page, b.installation, accountPage)
      : await attachGitlab(target, read, b.action);
    if (b.action==='connect') {
      const report=await scanImport(db,ctx.user,b.workspace,id,provider,read).catch(()=>null);
      return jsonResponse(200,{id,scan:report?'complete':'retry'});
    }
    return jsonResponse(200, { id });
  } catch (e) {
    if (e instanceof RateLimit) return jsonResponse(429, {error:'rate-limit'}, {'Retry-After':String(e.seconds)});
    if (e instanceof Error && e.message==='selection') return jsonResponse(400,{error:'selection'});
    if ((e instanceof Error && e.message==='moved') || (e instanceof DataApiError && e.code==='40001'))
      return jsonResponse(409,{error:'moved'});
    if (e instanceof Error && ['role','access','forbidden','missing'].includes(e.message)) return jsonResponse(403,{error:'access'});
    if (e instanceof DataApiError && e.code === '42501') return jsonResponse(403, { error: 'role' });
    if (e instanceof Error && e.message === 'authorize') return jsonResponse(401, { error: 'authorize' }, { 'Set-Cookie': removeGrant(origin, provider) });
    if (e instanceof Error && e.message === 'rate-limit') return jsonResponse(429, { error: 'rate-limit' });
    return jsonResponse(502, { error: 'read-failed' });
  }
}
