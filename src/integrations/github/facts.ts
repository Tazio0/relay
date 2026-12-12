/** Minimal normalised records. Raw payloads, diffs, logs and commit bodies are never kept. */
export type Outcome = 'success' | 'failure' | 'cancelled' | 'skipped' | 'neutral' | 'pending';

type Base = { factKey: string; occurredAt: string; installationId: number | null; repoId: number | null; repoFullName: string | null };

export type Fact = Base & (
  | { type: 'ref-update'; ref: string; refKind: 'branch' | 'tag'; before: string | null; after: string | null; created: boolean; deleted: boolean; forced: boolean; paths: string[]; pathsTruncated: boolean; summary: string }
  | { type: 'pull-request'; number: number; state: 'open' | 'closed' | 'merged'; draft: boolean; title: string; baseRef: string; baseSha: string | null; headRef: string; headSha: string | null; mergeSha: string | null; linkedIssues: number[]; paths: string[]; pathsTruncated: boolean }
  | { type: 'issue'; number: number; state: 'open' | 'closed'; title: string; labels: string[]; assignees: string[]; milestone: number | null; action: string }
  | { type: 'milestone'; number: number; state: 'open' | 'closed'; title: string }
  | { type: 'check'; source: 'check_run' | 'check_suite' | 'status' | 'workflow_run'; name: string; headSha: string; outcome: Outcome; runId: string; attempt: number; url: string | null; completedAt: string | null; workflowId?: number; headRef?: string; startedAt?: string; updatedAt?: string }
  | { type: 'release'; action: string; tag: string; name: string | null; draft: boolean; prerelease: boolean; publishedAt: string | null; targetSha: string | null; targetCommitish: string | null }
  | { type: 'repository'; action: string; visibility: 'public' | 'private' | 'internal' | null; archived: boolean; defaultBranch: string | null; newFullName: string | null }
  | { type: 'installation'; action: string; account: string | null; repoIds: number[] }
  | { type: 'installation-repositories'; action: 'added' | 'removed'; repos: { id: number; fullName: string }[] }
  | { type: 'wiki'; pageName: string; title: string; action: string; htmlUrl: string | null; sha: string | null }
  | { type: 'project-item'; action: string; orgLogin: string | null; projectNodeId: string; itemNodeId: string; contentType: string | null; contentNodeId: string | null; field: { name: string; from: string | null; to: string | null } | null }
);

export type FactType = Fact['type'];
export type Normalised = { facts: Fact[] } | { ignored: string } | { invalid: string };
