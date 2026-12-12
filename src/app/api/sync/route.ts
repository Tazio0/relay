import { syncRoute } from '../../../server/handlers/sync.ts';
import { syncDeps } from '../../../server/runtime.ts';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export function POST(req: Request) {
  return syncRoute(req, syncDeps());
}
