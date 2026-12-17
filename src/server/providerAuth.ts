import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import type { Provider } from '../live/providers.ts';
import { githubConfig, type Env } from './config.ts';
import { readLimited, readCookie, setCookie, secretsEqual, UUID } from './http.ts';

export type GrantConfig = { clientId: string; clientSecret: string; key: string };
export function grantConfig(provider: Provider, env: Env = process.env): GrantConfig | null {
  const key = env.RELAY_STATE_SECRET?.trim();
  if (!key || key.length < 32) return null;
  if (provider === 'github') {
    const g = githubConfig(env);
    return g.configured ? { clientId: g.clientId, clientSecret: g.clientSecret, key } : null;
  }
  const clientId = env.GITLAB_CLIENT_ID?.trim(), clientSecret = env.GITLAB_CLIENT_SECRET?.trim();
  return clientId && clientSecret ? { clientId, clientSecret, key } : null;
}

type Context = { user: string; origin: string; provider: Provider; config: GrantConfig };
const random = () => randomBytes(32).toString('base64url');
const digest = (s: string) => createHash('sha256').update(s).digest();
const callback = (ctx: Context) => ctx.origin + '/api/providers/' + ctx.provider;
const name = (p: Provider, kind: string) => 'relay_' + p + '_' + kind;
export function removeGrant(origin: string, p: Provider, kind = 'grant') {
  return setCookie(name(p, kind), '', { origin, path: '/api/providers/' + p, maxAge: 0 });
}
// Each encrypted cookie is bound to a single provider, purpose, origin and authenticated Relay user.
function aad(ctx: Context, kind: string) { return Buffer.from(JSON.stringify([ctx.origin, ctx.provider, ctx.config.clientId, ctx.user, kind])); }
function seal(ctx: Context, kind: string, values: Record<string, string>, ttl: number) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', digest('relay:providers:v1:' + ctx.config.key), iv);
  cipher.setAAD(aad(ctx, kind));
  const data = cipher.update(JSON.stringify({ ...values, expires: Date.now() + ttl * 1000 }));
  const sealed = Buffer.concat([iv, data, cipher.final(), cipher.getAuthTag()]).toString('base64url');
  return setCookie(name(ctx.provider, kind), sealed, { path: '/api/providers/' + ctx.provider, origin: ctx.origin, maxAge: ttl });
}
function open(req: Request, ctx: Context, kind: string) {
  try {
    const value = readCookie(req, name(ctx.provider, kind));
    if (!value || value.length > 4000) return null;
    const bytes = Buffer.from(value, 'base64url');
    const d = createDecipheriv('aes-256-gcm', digest('relay:providers:v1:' + ctx.config.key), bytes.subarray(0, 12));
    d.setAAD(aad(ctx, kind));
    d.setAuthTag(bytes.subarray(-16));
    const data = JSON.parse(Buffer.concat([d.update(bytes.subarray(12, -16)), d.final()]).toString()) as Record<string, string>;
    return Number(data.expires) > Date.now() ? data : null;
  } catch { return null; }
}
export function currentGrant(req: Request, ctx: Context) {
  const data = open(req, ctx, 'grant');
  return data?.token ? { token: data.token, expires: Number(data.expires) } : null;
}
export function grant(req: Request, ctx: Context) { return currentGrant(req, ctx)?.token; }
export function grantCookie(ctx: Context, token: string, lifetime: number) {
  if (!Number.isInteger(lifetime) || lifetime < 1 || lifetime > 3600) throw new Error('Invalid grant lifetime');
  return seal(ctx, 'grant', { token }, lifetime);
}
export function startGrant(ctx: Context, workspace: unknown) {
  const state = random(), verifier = random();
  const url = new URL(ctx.provider === 'github' ? 'https://github.com/login/oauth/authorize' : 'https://gitlab.com/oauth/authorize');
  url.search = new URLSearchParams({ client_id: ctx.config.clientId, redirect_uri: callback(ctx), response_type: 'code',
    state, code_challenge_method: 'S256', code_challenge: digest(verifier).toString('base64url'),
    ...(ctx.provider === 'gitlab' ? { scope: 'read_api' } : {}) }).toString();
  const ws = typeof workspace === 'string' && UUID.test(workspace) ? workspace : '';
  return { url: url.href, cookie: seal(ctx, 'state', { state, verifier, ws }, 600) };
}
export async function finishGrant(req: Request, ctx: Context, transport: typeof fetch = fetch) {
  const flow = open(req, ctx, 'state');
  const params = new URL(req.url).searchParams;
  const code = params.get('code');
  const valid = flow?.state && flow.verifier && params.getAll('state').length === 1 && params.getAll('code').length === 1 && secretsEqual(params.get('state') ?? '', flow.state);
  const dest = (valid && flow.ws ? '/app/' + flow.ws + '?tab=repositories&' : '/app?') + 'pick=' + ctx.provider;
  const headers = new Headers({ 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer' });
  headers.append('Set-Cookie', removeGrant(ctx.origin, ctx.provider, 'state'));
  let ok = false;
  if (valid && code && code.length <= 1024 && !params.has('error')) {
    try {
      const response = await transport(ctx.provider === 'github' ? 'https://github.com/login/oauth/access_token' : 'https://gitlab.com/oauth/token', {
        method: 'POST', cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(12000), headers: { Accept: 'application/json' },
        body: new URLSearchParams({ code, redirect_uri: callback(ctx), grant_type: 'authorization_code',
          client_id: ctx.config.clientId, client_secret: ctx.config.clientSecret, code_verifier: flow.verifier! }),
      });
      if (!response.ok) await response.body?.cancel();
      const bytes = response.ok ? await readLimited(response, 32 * 1024) : null;
      const reply = bytes ? JSON.parse(new TextDecoder('utf-8', {fatal:true}).decode(bytes)) : null;
      const token = reply?.access_token;
      const lifetime = Math.min(3600, Number(reply?.expires_in ?? 3660) - 60);
      if (typeof token === 'string' && /^[\x21-\x7e]{1,2400}$/.test(token) && !reply.error &&
          (reply.token_type === undefined || String(reply.token_type).toLowerCase() === 'bearer') &&
          Number.isFinite(lifetime) && lifetime >= 1) {
        headers.append('Set-Cookie', grantCookie(ctx, token, Math.floor(lifetime)));
        ok = true;
      }
    } catch { /* Never forward the provider's token response or raw failure. */ }
  }
  if (!ok) headers.append('Set-Cookie', removeGrant(ctx.origin, ctx.provider));
  headers.set('Location', ctx.origin + dest + (ok ? '' : '&consent=failed'));
  return new Response(null, { status: 303, headers });
}
