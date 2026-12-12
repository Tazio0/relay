-- Two small service-role helpers used by the GitHub connection routes.

-- May this person connect repositories in this workspace? The route asks with the identity of the
-- verified session, so a mistaken or forged request cannot start a connection for someone else.
create function public.user_can_connect(p_workspace uuid, p_user text) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.user_can_connect(p_workspace, p_user)
$$;

-- The installations and repositories a workspace has approved, for confirming a member's own access.
create function public.workspace_connections(p_workspace uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'installation_id', i.id,
           'external_installation_id', i.external_installation_id,
           'repositories', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'provider_repo_id', r.provider_repo_id))
                                       from public.repositories r
                                      where r.workspace_id = i.workspace_id and r.installation_id = i.id and r.status in ('active', 'paused')), '[]'::jsonb))), '[]'::jsonb)
    from public.provider_installations i
   where i.workspace_id = p_workspace and i.status = 'active'
$$;

revoke execute on function public.user_can_connect(uuid, text) from public, anon, authenticated;
revoke execute on function public.workspace_connections(uuid) from public, anon, authenticated;
grant execute on function public.user_can_connect(uuid, text) to service_role;
grant execute on function public.workspace_connections(uuid) to service_role;
