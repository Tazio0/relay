-- Repository ids are unique within their provider. GitLab uses the negated project id
-- for its synthetic installation key, outside the positive GitHub webhook namespace.
alter table public.provider_installations drop constraint provider_installations_provider_check;
alter table public.provider_installations add constraint provider_installations_provider_check
  check ((provider = 'github' and external_installation_id > 0) or (provider = 'gitlab' and external_installation_id < 0));
alter table public.repositories add column provider text not null default 'github' check (provider in ('github','gitlab'));
alter table public.repositories drop constraint repositories_workspace_id_provider_repo_id_key;
alter table public.repositories add unique (workspace_id,provider,provider_repo_id);
alter table public.repositories drop constraint repositories_full_name_check;
alter table public.repositories add constraint repositories_full_name_check check (
  (provider = 'github' and full_name ~ '^[A-Za-z0-9_.-]{1,100}/[A-Za-z0-9_.-]{1,100}$')
  or (provider = 'gitlab' and char_length(full_name) <= 512 and full_name ~ '^[A-Za-z0-9_.-]+(/[A-Za-z0-9_.-]+)+$'));
alter table public.provider_installations add unique (workspace_id, id, provider);
alter table public.repositories add foreign key (workspace_id,installation_id,provider)
  references public.provider_installations(workspace_id,id,provider) on delete cascade;

-- GitHub connection and revalidation must leave other providers alone.
create or replace function public.connect_repository(p_workspace uuid, p_user text, p_installation uuid, p_provider_repo_id bigint,
                                          p_full_name text, p_visibility text, p_default_branch text, p_entitlement_minutes integer) returns uuid
language plpgsql security definer set search_path = '' as $$
declare repo uuid; n integer;
begin
  if not private.user_can_connect(p_workspace, p_user) then raise exception 'not allowed' using errcode = '42501'; end if;
  if not exists (select 1 from public.provider_installations i where i.id = p_installation and i.workspace_id = p_workspace and i.status = 'active' and i.provider = 'github') then
    raise exception 'The installation is not active in this workspace' using errcode = 'P0001';
  end if;
  select count(*) into n from public.repositories r where r.workspace_id = p_workspace and r.status in ('active', 'paused');
  if n >= 50 and not exists (select 1 from public.repositories r where r.workspace_id = p_workspace and r.provider = 'github' and r.provider_repo_id = p_provider_repo_id) then
    raise exception 'A workspace can monitor at most 50 repositories' using errcode = 'P0001';
  end if;
  insert into public.repositories as r (workspace_id, installation_id, provider_repo_id, full_name, visibility, default_branch)
  values (p_workspace, p_installation, p_provider_repo_id, p_full_name, p_visibility, p_default_branch)
  on conflict (workspace_id, provider, provider_repo_id)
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
create or replace function public.record_entitlements(p_workspace uuid, p_user text, p_repositories uuid[], p_minutes integer) returns integer
language plpgsql security definer set search_path = '' as $$
declare n integer;
begin
  if p_minutes is null or p_minutes < 5 or p_minutes > 1440 then raise exception 'invalid entitlement lifetime' using errcode = 'P0001'; end if;
  delete from public.repo_entitlements where workspace_id = p_workspace and user_id = p_user and repository_id in (select r.id from public.repositories r where r.provider = 'github') and repository_id <> all (coalesce(p_repositories, '{}'));
  insert into public.repo_entitlements (workspace_id, repository_id, user_id, expires_at)
    select p_workspace, r.id, p_user, now() + make_interval(mins => p_minutes)
    from public.repositories r
    join public.memberships m on m.workspace_id = r.workspace_id and m.user_id = p_user
    where r.workspace_id = p_workspace and r.provider = 'github' and r.id = any (coalesce(p_repositories, '{}'))
  on conflict (workspace_id, repository_id, user_id) do update set verified_at = now(), expires_at = excluded.expires_at;
  get diagnostics n = row_count;
  return n;
end $$;

create or replace function public.workspace_connections(p_workspace uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'installation_id', i.id,
           'external_installation_id', i.external_installation_id,
           'repositories', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'provider_repo_id', r.provider_repo_id))
                                       from public.repositories r
                                      where r.workspace_id = i.workspace_id and r.installation_id = i.id and r.status in ('active', 'paused')), '[]'::jsonb))), '[]'::jsonb)
    from public.provider_installations i
   where i.workspace_id = p_workspace and i.status = 'active' and i.provider = 'github'
$$;

-- Only touch repositories changed by this installation, even when provider ids coincide.
create or replace function public.set_repository_status(p_external_installation bigint, p_provider_repo_id bigint, p_status text) returns integer
language plpgsql security definer set search_path = '' as $$
declare affected uuid[];
begin
  if p_status not in ('active', 'access-removed') then raise exception 'unknown status' using errcode = 'P0001'; end if;
  with target as (
    select r.id, r.workspace_id from public.repositories r
      join public.provider_installations i on i.id = r.installation_id and i.workspace_id = r.workspace_id
     where i.provider = 'github' and i.external_installation_id = p_external_installation and r.provider_repo_id = p_provider_repo_id
       and ((p_status = 'access-removed' and r.status in ('active', 'paused')) or (p_status = 'active' and r.status = 'access-removed'))),
  changed as (update public.repositories r set status = p_status, updated_at = now() from target t where r.id = t.id returning r.id, r.workspace_id)
  select array_agg(id) into affected from changed;
  if affected is null then return 0; end if;
  if p_status = 'access-removed' then
    update public.sync_jobs j set status = 'cancelled', claimed_by = null, claimed_until = null, updated_at = now()
     where j.status in ('queued', 'running') and j.repository_id = any(affected);
    update public.sources s set state = 'permission-required', next_action = 'Add the repository back to the GitHub App installation.', updated_at = now()
     where s.repository_id = any(affected);
  else
    insert into public.sync_jobs (workspace_id, repository_id, kind)
      select r.workspace_id, r.id, 'refresh' from public.repositories r where r.id = any(affected)
      on conflict (repository_id, kind) where status in ('queued', 'running') do nothing;
  end if;
  insert into public.activity (workspace_id, repository_id, kind, subject, summary)
    select r.workspace_id, r.id, 'repository.' || p_status, r.id::text, case when p_status = 'active' then 'Repository access restored' else 'Repository access removed on GitHub' end
      from public.repositories r where r.id = any(affected);
  return cardinality(affected);
end $$;

-- A GitLab read always needs a current user grant. Never queue it in the GitHub worker.
create function private.enforce_sync_provider() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if exists(select 1 from public.repositories where id = new.repository_id and provider <> 'github') then
    raise exception 'use provider sync' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger sync_provider before insert on public.sync_jobs for each row execute function private.enforce_sync_provider();

-- Only the server calls this function after re-reading the numeric project id through GitLab.
-- A member confirming access cannot create, change or reconnect a project.
create function public.save_gitlab_project(p_workspace uuid,p_user text,p_project bigint,p_path text,
  p_visibility text,p_branch text,p_sha text,p_previous text,p_resources uuid[],p_sources jsonb,p_action text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  repo public.repositories; inst uuid; head text; is_manager boolean; ref_id uuid;
begin
  if p_project is null or p_project <= 0 or p_action is null or p_action not in ('connect','sync','confirm')
    or not exists (select 1 from public.memberships where workspace_id=p_workspace and user_id=p_user) then
    raise exception 'not allowed' using errcode='42501';
  end if;
  perform 1 from public.workspaces where id=p_workspace for update;
  select * into repo from public.repositories
    where workspace_id=p_workspace and provider='gitlab' and provider_repo_id=p_project for update;
  is_manager := private.user_can_connect(p_workspace,p_user);
  if p_action='connect' then
    if not is_manager then raise exception 'not allowed' using errcode='42501'; end if;
    if (repo.id is null or repo.status not in ('active','paused')) and
       (select count(*) from public.repositories where workspace_id=p_workspace and status in ('active','paused')) >= 50 then
      raise exception 'repository limit';
    end if;
    insert into public.provider_installations as i (workspace_id,provider,external_installation_id,account_login,connected_by)
      values (p_workspace,'gitlab',-p_project,left(split_part(p_path,'/',1),100),p_user)
      on conflict (workspace_id,provider,external_installation_id) do update set status='active',updated_at=now() returning i.id into inst;
    insert into public.repositories as r (provider,workspace_id,installation_id,provider_repo_id,full_name,visibility,default_branch)
      values ('gitlab',p_workspace,inst,p_project,p_path,p_visibility,p_branch)
      on conflict (workspace_id,provider,provider_repo_id) do update set status='active',updated_at=now() returning r.* into repo;
    insert into public.activity(workspace_id,repository_id,actor,kind,subject,summary)
      values (p_workspace,repo.id,p_user,'repository.connected',repo.id::text,'Connected GitLab project ' || left(p_path,180));
  elsif repo.id is null or repo.status <> 'active' or not exists (
    select 1 from public.memberships m where m.workspace_id=p_workspace and m.user_id=p_user
    and (m.scope_all or exists(select 1 from public.membership_scopes s where s.workspace_id=p_workspace and s.user_id=p_user and s.repository_id=repo.id))
    and (p_action='confirm' or m.role in ('owner','lead'))) then
    raise exception 'not allowed' using errcode='42501';
  end if;
  insert into public.repo_entitlements (workspace_id,repository_id,user_id,expires_at)
    values(p_workspace,repo.id,p_user,now()+interval '1 hour')
    on conflict(workspace_id,repository_id,user_id) do update set verified_at=now(),expires_at=excluded.expires_at;
  if p_action='confirm' then return repo.id; end if;
  select head_sha into head from public.monitored_refs where repository_id=repo.id and ref=p_branch;
  if head is distinct from p_previous then raise exception 'project changed, refresh' using errcode='40001'; end if;
  if exists (select 1 from unnest(p_resources) as res(id) where not exists
    (select 1 from public.resources r where r.id=res.id and r.repository_id=repo.id and r.archived_at is null))
    then raise exception 'invalid resource' using errcode='42501'; end if;
  update public.repositories set full_name=p_path, updated_at=now() where id=repo.id;
  perform public.save_sync_result(repo.id,p_sha,p_branch,p_visibility,'[]'::jsonb,false,p_sources,null);
  if p_sha is not null and p_branch is not null then
    insert into public.resources as x (workspace_id,repository_id,stable_key,kind,label)
      values (p_workspace,repo.id,'gl:' || p_project || ':ref:' || md5(p_branch),'component',left(p_path || ' · ' || p_branch,120))
      on conflict(workspace_id,stable_key) do update set label=excluded.label,archived_at=null where x.repository_id=excluded.repository_id
      returning x.id into ref_id;
    if head is distinct from p_sha then
      insert into public.change_events(workspace_id,repository_id,fact_key,kind,head_sha,summary,resource_ids,occurred_at)
        values (p_workspace,repo.id,'gl:' || p_project || ':' || md5(p_branch) || ':' || gen_random_uuid(),'push',p_sha,
                left('GitLab · ' || p_path || ' · ' || p_branch || ' @ ' || left(p_sha,10),280),
                array_prepend(ref_id,coalesce(p_resources,'{}')),now());
    end if;
  end if;
  return repo.id;
end $$;
revoke execute on function public.save_gitlab_project(uuid,text,bigint,text,text,text,text,text,uuid[],jsonb,text) from public,anon,authenticated;
grant execute on function public.save_gitlab_project(uuid,text,bigint,text,text,text,text,text,uuid[],jsonb,text) to service_role;
