import { uuid } from './nav.ts';
import type { ReportRow } from '../domain/project.ts';
import type { Card, Rating, Message } from '../domain/suggestions.ts';
import type { Monitor } from '../domain/branch.ts';
import { initialInbox, type AlertSettings, type InboxState } from './notifications.ts';
import type { Manifest } from '../domain/manifest.ts';
import { fail, friendlyError, ok, type Res } from './errors.ts';

type DbErrorLike = { message: string; code?: string };
import type {
  ActivityRow, ChangeReviewRow, ChangeRow, CommentRow, DependencyRow, FindingRow, GateRow, InstallationRow, JoinLinkRow, LivePart, MemberRow, MembershipRow, PlanRow, RecordRow,
  ReleaseRepoRow, ReleaseRow, RepoRow, ResourceRow, Role, SignoffRow, Snapshot, SourceRow, TaskRow, WorkspaceRow,
} from './types.ts';

type Row = Record<string, unknown>;
type Out<T> = PromiseLike<{ data: T | null; error: DbErrorLike | null }>;

/** The slice of the PostgREST-compatible Data API client that Relay uses. A fake with this shape drives the tests. */
export interface Query extends Out<Row[]> {
  eq(column: string, value: unknown): Query;
  in(column: string, values: readonly unknown[]): Query;
  order(column: string, options?: { ascending?: boolean }): Query;
  limit(count: number): Query;
  range(from: number, to: number): Query;
  select(columns?: string): Query;
}
export interface DataClient {
  from(table: string): { select(columns: string): Query; insert(values: Row | Row[]): Query; update(values: Row): Query; delete(): Query };
  rpc(fn: string, args?: Row): Out<unknown>;
}

const PAGE = 1000;
const MAX_PAGES = 10;

async function run<T>(q: Out<T>): Promise<Res<T>> {
  try {
    const { data, error } = await q;
    if (error) return { ok: false, error: friendlyError(error) };
    return ok(data as T);
  } catch (e) {
    return { ok: false, error: friendlyError({ message: e instanceof Error ? e.message : String(e) }) };
  }
}

/** Reads every page (up to the cap) in a stable order. Truncation is reported, never hidden. */
async function all<T>(make: () => Query, table: string, truncated: string[], orderBy = 'id'): Promise<Res<T[]>> {
  const out: T[] = [];
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const r = await run(make().order(orderBy).range(page * PAGE, page * PAGE + PAGE - 1));
    if (!r.ok) return r;
    const rows = (r.data ?? []) as T[];
    out.push(...rows);
    if (rows.length < PAGE) return ok(out);
  }
  truncated.push(table);
  return ok(out);
}

const COLS = {
  member: 'user_id,role,display_name,scope_all,can_connect_repos,version',
  joinLink: 'id,role,created_at,expires_at,max_uses,use_count,revoked_at',
  installation: 'id,account_login,status',
  repo: 'id,provider,provider_repo_id,full_name,visibility,default_branch,status,content_inspection,last_sync_at,installation_id,version',
  source: 'repository_id,kind,state,last_success_at,scope_note,omissions,next_action,updated_at',
  resource: 'id,repository_id,stable_key,kind,label,paths,owner_user_id,archived_at',
  dependency: 'id,from_resource,to_resource,kind,confidence,status,evidence,version',
  change: 'id,repository_id,fact_key,kind,ref,head_sha,summary,resource_ids,occurred_at,created_at',
  changeReview: 'id,release_id,change_id,reviewed_by,reason,created_at',
  activity: 'id,repository_id,actor,kind,summary,created_at',
  release: 'id,candidate_version,name,policy_version,status,version,created_at',
  releaseRepo: 'release_id,repository_id,ref,head_sha',
  gate: 'id,release_id,key,name,kind,required,check_identity,depends_on,policy_version',
  record: 'id,candidate_version,release_id,gate_id,repository_id,revision,policy_version,run_id,attempt,outcome,started_at,completed_at,source_url,recorded_by,created_at,provider_ref',
  finding: 'id,release_id,key,kind,title,gating,reviewed_by,reviewed_at',
  signoff: 'id,candidate_version,release_id,gate_id,revision,policy_version,decision,based_on,user_id,created_at',
  plan: 'id,release_id,analysis_id,strategy_id,analysis_key,status,approved_by,approved_at,created_by,created_at,version',
  task: 'id,plan_id,key,title,owner_user_id,resource_id,minutes,status,help_requested,after_keys,completed_by,completed_at,updated_at,version',
  comment: 'id,task_id,author,body,created_at',
} as const;

export type ManifestImportResult = { resources: number; dependencies: number };

export function createLiveApi(db: DataClient) {
  const ws = (id: string) => (q: Query) => q.eq('workspace_id', id);

  // Team feeds can get a new member's contribution before the next workspace refresh.
  async function rosterFor(workspace: string, members: MemberRow[], ids: (string | null)[]) {
    const known = new Set(members.map(m => m.user_id));
    if (ids.every(id => !id || known.has(id))) return ok(members);
    return all<MemberRow>(() => ws(workspace)(db.from('memberships').select(COLS.member)), 'memberships', [], 'user_id');
  }

  async function liveTables(workspaceId: string, truncated: string[]) {
    const scope = ws(workspaceId);
    const [monitors, inbox, members, repositories, access, sources, changes, changeReviews, activity, records, findings, signoffs, plans, tasks] = await Promise.all([
      all<Monitor>(() => scope(db.from('branch_monitors').select('repository_id,branch,version,policy,evidence,observed_at')), 'branch_monitors', truncated,'repository_id'),
      run(scope(db.from('workspace_notifications').select('changes,failures,activity,muted,seen')).limit(1) as Out<InboxState[]>),
      all<MemberRow>(() => scope(db.from('memberships').select(COLS.member)), 'memberships', truncated, 'user_id'),
      all<RepoRow>(() => scope(db.from('repositories').select(COLS.repo)), 'repositories', truncated),
      // Row policies only return this person's checks. Never attach hidden IDs to the snapshot.
      run(scope(db.from('repo_entitlements').select('repository_id,expires_at'))
        .order('expires_at', { ascending: true }).limit(PAGE) as Out<{repository_id: string; expires_at: string}[]>),
      all<SourceRow>(() => scope(db.from('sources').select(COLS.source)), 'sources', truncated),
      all<ChangeRow>(() => scope(db.from('change_events').select(COLS.change)), 'change_events', truncated),
      all<ChangeReviewRow>(() => scope(db.from('release_change_reviews').select(COLS.changeReview)), 'release_change_reviews', truncated),
      run(scope(db.from('activity').select(COLS.activity)).order('id', { ascending: false }).limit(40)),
      all<RecordRow>(() => scope(db.from('verification_records').select(COLS.record)), 'verification_records', truncated),
      all<FindingRow>(() => scope(db.from('findings').select(COLS.finding)), 'findings', truncated),
      all<SignoffRow>(() => scope(db.from('signoffs').select(COLS.signoff)), 'signoffs', truncated),
      all<PlanRow>(() => scope(db.from('recovery_plans').select(COLS.plan)), 'recovery_plans', truncated),
      all<TaskRow>(() => scope(db.from('plan_tasks').select(COLS.task)), 'plan_tasks', truncated),
    ]);
    for (const r of [monitors, members, repositories, sources, changes, changeReviews, activity, records, findings, signoffs, plans, tasks]) if (!r.ok) return r;
    const visibleRepos = (repositories as { data: RepoRow[] }).data;
    const visibleIds = new Set(visibleRepos.map(repo => repo.id));
    const now = Date.now();
    const expiredAccess = access.ok && !!access.data?.some(row =>
      !visibleIds.has(row.repository_id) && Date.parse(row.expires_at) <= now);
    return ok({
      expiredAccess,
      monitors: (monitors as {data: Monitor[]}).data,
      inbox: inbox.ok ? (inbox.data?.[0] ?? initialInbox) : null,
      members: (members as { data: MemberRow[] }).data, repositories: visibleRepos, sources: (sources as { data: SourceRow[] }).data,
      changes: (changes as { data: ChangeRow[] }).data, changeReviews: (changeReviews as { data: ChangeReviewRow[] }).data, activity: ((activity as { data: Row[] | null }).data ?? []) as unknown as ActivityRow[],
      records: (records as { data: RecordRow[] }).data, findings: (findings as { data: FindingRow[] }).data, signoffs: (signoffs as { data: SignoffRow[] }).data,
      plans: (plans as { data: PlanRow[] }).data, tasks: (tasks as { data: TaskRow[] }).data,
    });
  }

  async function restrictedReleases(workspaceId: string, releaseIds: readonly string[]): Promise<string[]> {
    if (!releaseIds.length) return [];
    const r = await run(db.rpc('restricted_releases', { p_workspace: workspaceId, p_releases: [...releaseIds] }) as Out<string[]>);
    return r.ok && Array.isArray(r.data) ? r.data : [...releaseIds];
  }

  return {
    diagnostics(workspace:string,repository:string){
      return run(ws(workspace)(db.from('import_diagnostics').select('repository_id,report,checked_at')).eq('repository_id',repository).limit(1) as Out<ReportRow[]>);
    },
    async setInspection(repo:RepoRow,enabled:boolean) {
      const r=await run(db.from('repositories').update({content_inspection:enabled,version:repo.version}).eq('id',repo.id).select('id') as Out<Row[]>);
      if(!r.ok)return r;
      return r.data.length===1?ok(null):fail('Only a connection manager can change inspection.');
    },
    async teamBoard(workspace:string,members:MemberRow[]) {
      const truncated:string[]=[];
      const [cards,feedback]=await Promise.all([
        all<Card>(()=>ws(workspace)(db.from('team_cards').select('id,version,title,detail,lane,priority,assignee,creator,resolution,updated_at')), 'team_cards',truncated),
        run(ws(workspace)(db.from('fix_feedback').select('card_id,source_id,helpful')).limit(PAGE) as Out<Rating[]>),
      ]);
      if(!cards.ok)return cards;
      if(!feedback.ok)return feedback;
      const roster = await rosterFor(workspace, members, cards.data.map(card => card.assignee));
      if (!roster.ok) return roster;
      return ok({cards:cards.data,ratings:feedback.data,truncated:truncated.length>0,members:roster.data});
    },
    saveCard(workspace:string,card:Card) {
      return run(db.rpc('save_team_card',{p_workspace:workspace,p_id:card.id||null,p_version:card.version,p_title:card.title,
        p_detail:card.detail,p_assignee:card.assignee,p_priority:card.priority,p_resolution:card.resolution,p_lane:card.lane}) as Out<string>);
    },
    rateFix(workspace:string,card:string|null,source:string|null,helpful:boolean|null) {
      return run(db.rpc('rate_fix',{p_workspace:workspace,p_card:card,p_source:source,p_helpful:helpful}) as Out<null>);
    },
    async messages(workspace:string,limit:number,members:MemberRow[]) {
      const messages = await run(ws(workspace)(db.from('team_messages').select('id,author,body,reply_to,created_at'))
        .order('created_at',{ascending:false}).limit(limit) as Out<Message[]>);
      if (!messages.ok) return messages;
      const roster = await rosterFor(workspace, members, messages.data.map(m => m.author));
      if (!roster.ok) return roster;
      return ok({messages:messages.data,members:roster.data});
    },
    sendMessage(workspace:string,body:string,reply:string|null) {
      return run(db.rpc('send_team_message',{p_workspace:workspace,p_body:body,p_reply:reply}) as Out<string>);
    },
    async configureNotifications(workspace: string, settings: AlertSettings): Promise<Res<null>> {
      return run(db.rpc('configure_notifications',{ p_workspace:workspace, p_changes:settings.changes,
        p_failures:settings.failures, p_activity:settings.activity, p_muted:settings.muted }) as Out<null>);
    },
    async readNotifications(workspace: string, keys: string[]): Promise<Res<null>> {
      return run(db.rpc('read_notifications',{ p_workspace:workspace, p_keys:keys }) as Out<null>);
    },
    async tutorialSeen(meId: string): Promise<Res<boolean>> {
      const r = await run(db.from('tutorial_progress').select('outcome').eq('user_id', meId).limit(1));
      return r.ok ? ok((r.data ?? []).length > 0) : r;
    },
    async finishTutorial(outcome: 'completed' | 'skipped'): Promise<Res<null>> {
      return run(db.rpc('finish_tutorial', { p_outcome: outcome }) as Out<null>);
    },
    // ------------------------------------------------------------------ workspaces
    async listWorkspaces(meId: string): Promise<Res<{ id: string; name: string; role: Role; displayName: string; canConnect: boolean }[]>> {
      const mine = await run(db.from('memberships').select('workspace_id,role,display_name,can_connect_repos').eq('user_id', meId) as Out<MembershipRow[]>);
      if (!mine.ok) return mine;
      const rows = mine.data ?? [];
      if (rows.length === 0) return ok([]);
      const spaces = await run(db.from('workspaces').select('id,name,created_at').in('id', rows.map((r) => r.workspace_id)).order('created_at') as Out<WorkspaceRow[]>);
      if (!spaces.ok) return spaces;
      const byId = new Map((spaces.data ?? []).map((w) => [w.id, w]));
      return ok(rows.flatMap((m) => {
        const w = byId.get(m.workspace_id);
        return w ? [{ id: w.id, name: w.name, role: m.role, displayName: m.display_name, canConnect: m.can_connect_repos }] : [];
      }));
    },
    async createWorkspace(name: string, displayName: string): Promise<Res<string>> {
      if (!name.trim() || !displayName.trim()) return fail('Give the workspace a name and say what to call you.');
      const r = await run(db.rpc('create_workspace', { p_name: name.trim(), p_display_name: displayName.trim() }) as Out<string>);
      if (!r.ok) return r;
      return typeof r.data === 'string' && uuid.test(r.data) ? r : fail('Could not confirm the new workspace. Check your workspace list before retrying.', 'invalid-workspace');
    },
    async redeemJoinLink(token: string, displayName: string): Promise<Res<string>> {
      if (!token.trim() || !displayName.trim()) return fail('Paste the join link and say what to call you.');
      const r = await run(db.rpc('redeem_join_link', { p_token: token.trim(), p_display_name: displayName.trim() }) as Out<string>);
      if (!r.ok) return r;
      return typeof r.data === 'string' && uuid.test(r.data) ? ok(r.data) :
        fail('Could not confirm membership. Check your workspace list before trying again.');
    },

    async snapshotKey(workspaceId: string): Promise<Res<string>> {
      return run(db.rpc('workspace_snapshot_key', { p_workspace: workspaceId }) as Out<string>);
    },
    // ------------------------------------------------------------------ snapshot
    async loadSnapshot(workspaceId: string, meId: string): Promise<Res<Snapshot>> {
      const truncated: string[] = [];
      const scope = ws(workspaceId);
      const [space, live, links, installs, resources, deps, releases, releaseRepos, gates] = await Promise.all([
        run(db.from('workspaces').select('id,name,created_at').eq('id', workspaceId) as Out<WorkspaceRow[]>),
        liveTables(workspaceId, truncated),
        run(scope(db.from('join_links').select(COLS.joinLink)).order('created_at', { ascending: false }).limit(50) as Out<JoinLinkRow[]>),
        run(scope(db.from('provider_installations').select(COLS.installation)).limit(50) as Out<InstallationRow[]>),
        all<ResourceRow>(() => scope(db.from('resources').select(COLS.resource)), 'resources', truncated),
        all<DependencyRow>(() => scope(db.from('dependencies').select(COLS.dependency)), 'dependencies', truncated),
        run(scope(db.from('releases').select(COLS.release)).order('created_at', { ascending: false }).limit(50) as Out<ReleaseRow[]>),
        run(scope(db.from('release_repositories').select(COLS.releaseRepo)).limit(500) as Out<ReleaseRepoRow[]>),
        all<GateRow>(() => scope(db.from('release_gates').select(COLS.gate)), 'release_gates', truncated),
      ]);
      for (const r of [space, live, links, installs, resources, deps, releases, releaseRepos, gates]) if (!r.ok) return r;
      const w = (space as { data: WorkspaceRow[] | null }).data?.[0];
      const l = (live as { data: Awaited<ReturnType<typeof liveTables>> extends infer X ? (X extends { data: infer D } ? D : never) : never }).data;
      const me = l.members.find((m) => m.user_id === meId);
      if (!w || !me) return fail('You are not a member of this workspace, or it no longer exists.', 'not-member');
      const releaseRows = ((releases as { data: ReleaseRow[] | null }).data ?? []);
      if (((releaseRepos as { data: ReleaseRepoRow[] | null }).data ?? []).length >= 500) truncated.push('release_repositories');
      return ok({
        workspace: { id: w.id, name: w.name }, meId, me, monitors:l.monitors, members: l.members, inbox: l.inbox,
        joinLinks: me.role === 'owner' ? ((links as { data: JoinLinkRow[] | null }).data ?? []) : [],
        installations: (installs as { data: InstallationRow[] | null }).data ?? [],
        expiredAccess: l.expiredAccess, repositories: l.repositories, sources: l.sources, resources: (resources as { data: ResourceRow[] }).data, dependencies: (deps as { data: DependencyRow[] }).data,
        changes: l.changes, changeReviews: l.changeReviews, activity: l.activity, releases: releaseRows, releaseRepos: (releaseRepos as { data: ReleaseRepoRow[] | null }).data ?? [],
        gates: (gates as { data: GateRow[] }).data, records: l.records, findings: l.findings, signoffs: l.signoffs, plans: l.plans, tasks: l.tasks,
        restricted: await restrictedReleases(workspaceId, releaseRows.map((r) => r.id)), truncated, fetchedAt: new Date().toISOString(),
      });
    },
    /** The dynamic subset, polled while a workspace is open. */
    async loadLive(workspaceId: string, releaseIds: readonly string[]): Promise<Res<LivePart>> {
      const truncated: string[] = [];
      const live = await liveTables(workspaceId, truncated);
      if (!live.ok) return live;
      return ok({ ...live.data, restricted: await restrictedReleases(workspaceId, releaseIds), truncated, fetchedAt: new Date().toISOString() });
    },
    async loadComments(taskIds: readonly string[]): Promise<Res<CommentRow[]>> {
      if (taskIds.length === 0) return ok([]);
      const r = await run(db.from('task_comments').select(COLS.comment).in('task_id', taskIds).order('id', { ascending: false }).limit(500) as Out<CommentRow[]>);
      return r.ok ? ok([...(r.data ?? [])].reverse()) : r;
    },

    async reviewReleaseChange(workspaceId: string, releaseId: string, changeId: string, reason: string): Promise<Res<null>> {
      if (!reason.trim() || reason.trim().length > 500) return fail('Give a reason of 1 to 500 characters.');
      const r = await run(db.from('release_change_reviews').insert({ workspace_id: workspaceId, release_id: releaseId, change_id: changeId, reason: reason.trim() }).select('id') as Out<Row[]>);
      return r.ok ? ((r.data ?? []).length ? ok(null) : fail('Nothing was recorded.')) : r;
    },

    // ------------------------------------------------------------------ members
    async createJoinLink(workspaceId: string, role: Exclude<Role, 'owner'>, hours: number, maxUses: number): Promise<Res<{ id: string; token: string; expiresAt: string }>> {
      if (!Number.isInteger(hours) || !Number.isInteger(maxUses) || hours < 1 || hours > 720 || maxUses < 1 || maxUses > 100)
        return fail('Use whole numbers from 1 to 720 hours and 1 to 100 people.');
      const r = await run(db.rpc('create_join_link', { p_workspace: workspaceId, p_role: role, p_hours: hours, p_max_uses: maxUses }) as Out<{ id: string; token: string; expires_at: string }[]>);
      if (!r.ok) return r;
      const row = r.data?.[0];
      return row ? ok({ id: row.id, token: row.token, expiresAt: row.expires_at }) : fail('The link was not created. Try again.');
    },
    async revokeJoinLink(id: string): Promise<Res<null>> {
      const r = await run(db.rpc('revoke_join_link', { p_link: id }) as Out<null>);
      return r.ok ? ok(null) : r;
    },
    async getMemberScope(workspaceId: string, userId: string): Promise<Res<string[]>> {
      const cut: string[] = [];
      const rows = await all<{repository_id: string}>(() => db.from('membership_scopes').select('repository_id')
        .eq('workspace_id', workspaceId).eq('user_id', userId), 'membership_scopes', cut, 'repository_id');
      if (!rows.ok) return rows;
      return cut.length ? fail('Could not load every repository grant.') : ok(rows.data.map(r => r.repository_id));
    },
    async saveMemberAccess(workspaceId: string, member: MemberRow, role: Role, canConnect: boolean, scopeAll: boolean, repositories: string[]): Promise<Res<null>> {
      return run(db.rpc('save_member_access', {
        p_workspace: workspaceId, p_user: member.user_id, p_version: member.version, p_role: role,
        p_can_connect: canConnect, p_scope_all: scopeAll, p_repositories: repositories,
      }) as Out<null>);
    },
    async setMemberAccess(workspaceId: string, userId: string, role: Role, canConnect: boolean, scopeAll: boolean): Promise<Res<null>> {
      const r = await run(db.rpc('set_member_access', { p_workspace: workspaceId, p_user: userId, p_role: role, p_can_connect: canConnect, p_scope_all: scopeAll }) as Out<null>);
      return r.ok ? ok(null) : r;
    },
    async setMemberScope(workspaceId: string, userId: string, repositoryIds: readonly string[]): Promise<Res<null>> {
      const r = await run(db.rpc('set_member_scope', { p_workspace: workspaceId, p_user: userId, p_repositories: [...repositoryIds] }) as Out<null>);
      return r.ok ? ok(null) : r;
    },
    async removeMember(workspaceId: string, member: MemberRow): Promise<Res<null>> {
      const r = await run(db.rpc('remove_member_if_current', {
        p_workspace: workspaceId, p_user: member.user_id, p_version: member.version,
      }) as Out<null>);
      return r.ok ? ok(null) : r;
    },
    async renameSelf(workspaceId: string, userId: string, displayName: string, version: number): Promise<Res<null>> {
      if (!displayName.trim()) return fail('Say what to call you.');
      const r = await run(db.from('memberships').update({ display_name: displayName.trim(), version }).eq('workspace_id', workspaceId).eq('user_id', userId).select('user_id') as Out<Row[]>);
      return r.ok ? ((r.data ?? []).length ? ok(null) : fail('Nothing was changed.')) : r;
    },

    // ------------------------------------------------------------------ repositories
    async canConnect(workspaceId: string): Promise<Res<boolean>> {
      const r = await run(db.rpc('can_connect_repositories', { p_workspace: workspaceId }) as Out<boolean>);
      return r.ok ? ok(r.data === true) : r;
    },
    async linkedProjects(workspaceId: string, installationId: string): Promise<Res<number[]>> {
      const r = await run(db.from('monitored_projects').select('project_number').eq('workspace_id', workspaceId)
        .eq('installation_id', installationId).order('project_number') as Out<{ project_number: number }[]>);
      return r.ok ? ok((r.data ?? []).map(p => p.project_number)) : r;
    },
    async setProjectLink(repositoryId: string, number: number, link: boolean): Promise<Res<null>> {
      if (!Number.isInteger(number) || number < 1 || number > 2147483647) return fail('Enter a valid project number.');
      return run(db.rpc('set_project_link', { p_repository: repositoryId, p_number: number, p_link: link }) as Out<null>);
    },
    async requestSync(repositoryId: string): Promise<Res<boolean>> {
      const r = await run(db.rpc('request_sync', { p_repository: repositoryId, p_kind: 'refresh' }) as Out<string | null>);
      return r.ok ? ok(r.data !== null) : r;
    },
    async disconnectRepository(repositoryId: string, purge: boolean): Promise<Res<null>> {
      const r = await run(db.rpc('disconnect_repository', { p_repository: repositoryId, p_purge: purge }) as Out<null>);
      return r.ok ? ok(null) : r;
    },

    // ------------------------------------------------------------------ graph
    async importManifest(workspaceId: string, manifest: Pick<Manifest, 'resources' | 'dependencies'>, repositoryId: string | null = null): Promise<Res<ManifestImportResult>> {
      if (!manifest.resources.length) return fail('The manifest has no resources.');
      return run(db.rpc('import_graph', {
        p_workspace: workspaceId, p_repository: repositoryId,
        p_graph: { resources: manifest.resources, dependencies: manifest.dependencies },
      }) as Out<ManifestImportResult>);
    },
    async reviewDependency(id: string, version: number, status: 'active' | 'rejected' | 'retired', confidence?: 'confirmed' | 'inferred'): Promise<Res<null>> {
      const patch: Row = { status, version, ...(confidence ? { confidence } : {}) };
      const r = await run(db.from('dependencies').update(patch).eq('id', id).select('id') as Out<Row[]>);
      return r.ok ? ((r.data ?? []).length ? ok(null) : fail('Your role does not allow reviewing links, or the link no longer exists.')) : r;
    },
    async recordManualChange(workspaceId: string, summary: string, resourceIds: readonly string[]): Promise<Res<null>> {
      if (!summary.trim() || resourceIds.length === 0) return fail('Describe what changed and pick at least one resource.');
      const key = `manual:${new Date().toISOString()}:${Math.random().toString(36).slice(2, 8)}`;
      const r = await run(db.from('change_events').insert({ workspace_id: workspaceId, kind: 'manual', fact_key: key, summary: summary.trim().slice(0, 280), resource_ids: [...resourceIds], occurred_at: new Date().toISOString() }).select('id') as Out<Row[]>);
      return r.ok ? ok(null) : r;
    },

    // ------------------------------------------------------------------ recovery and tasks
    async createPlan(workspaceId: string, releaseId: string, strategyId: string, analysisKey: string, meId: string): Promise<Res<{ id: string; version: number }>> {
      const r = await run(db.from('recovery_plans').insert({ workspace_id: workspaceId, release_id: releaseId, strategy_id: strategyId, analysis_key: analysisKey, created_by: meId }).select('id,version') as Out<{ id: string; version: number }[]>);
      if (!r.ok) return r;
      const row = r.data?.[0];
      return row ? ok(row) : fail('The plan was not created. Try again.');
    },
    async approvePlan(planId: string, expectedVersion: number, analysisKey: string, tasks: readonly { key: string; title: string; owner?: string | null; resource_id?: string | null; minutes?: number | null; after?: readonly string[] }[]): Promise<Res<number>> {
      const r = await run(db.rpc('approve_plan', { p_plan: planId, p_expected_version: expectedVersion, p_expected_analysis_key: analysisKey, p_tasks: tasks.map((t) => ({ ...t, after: [...(t.after ?? [])] })) }) as Out<number>);
      return r.ok ? ok(Number(r.data ?? 0)) : r;
    },
    async updateTask(taskId: string, version: number, patch: { status?: TaskRow['status']; help_requested?: boolean; owner_user_id?: string | null; minutes?: number | null }): Promise<Res<TaskRow | null>> {
      const r = await run(db.from('plan_tasks').update({ ...patch, version }).eq('id', taskId).select(COLS.task) as Out<TaskRow[]>);
      if (!r.ok) return r;
      return (r.data ?? []).length ? ok(r.data![0]!) : fail('Your role does not allow changing this task, or it no longer exists.');
    },
    async addComment(workspaceId: string, taskId: string, body: string): Promise<Res<null>> {
      if (!body.trim()) return fail('Write a comment first.');
      if (body.trim().length > 500) return fail('Keep your comment to 500 characters or fewer.');
      const r = await run(db.from('task_comments').insert({ workspace_id: workspaceId, task_id: taskId, body: body.trim() }).select('id') as Out<Row[]>);
      return r.ok ? ok(null) : r;
    },

    // ------------------------------------------------------------------ releases
    async createRelease(workspaceId: string, name: string, meId: string): Promise<Res<string>> {
      if (!name.trim()) return fail('Name the release.');
      const r = await run(db.from('releases').insert({ workspace_id: workspaceId, name: name.trim(), policy_version: 1, created_by: meId }).select('id') as Out<{ id: string }[]>);
      return r.ok ? (r.data?.[0] ? ok(r.data[0].id) : fail('The release was not created. Try again.')) : r;
    },
    async setReleaseRepository(workspaceId: string, releaseId: string, repositoryId: string, ref: string, headSha: string | null): Promise<Res<null>> {
      const sha = headSha && /^[0-9a-f]{40,64}$/.test(headSha) ? headSha : null;
      const existing = await run(db.from('release_repositories').select('release_id').eq('release_id', releaseId).eq('repository_id', repositoryId) as Out<Row[]>);
      if (!existing.ok) return existing;
      if ((existing.data ?? []).length) {
        // A row policy that refuses an UPDATE changes zero rows without raising, so zero rows is a refusal.
        const u = await run(db.from('release_repositories').update({ ref, head_sha: sha }).eq('release_id', releaseId).eq('repository_id', repositoryId).select('release_id') as Out<Row[]>);
        if (!u.ok) return u;
        return (u.data ?? []).length ? ok(null) : fail('Your role in this workspace does not allow that.', '42501');
      }
      const r = await run(db.from('release_repositories').insert({ workspace_id: workspaceId, release_id: releaseId, repository_id: repositoryId, ref, head_sha: sha }).select('release_id') as Out<Row[]>);
      return r.ok ? ok(null) : r;
    },
    async addGate(workspaceId: string, releaseId: string, policyVersion: number, gate: { key: string; name: string; kind: 'check' | 'manual'; checkName: string; dependsOn: readonly string[]; workflowId?: string; repositoryId?: string }): Promise<Res<null>> {
      const r = await run(db.from('release_gates').insert({
        workspace_id: workspaceId, release_id: releaseId, policy_version: policyVersion, key: gate.key, name: gate.name, kind: gate.kind, required: true,
        check_identity: { name: gate.checkName, ...(gate.workflowId && gate.repositoryId ? { source: 'workflow_run', workflow_id: gate.workflowId, repository_id: gate.repositoryId } : {}) }, depends_on: [...gate.dependsOn],
      }).select('id') as Out<Row[]>);
      return r.ok ? ok(null) : r;
    },
    async recordEvidence(workspaceId: string, e: { candidateVersion?: number; releaseId: string; gateId: string; repositoryId: string | null; revision: string; policyVersion: number; runId: string; outcome: 'success' | 'failure' | 'cancelled' | 'skipped' | 'neutral' | 'pending'; sourceUrl: string | null }, meId: string): Promise<Res<null>> {
      const now = new Date().toISOString();
      const r = await run(db.from('verification_records').insert({
        workspace_id: workspaceId, candidate_version: e.candidateVersion ?? null, release_id: e.releaseId, gate_id: e.gateId, repository_id: e.repositoryId, revision: e.revision, policy_version: e.policyVersion, run_id: e.runId,
        attempt: 1, outcome: e.outcome, started_at: now, completed_at: e.outcome === 'pending' ? null : now, source_url: e.sourceUrl, recorded_by: meId,
      }).select('id') as Out<Row[]>);
      return r.ok ? ok(null) : r;
    },
    async reviewFinding(findingId: string, meId: string): Promise<Res<null>> {
      // A refused row policy changes zero rows without raising, so zero rows is a refusal.
      const r = await run(db.from('findings').update({ reviewed_by: meId, reviewed_at: new Date().toISOString() }).eq('id', findingId).select('id') as Out<Row[]>);
      if (!r.ok) return r;
      return (r.data ?? []).length ? ok(null) : fail('Your role in this workspace does not allow that.', '42501');
    },
    async signOff(workspaceId: string, s: { candidateVersion?: number; releaseId: string; gateId: string; revision: string; policyVersion: number; decision: 'approve' | 'decline'; basedOn: readonly string[] }, meId: string): Promise<Res<null>> {
      const r = await run(db.from('signoffs').insert({
        workspace_id: workspaceId, candidate_version: s.candidateVersion ?? null, release_id: s.releaseId, gate_id: s.gateId, revision: s.revision, policy_version: s.policyVersion, decision: s.decision, based_on: [...s.basedOn], user_id: meId,
      }).select('id') as Out<Row[]>);
      return r.ok ? ok(null) : r;
    },
  };
}

export type LiveApi = ReturnType<typeof createLiveApi>;
