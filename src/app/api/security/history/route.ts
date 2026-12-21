import { createHash } from 'node:crypto';
import { browserFamily } from '../../../../live/securityHistory.ts';
import { backendConfig } from '../../../../server/config.ts';
import { createServiceDb } from '../../../../server/dataApi.ts';
import { sessionOf } from '../../../../server/runtime.ts';
import { jsonResponse, sameSiteRequest } from '../../../../server/http.ts';
import { call } from '../../../../server/serviceDb.ts';
import { requestLimits } from '../../../../server/requestLimits.ts';

export const runtime = 'nodejs';
const digest = (s: string) => createHash('sha256').update(s).digest('hex');

export async function POST(request: Request) {
  if (!sameSiteRequest(request)) return jsonResponse(403, {});
  const config = backendConfig();
  if (!config.configured) return jsonResponse(503, {});
  const me = await sessionOf(request, true);
  if (!me?.details) return jsonResponse(401, {});
  const slot = await requestLimits.admit(me.userId, 'provider');
  if (slot instanceof Response) return slot;
  try {
    const { id, createdAt, userAgent, email } = me.details;
    return jsonResponse(200, await call(createServiceDb(config.url), 'account_sign_ins', {
      p_user: me.userId, p_session: digest(id), p_started: createdAt, p_browser: browserFamily(userAgent),
      p_login: email ? digest('login:' + digest(email.trim().toLowerCase().replace(/\+[^@]*@/, '@'))) : null,
    }));
  } catch { return jsonResponse(503, {}); }
}
