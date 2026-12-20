import { backendConfig } from '../../../../server/config.ts';
import { createServiceDb } from '../../../../server/dataApi.ts';
import { authLimit } from '../../../../server/handlers/authLimit.ts';
import { jsonResponse } from '../../../../server/http.ts';

export const runtime = 'nodejs';
export function POST(request: Request) {
  const config = backendConfig();
  if (!config.configured) return jsonResponse(503, {});
  return authLimit(request, createServiceDb(config.url), process.env.RELAY_TRUST_CLOUDFRONT_VIEWER === '1');
}
