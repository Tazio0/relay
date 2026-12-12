import { startRoute } from '../../../../server/handlers/connect.ts';
import { connectDeps } from '../../../../server/runtime.ts';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export function POST(req: Request) {
  return startRoute(req, connectDeps(req));
}
