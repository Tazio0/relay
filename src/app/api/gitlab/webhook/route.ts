import { NextResponse, type NextRequest } from 'next/server';
import { createHmac, timingSafeEqual } from 'node:crypto';

const allowed = new Set(['Push Hook', 'Merge Request Hook', 'Pipeline Hook', 'Tag Push Hook']);

export async function POST(request: NextRequest) {
  const secret = process.env.GITLAB_WEBHOOK_SECRET;
  if (!secret) return NextResponse.json({ error: 'Webhook unavailable' }, { status: 503 });
  const token = request.headers.get('x-gitlab-token') ?? '';
  const left = Buffer.from(token);
  const right = Buffer.from(secret);
  const valid =
    left.length === right.length &&
    timingSafeEqual(left, right);
  if (!valid) {
    return NextResponse.json({ error: 'Invalid webhook token' }, { status: 401 });
  }
  const event = request.headers.get('x-gitlab-event') ?? '';
  if (!allowed.has(event)) return NextResponse.json({ accepted: false, reason: 'unsupported-event' });
  if ((request.headers.get('content-length') ?? '0').length > 10) {
    // The actual body size is checked before parsing below.
  }
  let body: unknown;
  try {
    const raw = await request.text();
    if (raw.length > 2_000_000) return NextResponse.json({ error: 'Payload too large' }, { status: 413 });
    body = JSON.parse(raw);
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }
  const eventUuid = request.headers.get('x-gitlab-event-uuid') ?? '';
  const fingerprint = createHmac('sha256', secret).update(JSON.stringify(body)).digest('hex');
  return NextResponse.json({ accepted: true, event, eventUuid, fingerprint });
}
