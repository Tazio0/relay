-- Import the graph as the caller. Failed edges roll back the entire import.
-- Stable IDs belong to a repository, or to the workspace for shared resources.
create function public.import_graph(p_workspace uuid, p_repository uuid, p_graph jsonb)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  prefix text := 'manifest:' || coalesce(p_repository::text || ':', '');
  resources_count integer;
  edges_count integer;
begin
  if not private.has_role(p_workspace, array['owner','lead']) or
     (p_repository is not null and not private.can_read_repo_data(p_workspace, p_repository)) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if jsonb_typeof(p_graph->'resources') is distinct from 'array'
     or jsonb_typeof(p_graph->'dependencies') is distinct from 'array'
     or jsonb_array_length(p_graph->'resources') not between 1 and 1000
     or jsonb_array_length(p_graph->'dependencies') > 5000 then
    raise exception 'invalid graph size' using errcode = '22023';
  end if;
  insert into public.resources(workspace_id,repository_id,stable_key,kind,label,paths)
    select p_workspace,p_repository,prefix || r.id,r.kind,r.label,coalesce(r.paths,'{}')
    from jsonb_to_recordset(p_graph->'resources') as r(id text,kind text,label text,paths text[])
    where r.id ~ '^[a-z0-9][a-z0-9._-]{0,63}$';
  get diagnostics resources_count = row_count;
  if resources_count <> jsonb_array_length(p_graph->'resources') then
    raise exception 'invalid resource id' using errcode = '22023';
  end if;

  with declared as (
    select r.id, x.item->>'id' as key from jsonb_array_elements(p_graph->'resources') as x(item)
    join public.resources r on r.workspace_id = p_workspace and r.stable_key = prefix || (x.item->>'id')
  )
  insert into public.dependencies(workspace_id,from_resource,to_resource,kind,confidence,status,evidence,created_by)
    select p_workspace,a.id,b.id,coalesce(d->>'kind','references'),d->>'confidence','active',d->>'evidence',auth.uid()
    from jsonb_array_elements(p_graph->'dependencies') as edges(d)
    join declared a on a.key = d->>'from'
    join declared b on b.key = d->>'to';
  get diagnostics edges_count = row_count;
  if edges_count <> jsonb_array_length(p_graph->'dependencies') then
    raise exception 'unknown resource in dependency' using errcode = '22023';
  end if;
  return jsonb_build_object('resources',resources_count,'dependencies',edges_count);
end $$;
revoke execute on function public.import_graph(uuid, uuid, jsonb) from public, anon;
grant execute on function public.import_graph(uuid, uuid, jsonb) to authenticated;

-- A manual change may have no repository_id but still refer to private resources.
alter policy events_select on public.change_events using (
  private.is_member(workspace_id)
  and (repository_id is null or private.can_read_repo_data(workspace_id,repository_id))
  and private.can_read_all_resources(workspace_id,resource_ids)
);

-- Save the role and repository grants atomically, rejecting stale editor state.
create function public.save_member_access(p_workspace uuid, p_user text, p_version integer,
  p_role text, p_can_connect boolean, p_scope_all boolean, p_repositories uuid[])
returns void language plpgsql security definer set search_path = '' as $$
declare current_version integer;
begin
  if not private.has_role(p_workspace, array['owner']) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  select version into current_version from public.memberships
    where workspace_id = p_workspace and user_id = p_user for update;
  if not found or current_version is distinct from p_version then
    raise exception 'stale_member' using errcode = '40001';
  end if;
  perform public.set_member_access(p_workspace,p_user,p_role,p_can_connect,p_scope_all);
  if p_role <> 'owner' and not p_scope_all then
    if exists (select 1 from unnest(p_repositories) as g(id) where not exists (
      select 1 from public.repositories r where r.workspace_id = p_workspace and r.id = g.id)) then
      raise exception 'unknown repository' using errcode = '22023';
    end if;
    perform public.set_member_scope(p_workspace,p_user,p_repositories);
  else
    delete from public.membership_scopes where workspace_id = p_workspace and user_id = p_user;
  end if;
end $$;
revoke execute on function public.save_member_access(uuid,text,integer,text,boolean,boolean,uuid[]) from public, anon;
grant execute on function public.save_member_access(uuid,text,integer,text,boolean,boolean,uuid[]) to authenticated;

-- Replace one request per release with a single caller-scoped check.
create function public.restricted_releases(p_workspace uuid, p_releases uuid[])
returns uuid[] language sql stable security invoker set search_path = '' as $$
  select array(select r.id from public.releases r
    where r.workspace_id = p_workspace and r.id = any(p_releases)
    and public.release_has_restricted_inputs(r.id) order by r.id)
$$;
revoke execute on function public.restricted_releases(uuid,uuid[]) from public, anon;
grant execute on function public.restricted_releases(uuid,uuid[]) to authenticated;

-- Detect changes to the slower, cached tables without downloading the graph on every poll.
-- Use only rows already visible under RLS, including expiring private repository grants.
create function public.workspace_snapshot_key(p_workspace uuid)
returns text language sql stable security invoker set search_path = '' as $$
  select md5(coalesce(string_agg(stamp, ',' order by stamp), '')) from (
    select 'm:' || user_id || ':' || version as stamp from public.memberships
      where workspace_id = p_workspace and user_id = auth.uid()
    union all select 'r:' || id || ':' || status from public.repositories where workspace_id = p_workspace
    union all select 'n:' || id || ':' || version from public.resources where workspace_id = p_workspace
    union all select 'e:' || id || ':' || version from public.dependencies where workspace_id = p_workspace
    union all select 'l:' || id || ':' || version from public.releases where workspace_id = p_workspace
    union all select 'g:' || id from public.release_gates where workspace_id = p_workspace
    union all select 'c:' || release_id || ':' || repository_id || ':' || ref || ':' || coalesce(head_sha,'')
      from public.release_repositories where workspace_id = p_workspace
  ) visible
$$;
revoke execute on function public.workspace_snapshot_key(uuid) from public, anon;
grant execute on function public.workspace_snapshot_key(uuid) to authenticated;

-- Follow the same upstream paths as relevantReleaseChanges. A missing input
-- must not produce Ready simply because the person cannot see it. Return only
-- a boolean, never a hidden repository, change, task or resource identifier.
create or replace function public.release_has_restricted_inputs(p_release uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  with recursive target as (
    select workspace_id as ws from public.releases where id = p_release and private.is_member(workspace_id)
  ), repos as (
    select rr.repository_id as id from public.release_repositories rr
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
    where c.kind in ('manual','ref-update','pull-request','wiki')
      and (c.repository_id in (select id from repos) or c.resource_ids && array(select id from inputs))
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
