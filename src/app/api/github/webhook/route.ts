import { webhookRoute } from '../../../../server/handlers/webhook.ts';
import { webhookDeps } from '../../../../server/runtime.ts';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export function POST(req: Request) {
  return webhookRoute(req, webhookDeps());
}
