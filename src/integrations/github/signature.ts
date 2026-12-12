import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

const SIGNATURE = /^sha256=([0-9a-f]{64})$/;

/**
 * GitHub signs the raw request body with HMAC-SHA256 and sends `X-Hub-Signature-256: sha256=<hex>`.
 * The comparison is constant-time. Verify before parsing anything.
 */
export function verifyWebhookSignature(rawBody: Uint8Array, header: string | null | undefined, secret: string): boolean {
  if (!secret || !header) return false;
  const m = SIGNATURE.exec(header.trim());
  if (!m) return false;
  const expected = createHmac('sha256', secret).update(rawBody).digest();
  const given = Buffer.from(m[1] as string, 'hex');
  return given.length === expected.length && timingSafeEqual(given, expected);
}

export function signBody(rawBody: Uint8Array | string, secret: string): string {
  return 'sha256=' + createHmac('sha256', secret).update(rawBody).digest('hex');
}

/** SHA-256 of the body, kept as the delivery receipt. The payload itself is never stored. */
export function digestBody(rawBody: Uint8Array): string {
  return createHash('sha256').update(rawBody).digest('hex');
}
