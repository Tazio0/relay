import type { RepoStatus } from '../../domain/coverage.ts';
import type { Fact } from './facts.ts';

export type { RepoStatus };

/** One Relay workspace that has approved this installation and repository. */
export type Scope = { workspaceId: string; repositoryId: string | null; status: RepoStatus };

export type DeliveryState = 'new' | 'retry' | 'duplicate';

/**
 * What the webhook handler needs from storage. The Data API implementation (service role, server
 * only) and the in-memory one used by contract tests both satisfy it.
 */
export interface WebhookStore {
  recordDelivery(d: { deliveryId: string; event: string; installationId: number | null; digest: string }): Promise<DeliveryState>;
  finishDelivery(deliveryId: string, status: 'processed' | 'ignored' | 'failed', error?: string): Promise<void>;
  /** Workspaces that approved this installation and (if given) repository or project. Empty means: ignore. */
  resolveScopes(q: { installationId: number | null; repoId?: number | null; projectNodeId?: string }): Promise<Scope[]>;
  /** Idempotent: the same fact key is stored once. Returns whether a resync was queued. */
  applyFact(scope: Scope, fact: Fact): Promise<{ stored: boolean; resync: boolean }>;
  setInstallationStatus(installationId: number, status: 'active' | 'suspended' | 'removed'): Promise<void>;
  setRepositoryStatus(installationId: number, repoId: number, status: RepoStatus): Promise<void>;
}
