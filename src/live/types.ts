import type { Monitor } from '../domain/branch.ts';
import type { InboxState } from './notifications.ts';
// Rows as the Data API returns them (snake_case, only the columns the screens use).

export type Role = 'owner' | 'lead' | 'contributor' | 'viewer';
export const ROLES: readonly Role[] = ['owner', 'lead', 'contributor', 'viewer'];

export type WorkspaceRow = { id: string; name: string; created_at: string };
export type MembershipRow = { workspace_id: string; role: Role; display_name: string; can_connect_repos: boolean };
export type MemberRow = { user_id: string; role: Role; display_name: string; scope_all: boolean; can_connect_repos: boolean; version: number };
export type JoinLinkRow = { id: string; role: string; created_at: string; expires_at: string; max_uses: number; use_count: number; revoked_at: string | null };
export type RepoRow = { id: string; provider?: 'github'; provider_repo_id: number; full_name: string; visibility: string; default_branch: string | null; status: string; content_inspection: boolean; last_sync_at: string | null; installation_id: string; version: number };
export type InstallationRow = { id: string; account_login: string; status: string };
export type SourceRow = { repository_id: string | null; kind: string; state: string; last_success_at: string | null; scope_note: string | null; omissions: string[]; next_action: string | null; updated_at: string };
export type ResourceRow = { id: string; repository_id: string | null; stable_key: string; kind: string; label: string; paths: string[]; owner_user_id: string | null; archived_at: string | null };
export type DependencyRow = { id: string; from_resource: string; to_resource: string; kind: string; confidence: 'confirmed' | 'inferred'; status: 'proposed' | 'active' | 'rejected' | 'retired'; evidence: string; version: number };
export type ChangeRow = { id: string; repository_id: string | null; fact_key: string; kind: string; ref: string | null; head_sha: string | null; summary: string | null; resource_ids: string[]; occurred_at: string; created_at?: string };
export type ChangeReviewRow = { id: string; release_id: string; change_id: string; reviewed_by: string; reason: string; created_at: string };
export type ActivityRow = { id: number; repository_id: string | null; actor: string | null; kind: string; summary: string; created_at: string };
export type ReleaseRow = { candidate_version?: number | null; id: string; name: string; policy_version: number; status: string; version: number; created_at?: string };
export type ReleaseRepoRow = { release_id: string; repository_id: string; ref: string; head_sha: string | null };
export type GateRow = { id: string; release_id: string; key: string; name: string; kind: 'check' | 'manual'; required: boolean; check_identity: Record<string, unknown>; depends_on: string[]; policy_version: number };
export type RecordRow = { candidate_version?: number | null; id: string; release_id: string; gate_id: string; repository_id: string | null; revision: string; policy_version: number; run_id: string; attempt: number; outcome: string; started_at: string; completed_at: string | null; source_url: string | null; recorded_by: string | null; created_at: string; provider_ref?: string | null };
export type FindingRow = { id: string; release_id: string; key: string; kind: string; title: string; gating: boolean; reviewed_by: string | null; reviewed_at: string | null };
export type SignoffRow = { candidate_version?: number | null; id: string; release_id: string; gate_id: string; revision: string; policy_version: number; decision: 'approve' | 'decline'; based_on: string[]; user_id: string; created_at: string };
export type PlanRow = { id: string; release_id: string; analysis_id: string | null; strategy_id: string; analysis_key: string; status: 'proposed' | 'approved' | 'superseded' | 'cancelled'; approved_by: string | null; approved_at: string | null; created_by: string | null; created_at: string; version: number };
export type TaskRow = { id: string; plan_id: string; key: string; title: string; owner_user_id: string | null; resource_id: string | null; minutes: number | null; status: 'todo' | 'doing' | 'done' | 'cancelled'; help_requested: boolean; after_keys: string[]; completed_by: string | null; completed_at: string | null; updated_at: string; version: number };
export type CommentRow = { id: number; task_id: string; author: string; body: string; created_at: string };

/** Everything the workspace screens show, as of `fetchedAt`. */
export type Snapshot = {
  monitors?: Monitor[];
  inbox?: InboxState | null;
  workspace: { id: string; name: string };
  meId: string;
  me: MemberRow;
  members: MemberRow[];
  joinLinks: JoinLinkRow[];
  installations: InstallationRow[];
  expiredAccess?: boolean;
  repositories: RepoRow[];
  sources: SourceRow[];
  resources: ResourceRow[];
  dependencies: DependencyRow[];
  changes: ChangeRow[];
  changeReviews?: ChangeReviewRow[];
  activity: ActivityRow[];
  releases: ReleaseRow[];
  releaseRepos: ReleaseRepoRow[];
  gates: GateRow[];
  records: RecordRow[];
  findings: FindingRow[];
  signoffs: SignoffRow[];
  plans: PlanRow[];
  tasks: TaskRow[];
  /** Releases for which some input is hidden from this person. */
  restricted: string[];
  /** Tables that hit the row cap: what is shown is not everything. */
  truncated: string[];
  fetchedAt: string;
};

/** The part of a snapshot that changes while people work. */
export type LivePart = Pick<Snapshot, 'monitors' | 'inbox' | 'members' | 'expiredAccess' | 'repositories' | 'sources' | 'changes' | 'changeReviews' | 'activity' | 'records' | 'findings' | 'signoffs' | 'plans' | 'tasks' | 'restricted' | 'truncated' | 'fetchedAt'>;
