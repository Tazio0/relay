import { grantConfig, removeGrant } from '../../../server/providerAuth.ts';
import { jsonResponse } from '../../../server/http.ts';
import { providers } from '../../../live/providers.ts';

export const dynamic = 'force-dynamic';
export function GET() {
  return jsonResponse(200, { github: !!grantConfig('github'), gitlab: !!grantConfig('gitlab') });
}

export function DELETE(request: Request) {
  const origin = new URL(request.url).origin;
  if (request.headers.get('origin') !== origin) return jsonResponse(403, {});
  const response = jsonResponse(200, {});
  for (const p of providers) for (const k of ['grant','state']) response.headers.append('Set-Cookie', removeGrant(origin,p,k));
  return response;
}
