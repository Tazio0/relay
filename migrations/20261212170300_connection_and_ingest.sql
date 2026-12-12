-- Relay connection and ingest functions.
--
-- Called with the service role from trusted server code (the GitHub callback, the webhook handler
-- and the sync runner). Each one re-checks in SQL what it can, so a server bug cannot widen access:
-- the connecting person must be an owner, or a lead with delegated connection rights; status changes
-- only ever narrow what is read; every write is keyed so that a replay changes nothing.
-- Only can_connect_repositories is callable by a signed-in user.

create function private.user_can_connect(ws uuid, uid text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.memberships m
    where m.workspace_id = ws and m.user_id = uid and m.can_connect_repos and m.role in ('owner', 'lead'))
$$;

create function public.can_connect_repositories(p_workspace uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.can_manage_connections(p_workspace)
$$;

-- ------------------------------------------------------------------ connecting
create function public.connect_installation(p_workspace uuid, p_user text, p_external_id bigint, p_account text, p_permissions jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare inst uuid;
begin
  if not private.user_can_connect(p_workspace, p_user) then raise exception 'not allowed' using errcode = '42501'; end if;
  insert into public.provider_installations as i (workspace_id, external_installation_id, account_login, permissions, connected_by)
  values (p_workspace, p_external_id, left(p_account, 100), coalesce(p_permissions, '{}'::jsonb), p_user)
  on conflict (workspace_id, provider, external_installation_id)
  do update set status = 'active', account_login = excluded.account_login, permissions = excluded.permissions, updated_at = now()
  returning i.id into inst;
  insert into public.activity (workspace_id, actor, kind, subject, summary)
    values (p_workspace, p_user, 'installation.connected', inst::text, 'GitHub App installation for ' || left(p_account, 100) || ' connected');
  return inst;
end $$;

-- Starts monitoring one repository. The connecting person has just proven provider access, so the
-- caller may also record a short entitlement for them (needed to see a private repository).
create function public.connect_repository(p_workspace uuid, p_user text, p_installation uuid, p_provider_repo_id bigint,
                                          p_full_name text, p_visibility text, p_default_branch text, p_entitlement_minutes integer) returns uuid
language plpgsql security definer set search_path = '' as $$
declare repo uuid; n integer;
begin
  if not private.user_can_connect(p_workspace, p_user) then raise exception 'not allowed' using errcode = '42501'; end if;
  if not exists (select 1 from public.provider_installations i where i.id = p_installation and i.workspace_id = p_workspace and i.status = 'active') then
    raise exception 'The installation is not active in this workspace' using errcode = 'P0001';
  end if;
  select count(*) into n from public.repositories r where r.workspace_id = p_workspace and r.status in ('active', 'paused');
  if n >= 50 and not exists (select 1 from public.repositories r where r.workspace_id = p_workspace and r.provider_repo_id = p_provider_repo_id) then
    raise exception 'A workspace can monitor at most 50 repositories' using errcode = 'P0001';
  end if;
  insert into public.repositories as r (workspace_id, installation_id, provider_repo_id, full_name, visibility, default_branch)
  values (p_workspace, p_installation, p_provider_repo_id, p_full_name, p_visibility, p_default_branch)
  on conflict (workspace_id, provider_repo_id)
  do update set installation_id = excluded.installation_id, full_name = excluded.full_name, visibility = excluded.visibility,
                default_branch = excluded.default_branch, status = 'active', updated_at = now()
  returning r.id into repo;
  if p_default_branch is not null then
    insert into public.monitored_refs (workspace_id, repository_id, ref, kind) values (p_workspace, repo, p_default_branch, 'branch')
      on conflict (repository_id, ref) do nothing;
  end if;
  insert into public.sync_jobs (workspace_id, repository_id, kind) values (p_workspace, repo, 'initial')
    on conflict (repository_id, kind) where status in ('queued', 'running') do nothing;
  if p_entitlement_minutes is not null then
    if p_entitlement_minutes < 5 or p_entitlement_minutes > 1440 then raise exception 'invalid entitlement lifetime' using errcode = 'P0001'; end if;
    insert into public.repo_entitlements (workspace_id, repository_id, user_id, expires_at)
      values (p_workspace, repo, p_user, now() + make_interval(mins => p_entitlement_minutes))
      on conflict (workspace_id, repository_id, user_id) do update set verified_at = now(), expires_at = excluded.expires_at;
  end if;
  insert into public.activity (workspace_id, repository_id, actor, kind, subject, summary)
    values (p_workspace, repo, p_user, 'repository.connected', repo::text, 'Started monitoring ' || left(p_full_name, 150));
  return repo;
end $$;

-- The provider's current answer replaces earlier ones: repositories the person can no longer reach lose
-- their entitlement immediately, and the rest are confirmed for a short, bounded time.
create function public.record_entitlements(p_workspace uuid, p_user text, p_repositories uuid[], p_minutes integer) returns integer
language plpgsql security definer set search_path = '' as $$
declare n integer;
begin
  if p_minutes is null or p_minutes < 5 or p_minutes > 1440 then raise exception 'invalid entitlement lifetime' using errcode = 'P0001'; end if;
  delete from public.repo_entitlements where workspace_id = p_workspace and user_id = p_user and repository_id <> all (coalesce(p_repositories, '{}'));
  insert into public.repo_entitlements (workspace_id, repository_id, user_id, expires_at)
    select p_workspace, r.id, p_user, now() + make_interval(mins => p_minutes)
    from public.repositories r
    join public.memberships m on m.workspace_id = r.workspace_id and m.user_id = p_user
    where r.workspace_id = p_workspace and r.id = any (coalesce(p_repositories, '{}'))
  on conflict (workspace_id, repository_id, user_id) do update set verified_at = now(), expires_at = excluded.expires_at;
  get diagnostics n = row_count;
  return n;
end $$;

-- ------------------------------------------------------------------ provider lifecycle
-- Removal and suspension only ever stop reading. Re-activation queues a fresh bounded sync.
create function public.set_installation_status(p_external_id bigint, p_status text) returns integer
language plpgsql security definer set search_path = '' as $$
declare n integer;
begin
  if p_status not in ('active', 'suspended', 'removed') then raise exception 'unknown status' using errcode = 'P0001'; end if;
  with changed as (
    update public.provider_installations i set status = p_status, updated_at = now()
     where i.external_installation_id = p_external_id and i.status <> p_status returning i.id, i.workspace_id)
  select count(*) into n from changed;
  if p_status = 'removed' then
    update public.repositories r set status = 'access-removed', updated_at = now()
     where r.installation_id in (select i.id from public.provider_installations i where i.external_installation_id = p_external_id) and r.status in ('active', 'paused');
    update public.sync_jobs j set status = 'cancelled', claimed_by = null, claimed_until = null, updated_at = now()
     where j.status in ('queued', 'running') and j.repository_id in (select r.id from public.repositories r where r.status = 'access-removed');
    update public.sources s set state = 'permission-required', next_action = 'Add the repository back to the GitHub App installation.', updated_at = now()
     where s.repository_id in (select r.id from public.repositories r join public.provider_installations i on i.id = r.installation_id and i.workspace_id = r.workspace_id
                               where i.external_installation_id = p_external_id);
  elsif p_status = 'suspended' then
    update public.sources s set state = 'permission-required', next_action = 'The GitHub App is suspended. Unsuspend it in GitHub, then press Sync now.', updated_at = now()
     where s.repository_id in (select r.id from public.repositories r join public.provider_installations i on i.id = r.installation_id and i.workspace_id = r.workspace_id
                               where i.external_installation_id = p_external_id);
  else
    insert into public.sync_jobs (workspace_id, repository_id, kind)
      select r.workspace_id, r.id, 'refresh' from public.repositories r join public.provider_installations i on i.id = r.installation_id and i.workspace_id = r.workspace_id
       where i.external_installation_id = p_external_id and r.status in ('active', 'paused')
      on conflict (repository_id, kind) where status in ('queued', 'running') do nothing;
  end if;
  insert into public.activity (workspace_id, kind, subject, summary)
    select distinct i.workspace_id, 'installation.' || p_status, i.id::text, 'GitHub App installation ' || p_status
      from public.provider_installations i where i.external_installation_id = p_external_id;
  return n;
end $$;

create function public.set_repository_status(p_external_installation bigint, p_provider_repo_id bigint, p_status text) returns integer
language plpgsql security definer set search_path = '' as $$
declare n integer;
begin
  if p_status not in ('active', 'access-removed') then raise exception 'unknown status' using errcode = 'P0001'; end if;
  with target as (
    select r.id, r.workspace_id from public.repositories r
      join public.provider_installations i on i.id = r.installation_id and i.workspace_id = r.workspace_id
     where i.external_installation_id = p_external_installation and r.provider_repo_id = p_provider_repo_id
       and ((p_status = 'access-removed' and r.status in ('active', 'paused')) or (p_status = 'active' and r.status = 'access-removed'))),
  changed as (update public.repositories r set status = p_status, updated_at = now() from target t where r.id = t.id returning r.id, r.workspace_id)
  select count(*) into n from changed;
  if p_status = 'access-removed' then
    update public.sync_jobs j set status = 'cancelled', claimed_by = null, claimed_until = null, updated_at = now()
     where j.status in ('queued', 'running') and j.repository_id in (select r.id from public.repositories r where r.provider_repo_id = p_provider_repo_id and r.status = 'access-removed');
    update public.sources s set state = 'permission-required', next_action = 'Add the repository back to the GitHub App installation.', updated_at = now()
     where s.repository_id in (select r.id from public.repositories r where r.provider_repo_id = p_provider_repo_id and r.status = 'access-removed');
  else
    insert into public.sync_jobs (workspace_id, repository_id, kind)
      select r.workspace_id, r.id, 'refresh' from public.repositories r where r.provider_repo_id = p_provider_repo_id and r.status = 'active'
      on conflict (repository_id, kind) where status in ('queued', 'running') do nothing;
  end if;
  insert into public.activity (workspace_id, repository_id, kind, subject, summary)
    select r.workspace_id, r.id, 'repository.' || p_status, r.id::text, case when p_status = 'active' then 'Repository access restored' else 'Repository access removed on GitHub' end
      from public.repositories r where r.provider_repo_id = p_provider_repo_id and r.status = p_status;
  return n;
end $$;

-- Which workspaces approved this installation and repository? Nothing else is ever ingested.
create function public.resolve_scopes(p_external_installation bigint, p_provider_repo_id bigint)
returns table (workspace_id uuid, repository_id uuid, status text)
language sql stable security definer set search_path = '' as $$
  select r.workspace_id, r.id, r.status
    from public.repositories r
    join public.provider_installations i on i.id = r.installation_id and i.workspace_id = r.workspace_id
   where i.external_installation_id = p_external_installation and i.status = 'active'
     and r.provider_repo_id = p_provider_repo_id and r.status in ('active', 'paused')
$$;

create function public.resolve_project_scopes(p_external_installation bigint, p_project_node_id text)
returns table (workspace_id uuid)
language sql stable security definer set search_path = '' as $$
  select p.workspace_id
    from public.monitored_projects p
    join public.provider_installations i on i.id = p.installation_id and i.workspace_id = p.workspace_id
   where i.external_installation_id = p_external_installation and i.status = 'active' and p.project_node_id = p_project_node_id
$$;

-- ------------------------------------------------------------------ ingest
create function public.apply_fact(p_workspace uuid, p_repository uuid, p_fact_key text, p_kind text, p_head_sha text,
                                  p_summary text, p_occurred_at timestamptz, p_resource_ids uuid[]) returns boolean
language plpgsql security definer set search_path = '' as $$
declare inserted uuid;
begin
  if p_repository is not null and not exists (
       select 1 from public.repositories r where r.id = p_repository and r.workspace_id = p_workspace and r.status in ('active', 'paused')) then
    return false; -- disconnected, access removed or foreign: nothing further is accepted
  end if;
  insert into public.change_events (workspace_id, repository_id, fact_key, kind, head_sha, summary, resource_ids, occurred_at)
  values (p_workspace, p_repository, left(p_fact_key, 200), p_kind, p_head_sha, left(p_summary, 280),
          coalesce((select array_agg(x.id) from public.resources x where x.workspace_id = p_workspace and x.id = any (coalesce(p_resource_ids, '{}'))), '{}'),
          p_occurred_at)
  on conflict (workspace_id, fact_key) do nothing
  returning id into inserted;
  return inserted is not null;
end $$;

-- Advances (or distrusts) the head Relay last saw for a monitored ref, under a row lock.
-- Mirrors planRefUpdate in src/integrations/github/apply.ts; both are tested against the same table.
create function public.record_ref_update(p_repository uuid, p_ref text, p_kind text, p_before text, p_after text, p_forced boolean, p_deleted boolean) returns text
language plpgsql security definer set search_path = '' as $$
declare m public.monitored_refs; r public.repositories; plan text;
begin
  select * into r from public.repositories x where x.id = p_repository and x.status in ('active', 'paused');
  if not found then return 'ignore'; end if;
  select * into m from public.monitored_refs x where x.repository_id = p_repository and x.ref = p_ref and x.kind = p_kind for update;
  if not found then return 'ignore'; end if;
  if p_deleted then
    delete from public.monitored_refs where id = m.id;
    return 'drop';
  elsif p_forced or p_after is null then plan := 'resync';
  elsif p_after = m.head_sha then return 'ignore';
  elsif m.head_sha is null then plan := 'resync';
  elsif p_before = m.head_sha then
    update public.monitored_refs set head_sha = p_after, last_success_at = now() where id = m.id;
    return 'record';
  else plan := 'resync';
  end if;
  insert into public.sync_jobs (workspace_id, repository_id, kind) values (r.workspace_id, r.id, 'refresh')
    on conflict (repository_id, kind) where status in ('queued', 'running') do nothing;
  return plan;
end $$;

-- Everything the runner needs to read one repository, in one call.
create function public.sync_target(p_repository uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'workspace_id', r.workspace_id, 'repository_id', r.id, 'provider_repo_id', r.provider_repo_id, 'full_name', r.full_name,
    'default_branch', r.default_branch, 'content_inspection', r.content_inspection, 'status', r.status,
    'installation_external_id', i.external_installation_id, 'installation_status', i.status,
    'projects', coalesce((select jsonb_agg(jsonb_build_object('org_login', p.org_login, 'number', p.project_number))
                            from public.monitored_projects p where p.workspace_id = r.workspace_id and p.installation_id = i.id), '[]'::jsonb))
  from public.repositories r
  join public.provider_installations i on i.id = r.installation_id and i.workspace_id = r.workspace_id
  where r.id = p_repository
$$;

-- Saves the outcome of one bounded sync. Resource keys are namespaced by repository, so two repositories
-- with the same path never collide, and one repository can never overwrite another's resources.
create function public.save_sync_result(p_repository uuid, p_head_sha text, p_default_branch text, p_visibility text,
                                        p_resources jsonb, p_archive_missing boolean, p_sources jsonb, p_capabilities jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r public.repositories; rec jsonb; key text; n_res integer := 0; n_src integer := 0; branch text;
begin
  select * into r from public.repositories x where x.id = p_repository and x.status in ('active', 'paused') for update;
  if not found then return jsonb_build_object('saved', false); end if;
  branch := coalesce(p_default_branch, r.default_branch);
  update public.repositories set default_branch = branch,
         visibility = case when p_visibility in ('public', 'private', 'internal') then p_visibility else visibility end,
         capabilities = coalesce(p_capabilities, capabilities), last_sync_at = now(), updated_at = now()
   where id = r.id;
  if p_head_sha is not null and branch is not null then
    insert into public.monitored_refs (workspace_id, repository_id, ref, kind, head_sha, last_success_at)
      values (r.workspace_id, r.id, branch, 'branch', p_head_sha, now())
      on conflict (repository_id, ref) do update set head_sha = excluded.head_sha, last_success_at = now();
  end if;
  for rec in select value from jsonb_array_elements(coalesce(p_resources, '[]'::jsonb)) limit 500 loop
    key := 'gh:' || r.provider_repo_id || ':' || coalesce(rec->>'stable_key', '');
    continue when char_length(key) > 200 or coalesce(rec->>'kind', '') !~ '^[a-z][a-z-]{0,39}$'
               or char_length(btrim(coalesce(rec->>'label', ''))) not between 1 and 120;
    insert into public.resources as x (workspace_id, repository_id, stable_key, kind, label, paths)
    values (r.workspace_id, r.id, key, rec->>'kind', btrim(rec->>'label'),
            coalesce((select array_agg(left(t, 300)) from (select jsonb_array_elements_text(rec->'paths') as t limit 50) s), '{}'))
    on conflict (workspace_id, stable_key)
    do update set label = excluded.label, paths = excluded.paths, archived_at = null, updated_at = now()
      where x.repository_id = excluded.repository_id;
    n_res := n_res + 1;
  end loop;
  if p_archive_missing then
    update public.resources set archived_at = now()
     where repository_id = r.id and stable_key like 'gh:%' and archived_at is null and updated_at < now();
  end if;
  for rec in select value from jsonb_array_elements(coalesce(p_sources, '[]'::jsonb)) loop
    insert into public.sources (workspace_id, repository_id, kind, state, last_success_at, scope_note, omissions, next_action)
    values (r.workspace_id, r.id, rec->>'kind', rec->>'state', nullif(rec->>'last_success_at', '')::timestamptz, left(rec->>'scope_note', 300),
            coalesce((select array_agg(left(t, 200)) from (select jsonb_array_elements_text(rec->'omissions') as t limit 20) s), '{}'), left(rec->>'next_action', 200))
    on conflict (workspace_id, repository_id, kind)
    do update set state = excluded.state, last_success_at = excluded.last_success_at, scope_note = excluded.scope_note,
                  omissions = excluded.omissions, next_action = excluded.next_action, updated_at = now();
    n_src := n_src + 1;
  end loop;
  return jsonb_build_object('saved', true, 'resources', n_res, 'sources', n_src);
end $$;

-- A webhook delivery refreshes the "last updated" time of the sources it touches.
create function public.touch_sources(p_repository uuid, p_kinds text[]) returns integer
language plpgsql security definer set search_path = '' as $$
declare n integer;
begin
  update public.sources s set last_success_at = now(), updated_at = now()
   where s.repository_id = p_repository and s.kind = any (p_kinds) and s.state in ('current', 'limited', 'stale');
  get diagnostics n = row_count;
  return n;
end $$;

-- A repository that cannot be read at all: every core source says so, with the next action.
create function public.mark_sources(p_repository uuid, p_state text, p_next_action text, p_note text) returns integer
language plpgsql security definer set search_path = '' as $$
declare r public.repositories; k text; n integer := 0;
begin
  select * into r from public.repositories x where x.id = p_repository;
  if not found then return 0; end if;
  foreach k in array array['git', 'pull_requests', 'issues', 'checks', 'docs', 'releases'] loop
    insert into public.sources (workspace_id, repository_id, kind, state, scope_note, next_action)
    values (r.workspace_id, r.id, k, p_state, left(p_note, 300), left(p_next_action, 200))
    on conflict (workspace_id, repository_id, kind)
    do update set state = excluded.state, scope_note = excluded.scope_note, next_action = excluded.next_action, updated_at = now();
    n := n + 1;
  end loop;
  insert into public.activity (workspace_id, repository_id, kind, subject, summary)
    values (r.workspace_id, r.id, 'source.' || p_state, r.id::text, left('Sources for ' || r.full_name || ' are ' || p_state || ': ' || p_note, 280));
  return n;
end $$;

-- ------------------------------------------------------------------ grants
revoke execute on function public.can_connect_repositories(uuid) from public, anon;
grant execute on function public.can_connect_repositories(uuid) to authenticated;

revoke execute on function public.connect_installation(uuid, text, bigint, text, jsonb) from public, anon, authenticated;
revoke execute on function public.connect_repository(uuid, text, uuid, bigint, text, text, text, integer) from public, anon, authenticated;
revoke execute on function public.record_entitlements(uuid, text, uuid[], integer) from public, anon, authenticated;
revoke execute on function public.set_installation_status(bigint, text) from public, anon, authenticated;
revoke execute on function public.set_repository_status(bigint, bigint, text) from public, anon, authenticated;
revoke execute on function public.resolve_scopes(bigint, bigint) from public, anon, authenticated;
revoke execute on function public.resolve_project_scopes(bigint, text) from public, anon, authenticated;
revoke execute on function public.apply_fact(uuid, uuid, text, text, text, text, timestamptz, uuid[]) from public, anon, authenticated;
revoke execute on function public.record_ref_update(uuid, text, text, text, text, boolean, boolean) from public, anon, authenticated;
revoke execute on function public.sync_target(uuid) from public, anon, authenticated;
revoke execute on function public.save_sync_result(uuid, text, text, text, jsonb, boolean, jsonb, jsonb) from public, anon, authenticated;
revoke execute on function public.touch_sources(uuid, text[]) from public, anon, authenticated;
revoke execute on function public.mark_sources(uuid, text, text, text) from public, anon, authenticated;

grant execute on function public.connect_installation(uuid, text, bigint, text, jsonb) to service_role;
grant execute on function public.connect_repository(uuid, text, uuid, bigint, text, text, text, integer) to service_role;
grant execute on function public.record_entitlements(uuid, text, uuid[], integer) to service_role;
grant execute on function public.set_installation_status(bigint, text) to service_role;
grant execute on function public.set_repository_status(bigint, bigint, text) to service_role;
grant execute on function public.resolve_scopes(bigint, bigint) to service_role;
grant execute on function public.resolve_project_scopes(bigint, text) to service_role;
grant execute on function public.apply_fact(uuid, uuid, text, text, text, text, timestamptz, uuid[]) to service_role;
grant execute on function public.record_ref_update(uuid, text, text, text, text, boolean, boolean) to service_role;
grant execute on function public.sync_target(uuid) to service_role;
grant execute on function public.save_sync_result(uuid, text, text, text, jsonb, boolean, jsonb, jsonb) to service_role;
grant execute on function public.touch_sources(uuid, text[]) to service_role;
grant execute on function public.mark_sources(uuid, text, text, text) to service_role;
