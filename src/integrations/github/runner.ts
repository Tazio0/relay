import { ProviderError, GitHubClient, type FetchLike } from './client.ts';
import { sourceState, type CoverageRow } from '../../domain/coverage.ts';
import { parseManifest, type Manifest } from '../../domain/manifest.ts';
import type { RepoStatus } from './store.ts';
import { toChangeRecord } from './record.ts';
import type { Fact } from './facts.ts';
import { DEFAULT_LIMITS, readRepository, type SyncLimits, type SyncOutput, type SyncTarget } from './sync.ts';
import type { TokenRequest } from './appAuth.ts';

export type Claimed = { jobId: string; repositoryId: string; kind: string; attempts: number };

export type SourceRow = { kind: string; state: string; lastSuccessAt: string | null; scopeNote: string; omissions: string[]; nextAction: string };

export type TargetInfo = { target: SyncTarget; workspaceId: string; repositoryStatus: RepoStatus; installationStatus: 'active' | 'suspended' | 'removed' };

/** What the runner needs from storage. The Data API version calls the service-role SQL functions. */
export interface SyncRunnerStore {
  claim(worker: string, leaseSeconds: number): Promise<Claimed | null>;
  target(repositoryId: string): Promise<TargetInfo | null>;
  /** Stores change records (one per fact, idempotent) after mapping their paths to resources; returns how many were new. */
  saveFacts(info: TargetInfo, repositoryId: string, facts: Fact[]): Promise<number>;
  /** Saves validated manifest declarations without replacing existing resources or dependency decisions. */
  saveManifest(repositoryId: string, manifest: Manifest): Promise<void>;
  saveResult(info: TargetInfo, repositoryId: string, out: SyncOutput, sources: SourceRow[]): Promise<void>;
  markBlocked(repositoryId: string, state: 'permission-required' | 'unsupported', nextAction: string, note: string): Promise<void>;
  finish(job: Claimed, worker: string, result: { ok: boolean; error?: string }): Promise<'succeeded' | 'queued' | 'failed' | 'lost-claim'>;
}

export type RunnerDeps = {
  store: SyncRunnerStore;
  tokens: { get(req: TokenRequest): Promise<string> };
  fetch: FetchLike;
  now: () => Date;
  worker: string;
  apiVersion?: string;
  sleep?: (ms: number) => Promise<void>;
  limits?: SyncLimits;
  leaseSeconds?: number;
};

export type RunResult =
  | { status: 'idle' }
  | { status: 'done'; repositoryId: string; facts: number; newFacts: number; coverage: CoverageRow[] }
  | { status: 'skipped'; repositoryId: string; reason: string }
  | { status: 'blocked'; repositoryId: string; reason: string }
  | { status: 'retry' | 'failed'; repositoryId: string; reason: string; retryAt: number | null };

/** Turns the coverage table into one row per source, with state, last success and next action. */
export function toSourceRows(coverage: readonly CoverageRow[], at: Date): SourceRow[] {
  const out: SourceRow[] = [];
  for (const row of coverage) {
    if (row.status === 'not-requested') continue;
    const readOk = row.status === 'covered' || row.status === 'limited';
    const v = sourceState({ row, repoStatus: 'active', syncing: false, lastSuccessAt: readOk ? at.toISOString() : null, now: at });
    out.push({ kind: row.kind, state: v.state, lastSuccessAt: v.lastSuccessAt, scopeNote: v.scope, omissions: v.omissions, nextAction: v.nextAction });
  }
  return out;
}

/** Claims and runs one bounded sync. Safe to call from a schedule, a button, or both: claims are exclusive. */
export async function runNextSyncJob(d: RunnerDeps): Promise<RunResult> {
  const job = await d.store.claim(d.worker, d.leaseSeconds ?? 120);
  if (!job) return { status: 'idle' };
  const info = await d.store.target(job.repositoryId);
  if (!info || (info.repositoryStatus !== 'active' && info.repositoryStatus !== 'paused') || info.installationStatus !== 'active') {
    await d.store.finish(job, d.worker, { ok: true, error: 'repository is not connected' });
    return { status: 'skipped', repositoryId: job.repositoryId, reason: 'The repository is no longer connected, so nothing was read.' };
  }
  const client = new GitHubClient({
    fetch: d.fetch,
    token: () => d.tokens.get({ installationId: info.target.installationId, repositoryIds: [info.target.repoId] }),
    ...(d.apiVersion ? { apiVersion: d.apiVersion } : {}), ...(d.sleep ? { sleep: d.sleep } : {}),
  });
  try {
    const at = d.now();
    const out = await readRepository(client, info.target, at, d.limits ?? DEFAULT_LIMITS);
    let coverage = out.coverage;
    if (out.manifestText !== null) {
      const parsed = parseManifest(out.manifestText);
      let saveFailed = !parsed.ok;
      if (parsed.ok) {
        try {
          await d.store.saveManifest(job.repositoryId, parsed.manifest);
        } catch {
          saveFailed = true;
        }
      }
      if (saveFailed) {
        coverage = coverage.map((row) => row.kind === 'manifest'
          ? { ...row, status: 'limited', counted: 0, detail: 'The manifest was read, but its resource and dependency graph could not be saved. Retry sync before relying on this mapping.' }
          : row);
      }
    }
    const newFacts = await d.store.saveFacts(info, job.repositoryId, out.facts.filter((f) => toChangeRecord(f) !== null));
    const savedOut = coverage === out.coverage ? out : { ...out, coverage };
    await d.store.saveResult(info, job.repositoryId, savedOut, toSourceRows(coverage, at));
    await d.store.finish(job, d.worker, { ok: true });
    return { status: 'done', repositoryId: job.repositoryId, facts: out.facts.length, newFacts, coverage };
  } catch (e) {
    if (e instanceof ProviderError && (e.kind === 'unauthorized' || e.kind === 'forbidden' || e.kind === 'not-found')) {
      const note = e.kind === 'not-found' ? 'GitHub no longer shows this repository to the app.' : 'GitHub refused the app access to this repository.';
      await d.store.markBlocked(job.repositoryId, 'permission-required', 'Check that the repository is selected for the Relay app on GitHub, then press Sync now.', note);
      await d.store.finish(job, d.worker, { ok: true, error: note });
      return { status: 'blocked', repositoryId: job.repositoryId, reason: note };
    }
    const reason = e instanceof ProviderError ? e.message : 'The sync stopped unexpectedly.';
    const outcome = await d.store.finish(job, d.worker, { ok: false, error: reason });
    return { status: outcome === 'failed' ? 'failed' : 'retry', repositoryId: job.repositoryId, reason, retryAt: e instanceof ProviderError ? e.retryAt : null };
  }
}
