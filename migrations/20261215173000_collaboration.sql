-- Serialize membership and link changes on the workspace before checking permissions.
-- NO KEY UPDATE leaves ordinary workspace foreign-key checks unblocked.
-- Keep the cutoff private and independent of future activity-log retention.
create table private.member_removals (
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  user_id text not null,
  removed_at timestamptz not null,
  last_version integer not null,
  primary key (workspace_id, user_id)
);
revoke all on private.member_removals from public, anon, authenticated;
alter table private.member_removals enable row level security;
insert into private.member_removals (workspace_id, user_id, removed_at, last_version)
  select workspace_id, subject, max(created_at), 0 from public.activity
  where kind = 'member.removed' and subject is not null group by workspace_id, subject;

-- Retire outstanding grants made by people who have already lost ownership.
update public.join_links j set revoked_at = clock_timestamp()
  where j.revoked_at is null and j.expires_at > now() and j.use_count < j.max_uses
  and not exists (select 1 from public.memberships m where m.workspace_id = j.workspace_id
                  and m.user_id = j.created_by and m.role = 'owner');

create function private.membership_departure() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    -- A parent workspace deletion cascades to both tables.
    insert into private.member_removals (workspace_id, user_id, removed_at, last_version)
      select old.workspace_id, old.user_id, clock_timestamp(), old.version
      where exists (select 1 from public.workspaces w where w.id = old.workspace_id)
      on conflict (workspace_id, user_id) do update
        set removed_at = excluded.removed_at, last_version = excluded.last_version;
  end if;
  if old.role = 'owner' and (tg_op = 'DELETE' or new.role <> 'owner') then
    update public.join_links set revoked_at = clock_timestamp()
      where workspace_id = old.workspace_id and created_by = old.user_id
      and revoked_at is null and expires_at > now() and use_count < max_uses;
  end if;
  if tg_op = 'DELETE' or (new.role = 'viewer' and old.role <> 'viewer') then
    update public.plan_tasks set owner_user_id = null
      where workspace_id = old.workspace_id and owner_user_id = old.user_id and status in ('todo','doing');
  end if;
  return null;
end $$;
revoke execute on function private.membership_departure() from public, anon, authenticated;
create trigger membership_departure after delete or update of role on public.memberships
  for each row execute function private.membership_departure();

-- A proposed plan may refer to someone who has left since it was drafted.
-- Leave those tasks unassigned on approval. Reject stale manual reassignments.
create function private.check_task_assignee() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.owner_user_id is null or new.status not in ('todo','doing') then return new; end if;
  perform 1 from public.memberships m where m.workspace_id = new.workspace_id
    and m.user_id = new.owner_user_id and m.role <> 'viewer' for share;
  if not found then
    if tg_op = 'INSERT' then new.owner_user_id := null;
    else raise exception 'Choose a current contributor, lead or owner.' using errcode = 'P0001';
    end if;
  end if;
  return new;
end $$;
revoke execute on function private.check_task_assignee() from public, anon, authenticated;
create trigger check_task_assignee before insert or update of owner_user_id on public.plan_tasks
  for each row execute function private.check_task_assignee();

create or replace function public.create_join_link(p_workspace uuid, p_role text, p_hours integer, p_max_uses integer)
returns table (id uuid, token text, expires_at timestamptz)
language plpgsql security definer set search_path = '' as $$
declare
  uid text := (select auth.uid());
  tok text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  issued timestamptz;
  exp timestamptz;
  new_id uuid;
begin
  perform 1 from public.workspaces w where w.id = p_workspace for no key update;
  if uid is null then raise exception 'sign in required' using errcode = '28000'; end if;
  if not private.has_role(p_workspace, array['owner']) then
    raise exception 'only an owner can create join links' using errcode = '42501';
  end if;
  issued := clock_timestamp();
  exp := issued + make_interval(hours => p_hours);
  insert into public.join_links (workspace_id, token_hash, role, created_by, created_at, expires_at, max_uses)
    values (p_workspace, sha256(convert_to(tok, 'UTF8')), p_role, uid, issued, exp, p_max_uses)
    returning public.join_links.id into new_id;
  insert into public.activity (workspace_id, actor, kind, subject, summary)
    values (p_workspace, uid, 'join_link.created', new_id::text, 'Join link created for the ' || p_role || ' role');
  return query select new_id, tok, exp;
end $$;

create or replace function public.revoke_join_link(p_link uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  uid text := (select auth.uid());
  ws uuid;
begin
  select l.workspace_id into ws from public.join_links l where l.id = p_link;
  perform 1 from public.workspaces w where w.id = ws for no key update;
  if ws is null or not private.has_role(ws, array['owner']) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  update public.join_links set revoked_at = coalesce(revoked_at, now()) where id = p_link;
  insert into public.activity (workspace_id, actor, kind, subject, summary)
    values (ws, uid, 'join_link.revoked', p_link::text, 'Join link revoked');
end $$;

create or replace function public.redeem_join_link(p_token text, p_display_name text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  uid text := (select auth.uid());
  l public.join_links;
  prior private.member_removals;
begin
  if uid is null then raise exception 'sign in required' using errcode = '28000'; end if;
  perform 1 from public.workspaces w
    join public.join_links j on j.workspace_id = w.id
    where j.token_hash = sha256(convert_to(coalesce(p_token, ''), 'UTF8')) for no key update of w;
  select * into l from public.join_links j
    where j.token_hash = sha256(convert_to(coalesce(p_token, ''), 'UTF8')) for update;
  if not found then raise exception 'This join link is not valid' using errcode = 'P0001'; end if;
  if exists (select 1 from public.memberships m where m.workspace_id = l.workspace_id and m.user_id = uid) then
    return l.workspace_id; -- already a member: nothing changes and no use is consumed
  end if;
  -- One message for unknown, expired, revoked and used-up links, so the reason is not revealed.
  select * into prior from private.member_removals where workspace_id = l.workspace_id and user_id = uid;
  if l.revoked_at is not null or l.expires_at <= clock_timestamp() or l.use_count >= l.max_uses
     or l.created_at <= prior.removed_at then
    raise exception 'This join link is not valid' using errcode = 'P0001';
  end if;
  insert into public.memberships (workspace_id, user_id, role, display_name, scope_all, can_connect_repos, version)
    values (l.workspace_id, uid, l.role, btrim(p_display_name), true, false, coalesce(prior.last_version, 0) + 1);
  update public.join_links set use_count = use_count + 1 where id = l.id;
  insert into public.activity (workspace_id, actor, kind, subject, summary)
    values (l.workspace_id, uid, 'member.joined', uid, 'A member joined as ' || l.role);
  return l.workspace_id;
end $$;

create or replace function public.set_member_access(p_workspace uuid, p_user text, p_role text, p_can_connect boolean, p_scope_all boolean)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  uid text := (select auth.uid());
  cur public.memberships;
begin
  perform 1 from public.workspaces w where w.id = p_workspace for no key update;
  if not private.has_role(p_workspace, array['owner']) then
    raise exception 'only an owner can change access' using errcode = '42501';
  end if;
  select * into cur from public.memberships m where m.workspace_id = p_workspace and m.user_id = p_user for update;
  if not found then raise exception 'unknown member' using errcode = 'P0001'; end if;
  if p_user = uid and p_role <> cur.role then
    raise exception 'nobody changes their own role' using errcode = '42501';
  end if;
  if cur.role = 'owner' and p_role <> 'owner'
     and not exists (select 1 from public.memberships m where m.workspace_id = p_workspace and m.role = 'owner' and m.user_id <> p_user) then
    raise exception 'a workspace keeps at least one owner' using errcode = 'P0001';
  end if;
  update public.memberships
     set role = p_role,
         can_connect_repos = case when p_role in ('owner', 'lead') then (p_role = 'owner' or p_can_connect) else false end,
         scope_all = case when p_role = 'owner' then true else p_scope_all end
   where workspace_id = p_workspace and user_id = p_user;
  insert into public.activity (workspace_id, actor, kind, subject, summary)
    values (p_workspace, uid, 'member.access_changed', p_user, 'Access changed to ' || p_role);
end $$;

create or replace function public.set_member_scope(p_workspace uuid, p_user text, p_repositories uuid[]) returns void
language plpgsql security definer set search_path = '' as $$
declare uid text := (select auth.uid());
begin
  perform 1 from public.workspaces w where w.id = p_workspace for no key update;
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

create or replace function public.save_member_access(p_workspace uuid, p_user text, p_version integer,
  p_role text, p_can_connect boolean, p_scope_all boolean, p_repositories uuid[])
returns void language plpgsql security definer set search_path = '' as $$
declare current_version integer;
begin
  perform 1 from public.workspaces w where w.id = p_workspace for no key update;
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

create or replace function public.remove_member(p_workspace uuid, p_user text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  uid text := (select auth.uid());
  cur public.memberships;
begin
  perform 1 from public.workspaces w where w.id = p_workspace for no key update;
  if uid is null or not (private.has_role(p_workspace, array['owner']) or p_user = uid) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  select * into cur from public.memberships m where m.workspace_id = p_workspace and m.user_id = p_user for update;
  if not found then return; end if;
  if cur.role = 'owner'
     and not exists (select 1 from public.memberships m where m.workspace_id = p_workspace and m.role = 'owner' and m.user_id <> p_user) then
    raise exception 'a workspace keeps at least one owner' using errcode = 'P0001';
  end if;
  delete from public.memberships where workspace_id = p_workspace and user_id = p_user;
  insert into public.activity (workspace_id, actor, kind, subject, summary)
    values (p_workspace, uid, 'member.removed', p_user, 'A member was removed');
end $$;

-- Compare against the confirmation the owner actually saw, including across re-joins.
create function public.remove_member_if_current(p_workspace uuid, p_user text, p_version integer)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from public.workspaces w where w.id = p_workspace for no key update;
  if not private.has_role(p_workspace, array['owner']) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  perform 1 from public.memberships m where m.workspace_id = p_workspace
    and m.user_id = p_user and m.version = p_version for update;
  if not found then raise exception 'stale_member' using errcode = '40001'; end if;
  perform public.remove_member(p_workspace, p_user);
end $$;
revoke execute on function public.remove_member_if_current(uuid,text,integer) from public, anon;
grant execute on function public.remove_member_if_current(uuid,text,integer) to authenticated;

-- Only owners can see join_links under RLS. Other members retain the same poll key.
create or replace function public.workspace_snapshot_key(p_workspace uuid)
returns text language sql stable security invoker set search_path = '' as $$
  select md5(coalesce(string_agg(stamp, ',' order by stamp), '')) from (
    select 'm:' || user_id || ':' || version as stamp from public.memberships
      where workspace_id = p_workspace and user_id = auth.uid()
    union all select 'j:' || id || ':' || use_count || ':' || coalesce(revoked_at::text,'')
      from public.join_links where workspace_id = p_workspace
    union all select 'r:' || id || ':' || status from public.repositories where workspace_id = p_workspace
    union all select 'n:' || id || ':' || version from public.resources where workspace_id = p_workspace
    union all select 'e:' || id || ':' || version from public.dependencies where workspace_id = p_workspace
    union all select 'l:' || id || ':' || version from public.releases where workspace_id = p_workspace
    union all select 'g:' || id from public.release_gates where workspace_id = p_workspace
    union all select 'c:' || release_id || ':' || repository_id || ':' || ref || ':' || coalesce(head_sha,'')
      from public.release_repositories where workspace_id = p_workspace
  ) visible
$$;
