import { MAX_PAYLOAD_BYTES } from './constants.ts';
import { normaliseEvent } from './events.ts';
import { digestBody, verifyWebhookSignature } from './signature.ts';
import type { WebhookStore } from './store.ts';

export type WebhookRequest = { headers: { get(name: string): string | null }; body: Uint8Array };
export type WebhookResult = { status: number; body: Record<string, unknown> };
export type WebhookDeps = { secret: string | undefined; store: WebhookStore; now: () => Date; maxBytes?: number };

const GUID = /^[0-9A-Za-z-]{8,100}$/;
const done = (status: number, body: Record<string, unknown>): WebhookResult => ({ status, body });

/**
 * Handles one provider delivery. Order matters: the signature is checked on the raw bytes before the
 * body is parsed; the delivery is recorded durably before any work; the scope check happens before
 * anything is ingested; and the response is sent only after durable acceptance (GitHub waits 10 s).
 */
export async function handleWebhook(req: WebhookRequest, deps: WebhookDeps): Promise<WebhookResult> {
  if (!deps.secret) return done(503, { error: 'not-configured', message: 'GITHUB_WEBHOOK_SECRET is not set in this deployment.' });
  const limit = deps.maxBytes ?? MAX_PAYLOAD_BYTES;
  if (req.body.byteLength > limit) return done(413, { error: 'payload-too-large', limit });
  const type = (req.headers.get('content-type') ?? '').toLowerCase();
  if (!type.startsWith('application/json')) return done(415, { error: 'unsupported-content-type' });
  if (!verifyWebhookSignature(req.body, req.headers.get('x-hub-signature-256'), deps.secret)) return done(401, { error: 'bad-signature' });

  const event = req.headers.get('x-github-event') ?? '';
  const delivery = req.headers.get('x-github-delivery') ?? '';
  if (!/^[a-z0-9_]{1,40}$/.test(event) || !GUID.test(delivery)) return done(400, { error: 'bad-headers' });

  let payload: unknown;
  try {
    payload = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(req.body));
  } catch {
    return done(400, { error: 'bad-json' });
  }

  const receivedAt = deps.now().toISOString();
  const parsed = normaliseEvent(event, payload, receivedAt);
  if ('invalid' in parsed) return done(400, { error: 'invalid-event', message: parsed.invalid });

  const rawInstallation = (payload as { installation?: { id?: unknown } }).installation?.id;
  const installationId = 'facts' in parsed && parsed.facts[0]?.installationId != null ? parsed.facts[0].installationId : typeof rawInstallation === 'number' ? rawInstallation : null;
  const state = await deps.store.recordDelivery({ deliveryId: delivery, event, installationId, digest: digestBody(req.body) });
  if (state === 'duplicate') return done(200, { status: 'duplicate' });
  if ('ignored' in parsed) {
    await deps.store.finishDelivery(delivery, 'ignored');
    return done(202, { status: 'ignored', reason: parsed.ignored });
  }

  let stored = 0, resync = false, scopesSeen = 0;
  try {
    for (const fact of parsed.facts) {
      if (fact.type === 'installation') {
        if (fact.installationId !== null) {
          if (fact.action === 'deleted') await deps.store.setInstallationStatus(fact.installationId, 'removed');
          else if (fact.action === 'suspend') await deps.store.setInstallationStatus(fact.installationId, 'suspended');
          else if (fact.action === 'unsuspend') await deps.store.setInstallationStatus(fact.installationId, 'active');
        }
        continue;
      }
      if (fact.type === 'installation-repositories') {
        if (fact.action === 'removed' && fact.installationId !== null) for (const r of fact.repos) await deps.store.setRepositoryStatus(fact.installationId, r.id, 'access-removed');
        continue;
      }
      const scopes = await deps.store.resolveScopes(fact.type === 'project-item' ? { installationId: fact.installationId, projectNodeId: fact.projectNodeId } : { installationId: fact.installationId, repoId: fact.repoId });
      for (const scope of scopes) {
        scopesSeen += 1;
        // A disconnected or access-removed repository accepts nothing further.
        if (scope.status === 'disconnected' || scope.status === 'access-removed') continue;
        const r = await deps.store.applyFact(scope, fact);
        if (r.stored) stored += 1;
        if (r.resync) resync = true;
      }
    }
  } catch (e) {
    await deps.store.finishDelivery(delivery, 'failed', e instanceof Error ? e.message : 'processing failed');
    return done(500, { error: 'processing-failed' });
  }
  await deps.store.finishDelivery(delivery, scopesSeen === 0 && !parsed.facts.some((f) => f.type.startsWith('installation')) ? 'ignored' : 'processed');
  return done(202, { status: scopesSeen === 0 && !parsed.facts.some((f) => f.type.startsWith('installation')) ? 'ignored' : 'processed', facts: parsed.facts.length, stored, resync, ...(scopesSeen === 0 ? { reason: 'no approved installation and repository matched' } : {}) });
}
