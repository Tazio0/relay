import { timingSafeEqual } from 'node:crypto';
import { sameOrigin } from './config.ts';

/** Reads a request body, giving up (null) as soon as it passes the limit. */
export async function readLimited(req: Request | Response, max: number): Promise<Uint8Array | null> {
  const declared = Number(req.headers.get('content-length') ?? '0');
  if (Number.isFinite(declared) && declared > max) return null;
  if (!req.body) return new Uint8Array();
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}

export const jsonResponse = (status: number, body: unknown, headers: Record<string, string> = {}): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'private, no-store', ...headers } });

export function readCookie(req: Request, name: string): string | null {
  let value: string | null = null;
  for (const part of (req.headers.get('cookie') ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) {
      // The Cookie header lacks path/domain information. Don't guess between duplicate grants.
      if (value !== null) return null;
      try { value = decodeURIComponent(part.slice(i + 1).trim()); } catch { return null; }
    }
  }
  return value;
}

export function setCookie(name: string, value: string, o: { origin: string; path: string; maxAge: number }): string {
  const secure = o.origin.startsWith('https://') ? '; Secure' : '';
  return `${name}=${encodeURIComponent(value)}; HttpOnly; SameSite=Lax; Path=${o.path}; Max-Age=${o.maxAge}${secure}`;
}

/** Constant-time comparison of two secrets of any length. */
export function secretsEqual(a: string, b: string): boolean {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Browser submissions must originate on this exact site. Allow HTTP only in local development.
export function sameSiteRequest(req: Request) {
  const site = req.headers.get('sec-fetch-site');
  if (site !== null && site !== 'same-origin') return false;
  const url = new URL(sameOrigin(req));
  const host = req.headers.get('host');
  return (!host || host.toLowerCase() === url.host) && req.headers.get('origin') === url.origin &&
    (url.protocol === 'https:' || (url.protocol === 'http:' && ['localhost','127.0.0.1','[::1]'].includes(url.hostname)));
}

export function isJson(req: Request) {
  return req.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() === 'application/json';
}

export async function readObject(req: Request, max = 4096): Promise<Record<string,unknown> | Response> {
  if (!isJson(req)) return jsonResponse(415,{error:'unsupported-content-type'});
  try {
    const bytes = await readLimited(req, max);
    if (!bytes) return jsonResponse(413,{error:'size'});
    const value: unknown = JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
    if (value && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>;
  } catch { /* Keep raw input and parser errors out of the response. */ }
  return jsonResponse(400,{error:'bad-json'});
}
