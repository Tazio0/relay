import { backendConfig } from '../../../../server/config.ts';
import { createServiceDb } from '../../../../server/dataApi.ts';
import { sessionOf } from '../../../../server/runtime.ts';
import { jsonResponse, sameSiteRequest } from '../../../../server/http.ts';
import { call } from '../../../../server/serviceDb.ts';
import { requestLimits } from '../../../../server/requestLimits.ts';

export const runtime = 'nodejs';
export async function POST(request: Request) {
  if (!sameSiteRequest(request)) return jsonResponse(403, {});
  const config = backendConfig();
  if (!config.configured) return jsonResponse(503, {});
  const user = await sessionOf(request);
  if (!user) return jsonResponse(401, {});
  const slot = await requestLimits.admit(user.userId, 'consent');
  if (slot instanceof Response) return slot;
  try {
    await call(createServiceDb(config.url), 'confirm_admin_security', {
      p_user: user.userId, p_enabled: user.adminSecurity,
    });
    return jsonResponse(user.adminSecurity ? 200 : 403, { ok: user.adminSecurity });
  } catch { return jsonResponse(503, {}); }
}
