-- Relay sources and graph: provider installations, repositories, entitlements, sync state,
-- resources, dependencies and immutable analyses. Every relationship carries the workspace id, so a
-- valid object id from another workspace can never be linked (composite foreign keys).

-- ------------------------------------------------------------------ provider connections
create table public.provider_installations (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  provider text not null default 'github' check (provider = 'github'),
  external_installation_id bigint not null,
  account_login text not null check (char_length(account_login) between 1 and 100),
  status text not null default 'active' check (status in ('active', 'suspended', 'removed')),
  permissions jsonb not null default '{}'::jsonb,
  connected_by text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (workspace_id, id),
  unique (workspace_id, provider, external_installation_id)
);

create table public.repositories (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  installation_id uuid not null,
  provider_repo_id bigint not null,
  full_name text not null check (full_name ~ '^[A-Za-z0-9_.-]{1,100}/[A-Za-z0-9_.-]{1,100}$'),
  visibility text not null check (visibility in ('public', 'private', 'internal')),
  default_branch text check (char_length(default_branch) <= 250),
  status text not null default 'active' check (status in ('active', 'paused', 'disconnected', 'access-removed')),
  -- source inspection is narrow and opt-in
  content_inspection boolean not null default false,
  capabilities jsonb not null default '{}'::jsonb,
  last_sync_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  foreign key (workspace_id, installation_id) references public.provider_installations (workspace_id, id) on delete cascade,
  unique (workspace_id, id),
  unique (workspace_id, provider_repo_id)
);

create table public.membership_scopes (
  workspace_id uuid not null,
  user_id text not null,
  repository_id uuid not null,
  primary key (workspace_id, user_id, repository_id),
  foreign key (workspace_id, user_id) references public.memberships (workspace_id, user_id) on delete cascade,
  foreign key (workspace_id, repository_id) references public.repositories (workspace_id, id) on delete cascade
);

-- Written only by trusted server code after the provider confirms the user can read the repository.
create table public.repo_entitlements (
  workspace_id uuid not null,
  repository_id uuid not null,
  user_id text not null,
  verified_at timestamptz not null default now(),
  expires_at timestamptz not null,
  primary key (workspace_id, repository_id, user_id),
  foreign key (workspace_id, repository_id) references public.repositories (workspace_id, id) on delete cascade,
  foreign key (workspace_id, user_id) references public.memberships (workspace_id, user_id) on delete cascade
);

create table public.monitored_refs (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  repository_id uuid not null,
  ref text not null check (char_length(ref) between 1 and 250),
  kind text not null check (kind in ('branch', 'tag')),
  head_sha text check (head_sha ~ '^[0-9a-f]{40,64}$'),
  cursor jsonb,
  last_success_at timestamptz,
  created_at timestamptz not null default now(),
  foreign key (workspace_id, repository_id) references public.repositories (workspace_id, id) on delete cascade,
  unique (repository_id, ref)
);

-- Delivery receipts. The delivery id is the primary key, so a redelivery is a database-level no-op.
-- Raw payloads are never stored; only a digest.
create table public.webhook_deliveries (
  delivery_id text primary key check (char_length(delivery_id) between 8 and 100),
  provider text not null default 'github',
  event text not null check (char_length(event) between 1 and 60),
  external_installation_id bigint,
  received_at timestamptz not null default now(),
  status text not null default 'accepted' check (status in ('accepted', 'processed', 'ignored', 'failed')),
  attempts integer not null default 0,
  last_error text check (char_length(last_error) <= 300),
  payload_digest text check (payload_digest ~ '^[0-9a-f]{64}$')
);

create table public.sync_jobs (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  repository_id uuid not null,
  kind text not null check (kind in ('initial', 'refresh', 'backfill', 'projects', 'wiki')),
  status text not null default 'queued' check (status in ('queued', 'running', 'succeeded', 'failed', 'cancelled')),
  attempts integer not null default 0,
  max_attempts integer not null default 5 check (max_attempts between 1 and 20),
  claimed_by text,
  claimed_until timestamptz,
  cursor jsonb,
  last_error text check (char_length(last_error) <= 300),
  run_after timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (workspace_id, repository_id) references public.repositories (workspace_id, id) on delete cascade
);
-- Overlapping syncs of the same kind for one repository cannot exist.
create unique index sync_jobs_one_open on public.sync_jobs (repository_id, kind) where status in ('queued', 'running');
create index sync_jobs_claimable on public.sync_jobs (run_after) where status in ('queued', 'running');

-- Projects v2 that are linked to this workspace. Only items whose content is in an approved repository are kept.
create table public.monitored_projects (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  installation_id uuid not null,
  org_login text not null check (org_login ~ '^[A-Za-z0-9-]{1,39}$'),
  project_number integer not null check (project_number > 0),
  project_node_id text check (char_length(project_node_id) <= 100),
  created_at timestamptz not null default now(),
  foreign key (workspace_id, installation_id) references public.provider_installations (workspace_id, id) on delete cascade,
  unique (workspace_id, org_login, project_number)
);

create table public.sources (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  repository_id uuid,
  kind text not null check (kind in ('git', 'pull_requests', 'issues', 'checks', 'docs', 'releases', 'projects', 'wiki', 'manifest')),
  state text not null check (state in ('current', 'syncing', 'limited', 'permission-required', 'unsupported', 'disconnected', 'stale')),
  last_success_at timestamptz,
  scope_note text check (char_length(scope_note) <= 300),
  omissions text[] not null default '{}',
  next_action text check (char_length(next_action) <= 200),
  updated_at timestamptz not null default now(),
  foreign key (workspace_id, repository_id) references public.repositories (workspace_id, id) on delete cascade,
  unique nulls not distinct (workspace_id, repository_id, kind)
);

-- ------------------------------------------------------------------ graph
create table public.resources (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  repository_id uuid,
  stable_key text not null check (char_length(stable_key) between 1 and 200),
  kind text not null check (kind ~ '^[a-z][a-z-]{0,39}$'),
  label text not null check (char_length(btrim(label)) between 1 and 120),
  paths text[] not null default '{}' check (cardinality(paths) <= 50),
  owner_user_id text,
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  foreign key (workspace_id, repository_id) references public.repositories (workspace_id, id) on delete cascade,
  unique (workspace_id, id),
  unique (workspace_id, stable_key)
);

create table public.dependencies (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  from_resource uuid not null,
  to_resource uuid not null,
  kind text not null check (kind ~ '^[a-z][a-z-]{0,39}$'),
  confidence text not null check (confidence in ('confirmed', 'inferred')),
  status text not null default 'active' check (status in ('proposed', 'active', 'rejected', 'retired')),
  evidence text not null check (char_length(btrim(evidence)) between 1 and 400),
  created_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  foreign key (workspace_id, from_resource) references public.resources (workspace_id, id) on delete cascade,
  foreign key (workspace_id, to_resource) references public.resources (workspace_id, id) on delete cascade,
  unique (workspace_id, id),
  check (from_resource <> to_resource)
);
create unique index dependencies_one_live_edge on public.dependencies (workspace_id, from_resource, to_resource, kind)
  where status in ('proposed', 'active');

-- Review history: written by a trigger, never by clients.
create table public.dependency_reviews (
  id bigint generated always as identity primary key,
  workspace_id uuid not null,
  dependency_id uuid not null,
  decision text not null check (decision in ('proposed', 'confirm', 'reject', 'retire', 'restore', 'edit')),
  reviewer text,
  reason text check (char_length(reason) <= 280),
  created_at timestamptz not null default now(),
  foreign key (workspace_id, dependency_id) references public.dependencies (workspace_id, id) on delete cascade
);

create table public.change_events (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  repository_id uuid,
  -- the same underlying fact (a merge, a release, a pushed head) is recorded once
  fact_key text not null check (char_length(fact_key) between 1 and 200),
  kind text not null check (kind ~ '^[a-z][a-z_-]{0,39}$'),
  head_sha text check (head_sha ~ '^[0-9a-f]{40,64}$'),
  summary text check (char_length(summary) <= 280),
  resource_ids uuid[] not null default '{}',
  occurred_at timestamptz not null,
  created_at timestamptz not null default now(),
  foreign key (workspace_id, repository_id) references public.repositories (workspace_id, id) on delete cascade,
  unique (workspace_id, id),
  unique (workspace_id, fact_key)
);

create table public.analyses (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  change_event_id uuid,
  algorithm_version text not null check (char_length(algorithm_version) between 1 and 40),
  graph_fingerprint text not null check (char_length(graph_fingerprint) between 1 and 80),
  roots uuid[] not null,
  -- every resource the result mentions; a reader must be able to read all of them to see the analysis
  resource_ids uuid[] not null,
  outcome text not null check (outcome in ('affected', 'none-found', 'no-changes', 'incomplete')),
  complete boolean not null,
  affected_count integer not null check (affected_count >= 0),
  summary text check (char_length(summary) <= 400),
  created_by text,
  created_at timestamptz not null default now(),
  foreign key (workspace_id, change_event_id) references public.change_events (workspace_id, id) on delete set null (change_event_id),
  unique (workspace_id, id)
);

create table public.analysis_paths (
  analysis_id uuid not null,
  workspace_id uuid not null,
  resource_id uuid not null,
  hops integer not null check (hops >= 1),
  confidence text not null check (confidence in ('confirmed', 'inferred')),
  path uuid[] not null,
  primary key (analysis_id, resource_id),
  foreign key (workspace_id, analysis_id) references public.analyses (workspace_id, id) on delete cascade,
  foreign key (workspace_id, resource_id) references public.resources (workspace_id, id) on delete cascade
);

-- Analyses are immutable once written.
create function private.reject_update() returns trigger language plpgsql set search_path = '' as $$
begin
  raise exception 'analyses are immutable; record a new analysis' using errcode = '42501';
end $$;
create trigger analyses_immutable before update on public.analyses for each row execute function private.reject_update();
create trigger analysis_paths_immutable before update on public.analysis_paths for each row execute function private.reject_update();

create trigger resources_version before update on public.resources
  for each row execute function private.touch_and_check_version();
create trigger dependencies_version before update on public.dependencies
  for each row execute function private.touch_and_check_version();
create trigger repositories_version before update on public.repositories
  for each row execute function private.touch_and_check_version();
create trigger installations_version before update on public.provider_installations
  for each row execute function private.touch_and_check_version();

-- ------------------------------------------------------------------ visibility helpers
-- A repository is visible to a member when their role scope covers it AND, for a private or internal
-- repository, the provider has confirmed their entitlement (an unexpired repo_entitlements row).
create function private.can_see_repo(ws uuid, repo uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
    from public.memberships m
    join public.repositories r on r.workspace_id = m.workspace_id and r.id = repo
    where m.workspace_id = ws and m.user_id = (select auth.uid())
      and (m.scope_all or exists (
        select 1 from public.membership_scopes s
        where s.workspace_id = m.workspace_id and s.user_id = m.user_id and s.repository_id = r.id))
      and (r.visibility = 'public' or exists (
        select 1 from public.repo_entitlements e
        where e.workspace_id = ws and e.repository_id = r.id and e.user_id = m.user_id and e.expires_at > now()))
  )
$$;

-- Synced details are exposed only while the connection is live. A disconnected or access-removed
-- repository keeps its row for the owner to purge, but its previously synced details disappear.
create function private.can_read_repo_data(ws uuid, repo uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.can_see_repo(ws, repo)
     and exists (select 1 from public.repositories r where r.workspace_id = ws and r.id = repo and r.status in ('active', 'paused'))
$$;

create function private.can_manage_connections(ws uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.memberships m
    where m.workspace_id = ws and m.user_id = (select auth.uid()) and m.can_connect_repos and m.role in ('owner', 'lead'))
$$;

create function private.can_read_resource(ws uuid, res uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.resources r
    where r.workspace_id = ws and r.id = res and private.is_member(ws)
      and (r.repository_id is null or private.can_read_repo_data(ws, r.repository_id)))
$$;

create function private.can_read_all_resources(ws uuid, ids uuid[]) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.is_member(ws) and not exists (
    select 1 from unnest(ids) as x(id) where not private.can_read_resource(ws, x.id))
$$;

create function private.log_dependency_review() returns trigger language plpgsql security definer set search_path = '' as $$
declare d text;
begin
  if tg_op = 'INSERT' then
    d := case when new.status = 'proposed' then 'proposed' else 'edit' end;
  elsif new.status is distinct from old.status then
    d := case new.status when 'rejected' then 'reject' when 'retired' then 'retire'
                         when 'active' then case when old.status in ('rejected', 'retired') then 'restore' else 'confirm' end
                         else 'edit' end;
  elsif new.confidence is distinct from old.confidence or new.evidence is distinct from old.evidence then
    d := case when new.confidence = 'confirmed' and old.confidence = 'inferred' then 'confirm' else 'edit' end;
  else
    return new;
  end if;
  insert into public.dependency_reviews (workspace_id, dependency_id, decision, reviewer)
    values (new.workspace_id, new.id, d, (select auth.uid()));
  return new;
end $$;
create trigger dependencies_review after insert or update on public.dependencies
  for each row execute function private.log_dependency_review();

-- ------------------------------------------------------------------ grants and policies
alter table public.provider_installations enable row level security;
alter table public.repositories enable row level security;
alter table public.membership_scopes enable row level security;
alter table public.repo_entitlements enable row level security;
alter table public.monitored_refs enable row level security;
alter table public.monitored_projects enable row level security;
alter table public.webhook_deliveries enable row level security;
alter table public.sync_jobs enable row level security;
alter table public.sources enable row level security;
alter table public.resources enable row level security;
alter table public.dependencies enable row level security;
alter table public.dependency_reviews enable row level security;
alter table public.change_events enable row level security;
alter table public.analyses enable row level security;
alter table public.analysis_paths enable row level security;

-- Service-only tables get no grant to anon or authenticated at all.
grant all on public.provider_installations, public.repositories, public.membership_scopes, public.repo_entitlements,
  public.monitored_refs, public.monitored_projects, public.webhook_deliveries, public.sync_jobs, public.sources, public.resources,
  public.dependencies, public.dependency_reviews, public.change_events, public.analyses, public.analysis_paths
  to service_role;
grant usage on sequence public.dependency_reviews_id_seq to service_role;

grant select on public.monitored_projects to authenticated;
grant select on public.provider_installations, public.repositories, public.membership_scopes, public.repo_entitlements,
  public.monitored_refs, public.sources, public.resources, public.dependencies, public.dependency_reviews,
  public.change_events, public.analyses, public.analysis_paths to authenticated;
grant update (content_inspection, version) on public.repositories to authenticated;
grant insert, delete on public.monitored_refs to authenticated;
grant insert (workspace_id, repository_id, stable_key, kind, label, paths, owner_user_id) on public.resources to authenticated;
grant update (label, paths, owner_user_id, archived_at, version) on public.resources to authenticated;
grant insert (workspace_id, from_resource, to_resource, kind, confidence, status, evidence, created_by) on public.dependencies to authenticated;
grant update (confidence, status, evidence, version) on public.dependencies to authenticated;
grant insert (workspace_id, kind, fact_key, summary, resource_ids, occurred_at) on public.change_events to authenticated;
grant insert (workspace_id, change_event_id, algorithm_version, graph_fingerprint, roots, resource_ids, outcome, complete, affected_count, summary, created_by)
  on public.analyses to authenticated;
grant insert (analysis_id, workspace_id, resource_id, hops, confidence, path) on public.analysis_paths to authenticated;

create policy installations_select on public.provider_installations for select to authenticated
  using (private.can_manage_connections(workspace_id));

create policy repositories_select on public.repositories for select to authenticated
  using (private.can_see_repo(workspace_id, id));
create policy repositories_update on public.repositories for update to authenticated
  using (private.can_manage_connections(workspace_id) and private.can_see_repo(workspace_id, id))
  with check (private.can_manage_connections(workspace_id) and private.can_see_repo(workspace_id, id));

create policy scopes_select on public.membership_scopes for select to authenticated
  using (user_id = (select auth.uid()) or private.has_role(workspace_id, array['owner']));
create policy entitlements_select on public.repo_entitlements for select to authenticated
  using (user_id = (select auth.uid()));

create policy refs_select on public.monitored_refs for select to authenticated
  using (private.can_read_repo_data(workspace_id, repository_id));
create policy refs_insert on public.monitored_refs for insert to authenticated
  with check (private.can_manage_connections(workspace_id) and private.can_read_repo_data(workspace_id, repository_id));
create policy refs_delete on public.monitored_refs for delete to authenticated
  using (private.can_manage_connections(workspace_id) and private.can_read_repo_data(workspace_id, repository_id));

create policy projects_select on public.monitored_projects for select to authenticated
  using (private.can_manage_connections(workspace_id));

create policy sources_select on public.sources for select to authenticated
  using (private.is_member(workspace_id) and (repository_id is null or private.can_see_repo(workspace_id, repository_id)));

create policy resources_select on public.resources for select to authenticated
  using (private.can_read_resource(workspace_id, id));
create policy resources_insert on public.resources for insert to authenticated
  with check (private.has_role(workspace_id, array['owner', 'lead'])
    and (repository_id is null or private.can_read_repo_data(workspace_id, repository_id)));
create policy resources_update on public.resources for update to authenticated
  using (private.has_role(workspace_id, array['owner', 'lead']) and private.can_read_resource(workspace_id, id))
  with check (private.has_role(workspace_id, array['owner', 'lead']) and private.can_read_resource(workspace_id, id));

create policy dependencies_select on public.dependencies for select to authenticated
  using (private.can_read_resource(workspace_id, from_resource) and private.can_read_resource(workspace_id, to_resource));
create policy dependencies_insert_lead on public.dependencies for insert to authenticated
  with check (private.has_role(workspace_id, array['owner', 'lead'])
    and private.can_read_resource(workspace_id, from_resource) and private.can_read_resource(workspace_id, to_resource));
-- A contributor can only propose: an inferred link in the 'proposed' state, signed with their own id.
create policy dependencies_insert_propose on public.dependencies for insert to authenticated
  with check (private.has_role(workspace_id, array['contributor'])
    and status = 'proposed' and confidence = 'inferred' and created_by = (select auth.uid())
    and private.can_read_resource(workspace_id, from_resource) and private.can_read_resource(workspace_id, to_resource));
create policy dependencies_update on public.dependencies for update to authenticated
  using (private.has_role(workspace_id, array['owner', 'lead'])
    and private.can_read_resource(workspace_id, from_resource) and private.can_read_resource(workspace_id, to_resource))
  with check (private.has_role(workspace_id, array['owner', 'lead'])
    and private.can_read_resource(workspace_id, from_resource) and private.can_read_resource(workspace_id, to_resource));

create policy reviews_select on public.dependency_reviews for select to authenticated
  using (exists (select 1 from public.dependencies d where d.workspace_id = dependency_reviews.workspace_id and d.id = dependency_reviews.dependency_id));

create policy events_select on public.change_events for select to authenticated
  using (private.is_member(workspace_id) and (repository_id is null or private.can_read_repo_data(workspace_id, repository_id)));
create policy events_insert_manual on public.change_events for insert to authenticated
  with check (private.has_role(workspace_id, array['owner', 'lead']) and kind = 'manual' and repository_id is null
    and private.can_read_all_resources(workspace_id, resource_ids));

create policy analyses_select on public.analyses for select to authenticated
  using (private.can_read_all_resources(workspace_id, resource_ids));
create policy analyses_insert on public.analyses for insert to authenticated
  with check (private.has_role(workspace_id, array['owner', 'lead', 'contributor'])
    and private.can_read_all_resources(workspace_id, resource_ids));
create policy analysis_paths_select on public.analysis_paths for select to authenticated
  using (exists (select 1 from public.analyses a where a.workspace_id = analysis_paths.workspace_id and a.id = analysis_paths.analysis_id));
create policy analysis_paths_insert on public.analysis_paths for insert to authenticated
  with check (private.has_role(workspace_id, array['owner', 'lead', 'contributor'])
    and exists (select 1 from public.analyses a where a.workspace_id = analysis_paths.workspace_id and a.id = analysis_paths.analysis_id));

-- The activity feed hides entries about a repository the reader may not see.
drop policy activity_select on public.activity;
alter table public.activity add foreign key (workspace_id, repository_id)
  references public.repositories (workspace_id, id) on delete cascade;
create policy activity_select on public.activity for select to authenticated
  using (private.is_member(workspace_id) and (repository_id is null or private.can_see_repo(workspace_id, repository_id)));

-- ------------------------------------------------------------------ entry points
create function public.set_member_scope(p_workspace uuid, p_user text, p_repositories uuid[]) returns void
language plpgsql security definer set search_path = '' as $$
declare uid text := (select auth.uid());
begin
  if not private.has_role(p_workspace, array['owner']) then
    raise exception 'only an owner can change scope' using errcode = '42501';
  end if;
  if not exists (select 1 from public.memberships m where m.workspace_id = p_workspace and m.user_id = p_user and m.role <> 'owner') then
    raise exception 'unknown member, or an owner (owners always have full scope)' using errcode = 'P0001';
  end if;
  delete from public.membership_scopes where workspace_id = p_workspace and user_id = p_user;
  insert into public.membership_scopes (workspace_id, user_id, repository_id)
    select p_workspace, p_user, r.id from public.repositories r where r.workspace_id = p_workspace and r.id = any (p_repositories);
  update public.memberships set scope_all = false where workspace_id = p_workspace and user_id = p_user;
  insert into public.activity (workspace_id, actor, kind, subject, summary)
    values (p_workspace, uid, 'member.scope_changed', p_user, 'Repository scope changed');
end $$;

create function public.request_sync(p_repository uuid, p_kind text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare r public.repositories; job uuid;
begin
  select * into r from public.repositories x where x.id = p_repository;
  if not found or not private.has_role(r.workspace_id, array['owner', 'lead']) or not private.can_read_repo_data(r.workspace_id, r.id) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  insert into public.sync_jobs (workspace_id, repository_id, kind) values (r.workspace_id, r.id, p_kind)
    on conflict (repository_id, kind) where status in ('queued', 'running') do nothing
    returning id into job;
  return job; -- null when a sync of that kind is already queued or running
end $$;

-- Stops processing for a repository: queued work is cancelled, previously synced details stop being
-- exposed, and (optionally) everything stored for it is purged. The row stays so the owner can see why.
create function public.disconnect_repository(p_repository uuid, p_purge boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare r public.repositories; uid text := (select auth.uid());
begin
  select * into r from public.repositories x where x.id = p_repository for update;
  if not found or not private.can_manage_connections(r.workspace_id) or not private.can_see_repo(r.workspace_id, r.id) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  update public.repositories set status = 'disconnected', version = version where id = r.id;
  update public.sync_jobs set status = 'cancelled', claimed_by = null, claimed_until = null
   where repository_id = r.id and status in ('queued', 'running');
  update public.sources set state = 'disconnected', next_action = 'Reconnect the repository to resume syncing.', updated_at = now()
   where repository_id = r.id;
  if p_purge then
    delete from public.resources where repository_id = r.id;
    delete from public.change_events where repository_id = r.id;
    delete from public.monitored_refs where repository_id = r.id;
    delete from public.sources where repository_id = r.id;
    update public.repositories set default_branch = null, capabilities = '{}'::jsonb, last_sync_at = null, version = version where id = r.id;
  end if;
  insert into public.activity (workspace_id, repository_id, actor, kind, subject, summary)
    values (r.workspace_id, r.id, uid, case when p_purge then 'repository.purged' else 'repository.disconnected' end, r.id::text,
            case when p_purge then 'Repository disconnected and its synced data purged' else 'Repository disconnected' end);
end $$;

-- Service-role functions for trusted jobs. Not executable by anon or authenticated.
-- Returns 'new' (first time), 'retry' (seen before but never finished, e.g. a redelivery after a failure)
-- or 'duplicate' (already processed or ignored: do nothing).
create function public.record_webhook_delivery(p_delivery text, p_event text, p_installation bigint, p_digest text) returns text
language sql set search_path = '' as $$
  with ins as (
    insert into public.webhook_deliveries as d (delivery_id, event, external_installation_id, payload_digest)
    values (p_delivery, p_event, p_installation, p_digest)
    on conflict (delivery_id) do update set attempts = d.attempts + 1, status = 'accepted'
      where d.status in ('accepted', 'failed')
    returning (xmax = 0) as inserted)
  select case when not exists (select 1 from ins) then 'duplicate'
              when (select inserted from ins) then 'new' else 'retry' end
$$;

create function public.finish_webhook_delivery(p_delivery text, p_status text, p_error text) returns void
language sql set search_path = '' as $$
  update public.webhook_deliveries set status = p_status, last_error = left(p_error, 300) where delivery_id = p_delivery
$$;

-- Queues a bounded sync for trusted server code; an open job of the same kind is never duplicated.
create function public.enqueue_sync_job(p_repository uuid, p_kind text) returns uuid
language plpgsql set search_path = '' as $$
declare r public.repositories; job uuid;
begin
  select * into r from public.repositories x where x.id = p_repository and x.status in ('active', 'paused');
  if not found then return null; end if;
  insert into public.sync_jobs (workspace_id, repository_id, kind) values (r.workspace_id, r.id, p_kind)
    on conflict (repository_id, kind) where status in ('queued', 'running') do nothing
    returning id into job;
  return job;
end $$;

create function public.claim_sync_job(p_worker text, p_lease_seconds integer) returns public.sync_jobs
language plpgsql set search_path = '' as $$
declare j public.sync_jobs;
begin
  -- Jobs that used their last attempt (and whose lease has lapsed) are finished off as failed.
  update public.sync_jobs set status = 'failed', claimed_by = null, claimed_until = null,
         last_error = coalesce(last_error, 'retry limit reached'), updated_at = now()
   where status in ('queued', 'running') and attempts >= max_attempts and (claimed_until is null or claimed_until < now());
  select * into j from public.sync_jobs s
   where s.attempts < s.max_attempts
     and ((s.status = 'queued' and s.run_after <= now()) or (s.status = 'running' and s.claimed_until < now()))
   order by s.run_after, s.created_at
   for update skip locked limit 1;
  if not found then return null; end if;
  update public.sync_jobs set status = 'running', attempts = attempts + 1, claimed_by = p_worker,
         claimed_until = now() + make_interval(secs => p_lease_seconds), updated_at = now()
   where id = j.id returning * into j;
  return j;
end $$;

create function public.finish_sync_job(p_job uuid, p_worker text, p_ok boolean, p_error text, p_cursor jsonb) returns text
language plpgsql set search_path = '' as $$
declare j public.sync_jobs; outcome text;
begin
  select * into j from public.sync_jobs s where s.id = p_job and s.claimed_by = p_worker and s.status = 'running' for update;
  if not found then return 'lost-claim'; end if;
  if p_ok then outcome := 'succeeded';
  elsif j.attempts >= j.max_attempts then outcome := 'failed';
  else outcome := 'queued'; end if;
  update public.sync_jobs set status = outcome, cursor = coalesce(p_cursor, cursor),
         last_error = left(p_error, 300), claimed_by = null, claimed_until = null,
         run_after = case when outcome = 'queued' then now() + make_interval(mins => j.attempts * j.attempts) else run_after end,
         updated_at = now()
   where id = j.id;
  return outcome;
end $$;

revoke execute on function public.set_member_scope(uuid, text, uuid[]) from public, anon;
revoke execute on function public.request_sync(uuid, text) from public, anon;
revoke execute on function public.disconnect_repository(uuid, boolean) from public, anon;
revoke execute on function public.record_webhook_delivery(text, text, bigint, text) from public, anon, authenticated;
revoke execute on function public.finish_webhook_delivery(text, text, text) from public, anon, authenticated;
revoke execute on function public.enqueue_sync_job(uuid, text) from public, anon, authenticated;
revoke execute on function public.claim_sync_job(text, integer) from public, anon, authenticated;
revoke execute on function public.finish_sync_job(uuid, text, boolean, text, jsonb) from public, anon, authenticated;
grant execute on function public.set_member_scope(uuid, text, uuid[]) to authenticated;
grant execute on function public.request_sync(uuid, text) to authenticated;
grant execute on function public.disconnect_repository(uuid, boolean) to authenticated;
grant execute on function public.record_webhook_delivery(text, text, bigint, text) to service_role;
grant execute on function public.finish_webhook_delivery(text, text, text) to service_role;
grant execute on function public.enqueue_sync_job(uuid, text) to service_role;
grant execute on function public.claim_sync_job(text, integer) to service_role;
grant execute on function public.finish_sync_job(uuid, text, boolean, text, jsonb) to service_role;
revoke execute on all functions in schema private from public, anon;
grant execute on function private.can_see_repo(uuid, uuid), private.can_read_repo_data(uuid, uuid),
  private.can_manage_connections(uuid), private.can_read_resource(uuid, uuid), private.can_read_all_resources(uuid, uuid[])
  to authenticated;
