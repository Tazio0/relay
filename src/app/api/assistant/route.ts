import { askRoute } from '../../../server/handlers/assistant.ts';
import { sessionOf } from '../../../server/runtime.ts';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export function POST(request: Request) {
  return askRoute(request, { session: sessionOf, send: fetch });
}
