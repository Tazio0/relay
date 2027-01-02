-- Persist provider refs on change events. Older events remain NULL and are treated as relevant
-- conservatively by release analysis.
alter table public.change_events
  add column ref text check (ref is null or char_length(ref) between 1 and 300);

drop function public.apply_fact(uuid, uuid, text, text, text, text, timestamptz, uuid[]);
create function public.apply_fact(
  p_workspace uuid, p_repository uuid, p_fact_key text, p_kind text, p_head_sha text,
  p_summary text, p_occurred_at timestamptz, p_resource_ids uuid[], p_ref text default null
) returns boolean
language plpgsql security definer set search_path = '' as $$
declare inserted uuid;
begin
  if p_ref is not null and char_length(p_ref) not between 1 and 300 then
    raise exception 'invalid ref' using errcode = '22023';
  end if;
  if p_repository is not null and not exists (
       select 1 from public.repositories r where r.id = p_repository and r.workspace_id = p_workspace and r.status in ('active', 'paused')) then
    return false;
  end if;
  insert into public.change_events (workspace_id, repository_id, fact_key, kind, ref, head_sha, summary, resource_ids, occurred_at)
  values (p_workspace, p_repository, left(p_fact_key, 200), p_kind, p_ref, p_head_sha, left(p_summary, 280),
          coalesce((select array_agg(x.id) from public.resources x where x.workspace_id = p_workspace and x.id = any (coalesce(p_resource_ids, '{}'))), '{}'),
          p_occurred_at)
  on conflict (workspace_id, fact_key) do nothing
  returning id into inserted;
  return inserted is not null;
end $$;
revoke execute on function public.apply_fact(uuid, uuid, text, text, text, text, timestamptz, uuid[], text) from public, anon, authenticated;
grant execute on function public.apply_fact(uuid, uuid, text, text, text, text, timestamptz, uuid[], text) to service_role;

-- Sync adds missing manifest resources and proposed links only. Existing resources, review decisions,
-- rejected links and unrelated graph data are left untouched.
create function public.save_manifest_graph(p_repository uuid, p_resources jsonb, p_dependencies jsonb)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  repo public.repositories;
  item jsonb;
  n_resources integer := 0;
  n_dependencies integer := 0;
  declared_count integer;
begin
  select * into repo from public.repositories r
    where r.id = p_repository and r.status in ('active', 'paused') for update;
  if not found then
    raise exception 'repository is not available for sync' using errcode = '42501';
  end if;
  if jsonb_typeof(p_resources) is distinct from 'array'
     or jsonb_typeof(p_dependencies) is distinct from 'array' then
    raise exception 'invalid manifest graph size' using errcode = '22023';
  end if;
  if jsonb_array_length(p_resources) not between 1 and 1000
     or jsonb_array_length(p_dependencies) > 5000 then
    raise exception 'invalid manifest graph size' using errcode = '22023';
  end if;

  for item in select value from jsonb_array_elements(p_resources) loop
    if coalesce(item->>'id', '') !~ '^[a-z0-9][a-z0-9._-]{0,63}$'
       or coalesce(item->>'kind', '') !~ '^[a-z][a-z-]{0,30}$'
       or char_length(btrim(coalesce(item->>'label', ''))) not between 1 and 120 then
      raise exception 'invalid manifest resource' using errcode = '22023';
    end if;
    if item ? 'paths' and jsonb_typeof(item->'paths') <> 'array' then
      raise exception 'invalid manifest resource paths' using errcode = '22023';
    end if;
    if item ? 'paths' and jsonb_array_length(item->'paths') > 50 then
      raise exception 'too many manifest resource paths' using errcode = '22023';
    end if;
  end loop;
  select count(*), count(distinct x.id) into declared_count, n_dependencies
    from jsonb_to_recordset(p_resources) as x(id text);
  if declared_count <> n_dependencies then
    raise exception 'duplicate manifest resource id' using errcode = '22023';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_dependencies) as e(value)
    where coalesce(e.value->>'from_id', '') !~ '^[a-z0-9][a-z0-9._-]{0,63}$'
       or coalesce(e.value->>'to_id', '') !~ '^[a-z0-9][a-z0-9._-]{0,63}$'
       or coalesce(e.value->>'kind', 'declares') !~ '^[a-z][a-z-]{0,30}$'
       or char_length(btrim(coalesce(e.value->>'evidence', ''))) not between 1 and 200
  ) then
    raise exception 'invalid manifest dependency' using errcode = '22023';
  end if;

  insert into public.resources (workspace_id, repository_id, stable_key, kind, label, paths)
    select repo.workspace_id, repo.id, 'manifest:' || repo.id::text || ':' || x.id,
           x.kind, btrim(x.label), coalesce(x.paths, '{}')
    from jsonb_to_recordset(p_resources) as x(id text, kind text, label text, paths text[])
    on conflict (workspace_id, stable_key) do nothing;
  get diagnostics n_resources = row_count;

  if exists (
    select 1 from jsonb_to_recordset(p_resources) as x(id text)
    left join public.resources r on r.workspace_id = repo.workspace_id
      and r.repository_id = repo.id and r.stable_key = 'manifest:' || repo.id::text || ':' || x.id
    where r.id is null
  ) then
    raise exception 'manifest resource key is already in use' using errcode = '23505';
  end if;
  if exists (
    select 1 from jsonb_to_recordset(p_dependencies) as d(from_id text, to_id text)
    where not exists (select 1 from jsonb_to_recordset(p_resources) as x(id text) where x.id = d.from_id)
       or not exists (select 1 from jsonb_to_recordset(p_resources) as x(id text) where x.id = d.to_id)
       or d.from_id = d.to_id
  ) then
    raise exception 'manifest dependency names an unknown resource' using errcode = '22023';
  end if;

  with declared as (
    select x.id, r.id as resource_id
    from jsonb_to_recordset(p_resources) as x(id text)
    join public.resources r on r.workspace_id = repo.workspace_id and r.repository_id = repo.id
      and r.stable_key = 'manifest:' || repo.id::text || ':' || x.id
  )
  insert into public.dependencies (workspace_id, from_resource, to_resource, kind, confidence, status, evidence)
    select repo.workspace_id, a.resource_id, b.resource_id, coalesce(d.kind, 'declares'),
           'inferred', 'proposed', 'From .relay.json: ' || btrim(d.evidence)
    from jsonb_to_recordset(p_dependencies) as d(from_id text, to_id text, kind text, evidence text)
    join declared a on a.id = d.from_id
    join declared b on b.id = d.to_id
    where not exists (
      select 1 from public.dependencies existing
      where existing.workspace_id = repo.workspace_id
        and existing.from_resource = a.resource_id and existing.to_resource = b.resource_id
        and existing.kind = coalesce(d.kind, 'declares')
    );
  get diagnostics n_dependencies = row_count;
  return jsonb_build_object('resources', n_resources, 'dependencies', n_dependencies);
end $$;
revoke execute on function public.save_manifest_graph(uuid, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.save_manifest_graph(uuid, jsonb, jsonb) to service_role;

-- Keep the restricted-input check in step with release ref scoping. Events with no ref, and
-- upstream repositories without a configured candidate ref, remain conservatively relevant.
create or replace function public.release_has_restricted_inputs(p_release uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  with recursive target as (
    select workspace_id as ws from public.releases where id = p_release and private.is_member(workspace_id)
  ), repos as (
    select rr.repository_id as id, rr.ref from public.release_repositories rr
    join target t on t.ws = rr.workspace_id where rr.release_id = p_release
  ), inputs as (
    select r.id, r.workspace_id from public.resources r join target t on t.ws = r.workspace_id
    where r.archived_at is null and (r.repository_id is null or r.repository_id in (select id from repos))
    union
    select r.id, r.workspace_id from inputs i
    join public.dependencies d on d.workspace_id = i.workspace_id and d.to_resource = i.id
    join public.resources r on r.workspace_id = i.workspace_id and r.id = d.from_resource
    where d.status not in ('retired','rejected') and r.archived_at is null
  )
  select exists (select 1 from target t cross join repos r where not private.can_read_repo_data(t.ws,r.id))
  or exists (select 1 from inputs i where not private.can_read_resource(i.workspace_id,i.id))
  or exists (
    select 1 from public.change_events c join target t on t.ws = c.workspace_id
    where c.kind in ('manual','ref-update','pull-request','push','wiki')
      and (c.repository_id in (select id from repos) or c.resource_ids && array(select id from inputs))
      and (
        c.ref is null
        or not exists (select 1 from repos rr where rr.id = c.repository_id)
        or exists (
          select 1 from repos rr where rr.id = c.repository_id and (
            c.ref = rr.ref
            or (rr.ref !~ '^refs/(heads|tags)/' and c.ref in ('refs/heads/' || rr.ref, 'refs/tags/' || rr.ref))
            or (c.ref !~ '^refs/(heads|tags)/' and rr.ref in ('refs/heads/' || c.ref, 'refs/tags/' || c.ref))
          )
        )
      )
      and (not private.can_read_all_resources(t.ws,c.resource_ids)
        or (c.repository_id is not null and not private.can_read_repo_data(t.ws,c.repository_id)))
  )
  or exists (
    select 1 from public.recovery_plans p join target t on t.ws = p.workspace_id
    join public.plan_tasks k on k.workspace_id = t.ws and k.plan_id = p.id
    where p.release_id = p_release and p.status = 'approved' and k.resource_id is not null
      and not private.can_read_resource(t.ws,k.resource_id)
  )
$$;

-- GitLab's sync endpoint writes changes directly rather than through apply_fact; retain its ref too.
create or replace function public.save_gitlab_project(p_workspace uuid,p_user text,p_project bigint,p_path text,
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
      insert into public.change_events(workspace_id,repository_id,fact_key,kind,ref,head_sha,summary,resource_ids,occurred_at)
        values (p_workspace,repo.id,'gl:' || p_project || ':' || md5(p_branch) || ':' || gen_random_uuid(),'ref-update',
                'refs/heads/' || p_branch,p_sha,left('GitLab · ' || p_path || ' · ' || p_branch || ' @ ' || left(p_sha,10),280),
                array_prepend(ref_id,coalesce(p_resources,'{}')),now());
    end if;
  end if;
  return repo.id;
end $$;
revoke execute on function public.save_gitlab_project(uuid,text,bigint,text,text,text,text,text,uuid[],jsonb,text) from public, anon, authenticated;
grant execute on function public.save_gitlab_project(uuid,text,bigint,text,text,text,text,text,uuid[],jsonb,text) to service_role;
