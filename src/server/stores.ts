import type { Fact } from '../integrations/github/facts.ts';
import { toChangeRecord } from '../integrations/github/record.ts';
import type { Claimed, SyncRunnerStore, TargetInfo } from '../integrations/github/runner.ts';
import type { DeliveryState, RepoStatus, Scope, WebhookStore } from '../integrations/github/store.ts';
import type { SyncOutput } from '../integrations/github/sync.ts';
import type { Manifest } from '../domain/manifest.ts';
import { call, type ServiceDb } from './serviceDb.ts';
import { resourcesTouched, type PathedResource } from './mapping.ts';

type Row = Record<string, unknown>;
const str = (v: unknown) => (typeof v === 'string' ? v : '');

async function loadResources(db: ServiceDb, repositoryId: string): Promise<PathedResource[]> {
  const { data, error } = await db.from('resources').select('id,paths,archived_at').eq('repository_id', repositoryId);
  if (error) throw new Error(`reading resources failed: ${error.message.slice(0, 120)}`);
  return (data ?? []).map((r) => ({ id: str(r.id), paths: Array.isArray(r.paths) ? (r.paths as unknown[]).filter((p): p is string => typeof p === 'string') : [], archivedAt: typeof r.archived_at === 'string' ? r.archived_at : null }));
}

/** Writes one fact as a change event (once, however many times it is seen) and refreshes the sources it touches. */
async function writeFact(db: ServiceDb, workspaceId: string, repositoryId: string | null, fact: Fact, resources: PathedResource[]): Promise<boolean> {
  const rec = toChangeRecord(fact);
  if (!rec) return false;
  const stored = await call<boolean>(db, 'apply_fact', {
    p_workspace: workspaceId, p_repository: repositoryId, p_fact_key: rec.factKey, p_kind: rec.kind, p_ref: rec.ref, p_head_sha: rec.headSha, p_summary: rec.summary,
    p_occurred_at: rec.occurredAt, p_resource_ids: resourcesTouched(resources, rec.paths),
  });
  // Match actual workflow evidence only when GitHub provides the immutable workflow id,
  // the exact branch, revision and provider timestamps. A check name alone is ambiguous.
  // Retry the evidence write even when the activity fact already exists.
  if (repositoryId && fact.type === 'check' && fact.source === 'workflow_run' &&
      fact.workflowId && fact.headRef && fact.startedAt && fact.updatedAt &&
      !Number.isNaN(Date.parse(fact.startedAt)) && !Number.isNaN(Date.parse(fact.updatedAt))) {
    await call(db, 'record_workflow_evidence', {
      p_workspace: workspaceId, p_repository: repositoryId, p_workflow_id: String(fact.workflowId),
      p_ref: fact.headRef, p_revision: fact.headSha, p_run: fact.runId, p_attempt: fact.attempt,
      p_outcome: fact.outcome, p_started: fact.startedAt, p_updated: fact.updatedAt,
    });
  }
  if (repositoryId) await call(db, 'touch_sources', { p_repository: repositoryId, p_kinds: rec.sources });
  return stored === true;
}

/** WebhookStore on the Data API, with the service role. Created per request; nothing is cached across requests. */
export function createWebhookStore(db: ServiceDb): WebhookStore {
  const cache = new Map<string, PathedResource[]>();
  return {
    async recordDelivery(d) {
      return (await call<string>(db, 'record_webhook_delivery', { p_delivery: d.deliveryId, p_event: d.event, p_installation: d.installationId, p_digest: d.digest })) as DeliveryState;
    },
    async finishDelivery(id, status, error) {
      await call(db, 'finish_webhook_delivery', { p_delivery: id, p_status: status, p_error: error ?? null });
    },
    async resolveScopes(q) {
      if (q.installationId === null) return [];
      if (q.projectNodeId) {
        const rows = (await call<Row[] | null>(db, 'resolve_project_scopes', { p_external_installation: q.installationId, p_project_node_id: q.projectNodeId })) ?? [];
        return rows.map((r): Scope => ({ workspaceId: str(r.workspace_id), repositoryId: null, status: 'active' }));
      }
      if (q.repoId === null || q.repoId === undefined) return [];
      const rows = (await call<Row[] | null>(db, 'resolve_scopes', { p_external_installation: q.installationId, p_provider_repo_id: q.repoId })) ?? [];
      return rows.map((r): Scope => ({ workspaceId: str(r.workspace_id), repositoryId: str(r.repository_id), status: str(r.status) as RepoStatus }));
    },
    async applyFact(scope, fact) {
      let resync = false;
      if (fact.type === 'ref-update' && scope.repositoryId) {
        const plan = await call<string>(db, 'record_ref_update', {
          p_repository: scope.repositoryId, p_ref: fact.ref, p_kind: fact.refKind, p_before: fact.before, p_after: fact.after, p_forced: fact.forced, p_deleted: fact.deleted,
        });
        if (plan === 'ignore') return { stored: false, resync: false };
        resync = plan === 'resync';
      }
      let resources: PathedResource[] = [];
      if (scope.repositoryId && toChangeRecord(fact)?.paths.length) {
        resources = cache.get(scope.repositoryId) ?? (await loadResources(db, scope.repositoryId));
        cache.set(scope.repositoryId, resources);
      }
      return { stored: await writeFact(db, scope.workspaceId, scope.repositoryId, fact, resources), resync };
    },
    async setInstallationStatus(id, status) {
      await call(db, 'set_installation_status', { p_external_id: id, p_status: status });
    },
    async setRepositoryStatus(installationId, repoId, status) {
      if (status === 'active' || status === 'access-removed') await call(db, 'set_repository_status', { p_external_installation: installationId, p_provider_repo_id: repoId, p_status: status });
    },
  };
}

/** SyncRunnerStore on the Data API: claims are exclusive and leased, results are saved in one function call. */
export function createRunnerStore(db: ServiceDb, scope?: { repositoryId: string; userId: string }): SyncRunnerStore {
  return {
    async claim(worker, leaseSeconds) {
      // A composite RPC may be represented as a single row or a one-row result set.
      const response = scope
        ? await call<Row | Row[] | null>(db, 'claim_repository_sync_job', { p_worker: worker, p_lease_seconds: leaseSeconds, p_repository: scope.repositoryId, p_user: scope.userId })
        : await call<Row | Row[] | null>(db, 'claim_sync_job', { p_worker: worker, p_lease_seconds: leaseSeconds });
      const job = Array.isArray(response) ? response[0] : response;
      if (!job?.id) return null;
      return { jobId: str(job.id), repositoryId: str(job.repository_id), kind: str(job.kind), attempts: Number(job.attempts ?? 1) } satisfies Claimed;
    },
    async target(repositoryId) {
      const t = await call<Row | null>(db, 'sync_target', { p_repository: repositoryId });
      if (!t || !t.full_name) return null;
      const [owner = '', repo = ''] = str(t.full_name).split('/');
      const projects = Array.isArray(t.projects) ? (t.projects as Row[]).map((p) => ({ orgLogin: str(p.org_login), number: Number(p.number) })) : [];
      const info: TargetInfo = {
        target: { owner, repo, repoId: Number(t.provider_repo_id), installationId: Number(t.installation_external_id), defaultBranch: typeof t.default_branch === 'string' ? t.default_branch : null, contentInspection: t.content_inspection === true, projects,
          branches: Array.isArray(t.branches) ? t.branches.map(str) : [] },
        workspaceId: str(t.workspace_id), repositoryStatus: str(t.status) as RepoStatus, installationStatus: str(t.installation_status) as TargetInfo['installationStatus'],
      };
      return info;
    },
    async saveFacts(info, repositoryId, facts) {
      const resources = await loadResources(db, repositoryId);
      let stored = 0;
      for (const f of facts) if (await writeFact(db, info.workspaceId, repositoryId, f, resources)) stored += 1;
      return stored;
    },
    async saveManifest(repositoryId, manifest: Manifest) {
      await call(db, 'save_manifest_graph', {
        p_repository: repositoryId,
        p_resources: manifest.resources.map(({ id, kind, label, paths }) => ({ id, kind, label, paths })),
        p_dependencies: manifest.dependencies.map(({ from, to, kind, evidence }) => ({ from_id: from, to_id: to, kind, evidence })),
      });
    },
    async saveResult(_info, repositoryId, out: SyncOutput, sources) {
      const docs = out.coverage.find((c) => c.kind === 'docs');
      await call(db, 'save_sync_result', {
        p_repository: repositoryId, p_head_sha: out.headSha, p_default_branch: out.repository.defaultBranch, p_visibility: out.repository.visibility,
        p_resources: out.resources.map((r) => ({ stable_key: r.stableKey, kind: r.kind, label: r.label, paths: r.paths })),
        // Resources that left a complete tree are archived; an incomplete read never archives anything.
        p_archive_missing: docs?.status === 'covered',
        p_sources: sources.map((s) => ({ kind: s.kind, state: s.state, last_success_at: s.lastSuccessAt, scope_note: s.scopeNote, omissions: s.omissions, next_action: s.nextAction })),
        p_capabilities: Object.fromEntries(out.coverage.map((c) => [c.kind, c.status])),
      });
    },
    async markBlocked(repositoryId, state, nextAction, note) {
      await call(db, 'mark_sources', { p_repository: repositoryId, p_state: state, p_next_action: nextAction, p_note: note });
    },
    async finish(job, worker, result) {
      return (await call<string>(db, 'finish_sync_job', { p_job: job.jobId, p_worker: worker, p_ok: result.ok, p_error: result.error ?? null, p_cursor: null })) as 'succeeded' | 'queued' | 'failed' | 'lost-claim';
    },
  };
}
