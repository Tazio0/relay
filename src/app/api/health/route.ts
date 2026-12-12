import { runtimeStatus } from '../../../server/config.ts';

export const dynamic = 'force-dynamic';

/** Value-free status for operators and the judging-window smoke check. */
export function GET() {
  return Response.json({ ok: true, ...runtimeStatus() }, { headers: { 'Cache-Control': 'no-store' } });
}
