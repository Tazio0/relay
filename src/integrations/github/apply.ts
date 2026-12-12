import type { Fact } from './facts.ts';

export type RefUpdate = Extract<Fact, { type: 'ref-update' }>;
export type RefPlan = { action: 'record' | 'resync' | 'ignore' | 'drop'; reason: string };

/**
 * Decides what a branch or tag event means for the head Relay last saw. A contiguous update is
 * recorded; a force-push, a first sight or a gap triggers a bounded resync from the provider rather
 * than trusting an event that may be out of order; a repeat or an older event is ignored.
 */
export function planRefUpdate(stored: { monitored: boolean; head: string | null }, u: RefUpdate): RefPlan {
  if (!stored.monitored) return { action: 'ignore', reason: 'ref is not monitored' };
  if (u.deleted) return { action: 'drop', reason: 'ref was deleted' };
  if (u.forced) return { action: 'resync', reason: 'force-push: history was rewritten, recompute from the new head' };
  if (u.after !== null && u.after === stored.head) return { action: 'ignore', reason: 'already at this revision' };
  if (stored.head === null) return { action: 'resync', reason: 'no baseline yet' };
  if (u.before === stored.head) return { action: 'record', reason: 'contiguous update' };
  return { action: 'resync', reason: 'events were missed or arrived out of order' };
}
