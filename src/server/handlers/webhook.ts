import { MAX_PAYLOAD_BYTES } from '../../integrations/github/constants.ts';
import type { WebhookStore } from '../../integrations/github/store.ts';
import { handleWebhook } from '../../integrations/github/webhook.ts';
import { jsonResponse, readLimited } from '../http.ts';

export type WebhookRouteDeps = { secret: string | undefined; store: WebhookStore | null; now: () => Date; maxBytes?: number };

/** POST /api/github/webhook. The signature is checked before the body is parsed; nothing private is echoed back. */
export async function webhookRoute(req: Request, deps: WebhookRouteDeps): Promise<Response> {
  if (!deps.secret) return jsonResponse(503, { error: 'not-configured', message: 'GITHUB_WEBHOOK_SECRET is not set in this deployment.' });
  if (!deps.store) return jsonResponse(503, { error: 'not-configured', message: 'The Amplify backend is not configured in this deployment.' });
  const limit = deps.maxBytes ?? MAX_PAYLOAD_BYTES;
  const body = await readLimited(req, limit);
  if (body === null) return jsonResponse(413, { error: 'payload-too-large', limit });
  try {
    const r = await handleWebhook({ headers: req.headers, body }, { secret: deps.secret, store: deps.store, now: deps.now, maxBytes: limit });
    return jsonResponse(r.status, r.body);
  } catch {
    return jsonResponse(500, { error: 'processing-failed' });
  }
}
