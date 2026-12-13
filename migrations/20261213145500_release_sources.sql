-- Only connection managers can add project reads, limited to the approved
-- installation's own organisation. The reader filters items by repository ID.
create function public.set_project_link(p_repository uuid, p_number integer, p_link boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare r public.repositories; org text;
begin
  select * into r from public.repositories where id = p_repository and status = 'active';
  if not found or not private.can_manage_connections(r.workspace_id)
     or not private.can_read_repo_data(r.workspace_id,r.id) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  org := split_part(r.full_name,'/',1);
  perform 1 from public.provider_installations where id = r.installation_id and status = 'active' for update;
  if not found then raise exception 'installation unavailable' using errcode = '42501'; end if;
  if p_link then
    if (select count(*) from public.monitored_projects where installation_id = r.installation_id) >= 3 then
      raise exception 'You can link up to three projects per installation.';
    end if;
    insert into public.monitored_projects(workspace_id,installation_id,org_login,project_number)
    values(r.workspace_id,r.installation_id,org,p_number) on conflict do nothing;
  else
    delete from public.monitored_projects where workspace_id = r.workspace_id and installation_id = r.installation_id
      and org_login = org and project_number = p_number;
  end if;
end $$;
revoke execute on function public.set_project_link(uuid,integer,boolean) from public, anon;
grant execute on function public.set_project_link(uuid,integer,boolean) to authenticated;

-- Include the most recently configured release branches in bounded catch-up.
-- A fifth entry lets the reader report when the four-branch bound is reached.
create or replace function public.sync_target(p_repository uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'workspace_id', r.workspace_id, 'repository_id', r.id, 'provider_repo_id', r.provider_repo_id, 'full_name', r.full_name,
    'default_branch', r.default_branch, 'content_inspection', r.content_inspection, 'status', r.status,
    'installation_external_id', i.external_installation_id, 'installation_status', i.status,
    'branches', array(select rr.ref from public.release_repositories rr join public.releases rel on rel.id = rr.release_id
      where rr.repository_id = r.id and rr.ref is distinct from r.default_branch and rel.status = 'active'
      group by rr.ref order by max(rr.updated_at) desc, rr.ref limit 5),
    'projects', coalesce((select jsonb_agg(jsonb_build_object('org_login', p.org_login, 'number', p.project_number))
      from public.monitored_projects p where p.workspace_id = r.workspace_id and p.installation_id = i.id), '[]'::jsonb))
  from public.repositories r
  join public.provider_installations i on i.id = r.installation_id and i.workspace_id = r.workspace_id
  where r.id = p_repository
$$;
