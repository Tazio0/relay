import { planRefUpdate } from './apply.ts';
import type { Fact } from './facts.ts';
import type { DeliveryState, RepoStatus, Scope, WebhookStore } from './store.ts';

type Repo = { workspaceId: string; repositoryId: string; installationId: number; repoId: number; status: RepoStatus; refs: Map<string, string | null> };

/** In-memory WebhookStore. It encodes the same idempotency rules as the SQL, for contract tests. */
export function createMemoryStore() {
  const deliveries = new Map<string, 'accepted' | 'processed' | 'ignored' | 'failed'>();
  const repos: Repo[] = [];
  const projects = new Map<string, Scope[]>();
  const facts = new Map<string, Fact>();
  const resyncs: { repositoryId: string; reason: string }[] = [];
  const installations = new Map<number, 'active' | 'suspended' | 'removed'>();

  const store: WebhookStore = {
    async recordDelivery(d) {
      const prev = deliveries.get(d.deliveryId);
      if (prev === 'processed' || prev === 'ignored') return 'duplicate' satisfies DeliveryState;
      deliveries.set(d.deliveryId, 'accepted');
      return prev ? 'retry' : 'new';
    },
    async finishDelivery(id, status) { deliveries.set(id, status); },
    async resolveScopes(q) {
      if (q.projectNodeId) return projects.get(q.projectNodeId) ?? [];
      return repos
        .filter((r) => r.repoId === q.repoId && r.installationId === q.installationId && installations.get(r.installationId) !== 'removed' && installations.get(r.installationId) !== 'suspended')
        .map((r) => ({ workspaceId: r.workspaceId, repositoryId: r.repositoryId, status: r.status }));
    },
    async applyFact(scope, fact) {
      const key = `${scope.workspaceId}|${fact.factKey}`;
      const repo = repos.find((r) => r.repositoryId === scope.repositoryId);
      let resync = false;
      if (fact.type === 'ref-update' && repo) {
        const plan = planRefUpdate({ monitored: repo.refs.has(fact.ref), head: repo.refs.get(fact.ref) ?? null }, fact);
        if (plan.action === 'ignore') return { stored: false, resync: false };
        if (plan.action === 'resync') { resync = true; resyncs.push({ repositoryId: repo.repositoryId, reason: plan.reason }); }
        if (plan.action === 'record' && fact.after) repo.refs.set(fact.ref, fact.after);
        if (plan.action === 'drop') repo.refs.delete(fact.ref);
      }
      if (facts.has(key)) return { stored: false, resync };
      facts.set(key, fact);
      return { stored: true, resync };
    },
    async setInstallationStatus(id, status) { installations.set(id, status); },
    async setRepositoryStatus(installationId, repoId, status) {
      for (const r of repos) if (r.installationId === installationId && r.repoId === repoId) r.status = status;
    },
  };
  return {
    store,
    deliveries, facts, resyncs, installations,
    addRepository(r: { workspaceId: string; repositoryId: string; installationId: number; repoId: number; status?: RepoStatus; refs?: Record<string, string | null> }) {
      repos.push({ ...r, status: r.status ?? 'active', refs: new Map(Object.entries(r.refs ?? {})) });
      installations.set(r.installationId, 'active');
    },
    addProject(projectNodeId: string, scope: Scope) { projects.set(projectNodeId, [...(projects.get(projectNodeId) ?? []), scope]); },
    repo(repositoryId: string) { return repos.find((r) => r.repositoryId === repositoryId); },
  };
}
