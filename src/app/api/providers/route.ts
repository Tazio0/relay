import { grantConfig, removeGrant } from '../../../server/providerAuth.ts';
import { sameOrigin } from '../../../server/config.ts';
import { INTENT_COOKIE } from '../../../integrations/github/connection.ts';
import { jsonResponse, sameSiteRequest, setCookie } from '../../../server/http.ts';
import { providers } from '../../../live/providers.ts';

export const dynamic = 'force-dynamic';
export function GET() {
  return jsonResponse(200, { github: !!grantConfig('github'), gitlab: !!grantConfig('gitlab') });
}

export function DELETE(request: Request) {
  const origin = sameOrigin(request);
  if (!sameSiteRequest(request)) return jsonResponse(403, {});
  const response = jsonResponse(200, {});
  for (const p of providers) for (const k of ['grant','state']) response.headers.append('Set-Cookie', removeGrant(origin,p,k));
  response.headers.append('Set-Cookie', setCookie(INTENT_COOKIE, '', {origin, path:'/api/github', maxAge:0}));
  return response;
}
