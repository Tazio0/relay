-- Retire the old connector in already-migrated workspaces. Keep repository IDs
-- and history intact so references from releases, reviews and tasks survive.
drop function if exists public.save_gitlab_project(uuid,text,bigint,text,text,text,text,text,uuid[],jsonb,text);

update public.repositories set status = 'disconnected'
 where provider <> 'github' and status <> 'disconnected';
update public.provider_installations set status = 'removed'
 where provider <> 'github' and status <> 'removed';
delete from public.repo_entitlements e using public.repositories r
 where e.repository_id = r.id and r.provider <> 'github';

-- NOT VALID permits existing, disconnected rows to stay in place. PostgreSQL
-- still enforces these checks on every subsequent insert and update.
alter table public.provider_installations
  drop constraint provider_installations_provider_check,
  add constraint provider_installations_provider_check
    check (provider = 'github' and external_installation_id > 0) not valid;
alter table public.repositories
  drop constraint repositories_provider_check,
  drop constraint repositories_full_name_check,
  add constraint repositories_provider_check check (provider = 'github') not valid,
  add constraint repositories_full_name_check
    check (full_name ~ '^[A-Za-z0-9_.-]{1,100}/[A-Za-z0-9_.-]{1,100}$') not valid;

alter policy installations_select on public.provider_installations
  using (provider = 'github' and private.can_manage_connections(workspace_id));

-- A retired public repository must not appear as a GitHub repository or
-- expose its events via another table's row policy.
create or replace function private.can_see_repo(ws uuid, repo uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
    from public.memberships m
    join public.repositories r on r.workspace_id = m.workspace_id and r.id = repo
    where m.workspace_id = ws and m.user_id = (select auth.uid()) and r.provider = 'github'
      and (m.scope_all or exists (
        select 1 from public.membership_scopes s
        where s.workspace_id = m.workspace_id and s.user_id = m.user_id and s.repository_id = r.id))
      and (r.visibility = 'public' or exists (
        select 1 from public.repo_entitlements e
        where e.workspace_id = ws and e.repository_id = r.id and e.user_id = m.user_id and e.expires_at > now()))
  )
$$;
