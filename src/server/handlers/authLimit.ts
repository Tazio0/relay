import { isIP } from 'node:net';
import { randomUUID } from 'node:crypto';
import { jsonResponse, readCookie, readObject, sameSiteRequest, setCookie } from '../http.ts';
import { sameOrigin } from '../config.ts';
import { takeSlot } from '../requestLimits.ts';
import type { ServiceDb } from '../serviceDb.ts';

// Only enable this when the distribution overwrites CloudFront-Viewer-Address.
// Never trust arbitrary X-Forwarded-For values. Without that header use a browser bucket.
function viewer(req: Request, trusted: boolean) {
  if (!trusted) return null;
  const source = req.headers.get('cloudfront-viewer-address') ?? '';
  const ip = source.replace(/:\d{1,5}$/, '').replace(/^\[|\]$/g, '');
  return isIP(ip) ? ip : null;
}

export async function authLimit(req: Request, db: ServiceDb, trusted: boolean) {
  if (!sameSiteRequest(req)) return jsonResponse(403, {});
  const body = await readObject(req, 256);
  if (body instanceof Response) return body;
  const { action, digest } = body;
  if ((action !== 'registration' && action !== 'login' && action !== 'reset') ||
      typeof digest !== 'string' || !/^[a-f0-9]{64}$/.test(digest)) return jsonResponse(400, {});
  const ip = viewer(req, trusted);
  const browser = readCookie(req, 'relay_quota');
  const id = browser && /^[0-9a-f-]{36}$/.test(browser) ? browser : randomUUID();
  const headers: Record<string, string> = {};
  if (!ip && action === 'registration' && browser !== id) {
    headers['Set-Cookie'] = setCookie('relay_quota', id, { origin: sameOrigin(req), path: '/api/security/attempt', maxAge: 3600 });
  }
  try {
    const key = action === 'registration' ? ip ?? id : digest;
    const wait = await takeSlot(db, action + ':' + key, action);
    if (wait) return jsonResponse(429, {}, { ...headers, 'Retry-After': String(wait) });
    return jsonResponse(200, { ok: true }, headers);
  } catch { return jsonResponse(503, {}); }
}
