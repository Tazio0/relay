import { callbackRoute } from '../../../../server/handlers/connect.ts';
import { connectDeps } from '../../../../server/runtime.ts';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export function GET(req: Request) {
  return callbackRoute(req, connectDeps(req));
}
