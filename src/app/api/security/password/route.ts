import { jsonResponse, readLimited, readObject, sameSiteRequest } from '../../../../server/http.ts';

export const runtime = 'nodejs';

// The range lookup receives five hex characters only. No login identifiers,
// passwords, full hashes or cookies are forwarded. Match the suffix in the browser.
export async function POST(req: Request) {
  if (!sameSiteRequest(req)) return jsonResponse(403, {});
  const body = await readObject(req, 64);
  if (body instanceof Response) return body;
  if (typeof body.prefix !== 'string' || !/^[A-F0-9]{5}$/.test(body.prefix)) return jsonResponse(400, {});
  try {
    const res = await fetch('https://api.pwnedpasswords.com/range/' + body.prefix, {
      method: 'GET', credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(2500),
      headers: { 'Add-Padding': 'true', 'User-Agent': 'Relay password screening' }, cache: 'no-store',
    });
    const data = res.ok && await readLimited(res, 256_000);
    if (!data) return jsonResponse(503, {});
    const entries = new TextDecoder().decode(data).split(/\r?\n/).filter(line => /^[A-F0-9]{35}:[1-9]\d*$/.test(line));
    if (entries.length) return jsonResponse(200, entries.map(line => line.slice(0, 35)));
  } catch { /* Local checks remain available if the range service is down. */ }
  return jsonResponse(503, {});
}
