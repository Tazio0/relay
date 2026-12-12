-- Relay access model: workspaces, memberships, scoped roles, expiring join links, activity.
-- Written for PostgreSQL 16 and the Amplify Gen 3 Data API (roles anon, authenticated, service_role).
-- Every table is granted explicitly, has RLS enabled, and one policy per allowed operation.
-- Entry points that must write several tables at once are SECURITY DEFINER functions that check
-- auth.uid() themselves, have an empty search_path, and are executable only by signed-in users.

create schema if not exists private;
grant usage on schema private to authenticated;

-- ------------------------------------------------------------------ workspaces
create table public.workspaces (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 1 and 80),
  created_by text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1
);

create table public.memberships (
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  user_id text not null,
  role text not null check (role in ('owner', 'lead', 'contributor', 'viewer')),
  display_name text not null check (char_length(btrim(display_name)) between 1 and 60),
  -- false = the role applies only to the repositories listed in membership_scopes (added with repositories)
  scope_all boolean not null default true,
  -- an owner may delegate repository connection to a lead
  can_connect_repos boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  primary key (workspace_id, user_id),
  check (role <> 'owner' or (scope_all and can_connect_repos)),
  check (not can_connect_repos or role in ('owner', 'lead'))
);
create index memberships_user_idx on public.memberships (user_id);

create table public.join_links (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  -- only a SHA-256 of the token is stored; the token itself is shown once, at creation
  token_hash bytea not null unique,
  role text not null check (role in ('lead', 'contributor', 'viewer')),
  created_by text not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  max_uses integer not null default 5 check (max_uses between 1 and 100),
  use_count integer not null default 0 check (use_count >= 0),
  revoked_at timestamptz,
  check (expires_at > created_at and expires_at <= created_at + interval '30 days')
);
create index join_links_workspace_idx on public.join_links (workspace_id);

-- Append-only, human-readable change history. It never stores raw provider payloads.
create table public.activity (
  id bigint generated always as identity primary key,
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  repository_id uuid,
  actor text,
  kind text not null check (char_length(kind) between 1 and 60),
  subject text check (char_length(subject) <= 120),
  summary text not null check (char_length(summary) between 1 and 280),
  created_at timestamptz not null default now()
);
create index activity_workspace_idx on public.activity (workspace_id, id desc);

-- ------------------------------------------------------------------ helpers (private schema)
create function private.is_member(ws uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.memberships m where m.workspace_id = ws and m.user_id = (select auth.uid()))
$$;

create function private.has_role(ws uuid, roles text[]) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.memberships m
    where m.workspace_id = ws and m.user_id = (select auth.uid()) and m.role = any (roles)
  )
$$;

create function private.touch_and_check_version() returns trigger
language plpgsql set search_path = '' as $$
begin
  -- Optimistic concurrency: a writer must send the version it read. A stale write fails loudly.
  if new.version is distinct from old.version then
    raise exception 'stale_version: reload and review the current record' using errcode = '40001';
  end if;
  new.version := old.version + 1;
  new.updated_at := now();
  return new;
end $$;

create trigger workspaces_version before update on public.workspaces
  for each row execute function private.touch_and_check_version();
create trigger memberships_version before update on public.memberships
  for each row execute function private.touch_and_check_version();

-- ------------------------------------------------------------------ grants and policies
alter table public.workspaces enable row level security;
alter table public.memberships enable row level security;
alter table public.join_links enable row level security;
alter table public.activity enable row level security;

grant select on public.workspaces to authenticated;
grant update (name, version) on public.workspaces to authenticated;
grant select on public.memberships to authenticated;
grant update (display_name, version) on public.memberships to authenticated;
grant select (id, workspace_id, role, created_by, created_at, expires_at, max_uses, use_count, revoked_at)
  on public.join_links to authenticated;
grant select on public.activity to authenticated;
grant all on public.workspaces, public.memberships, public.join_links, public.activity to service_role;

create policy workspaces_select on public.workspaces for select to authenticated
  using (private.is_member(id));
create policy workspaces_update on public.workspaces for update to authenticated
  using (private.has_role(id, array['owner'])) with check (private.has_role(id, array['owner']));

create policy memberships_select on public.memberships for select to authenticated
  using (private.is_member(workspace_id));
-- A member may rename themselves. Role, scope and delegation change only through set_member_access().
create policy memberships_update_self on public.memberships for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

create policy join_links_select on public.join_links for select to authenticated
  using (private.has_role(workspace_id, array['owner']));

create policy activity_select on public.activity for select to authenticated
  using (private.is_member(workspace_id));

-- ------------------------------------------------------------------ entry points
create function public.create_workspace(p_name text, p_display_name text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  uid text := (select auth.uid());
  ws uuid;
begin
  if uid is null then raise exception 'sign in required' using errcode = '28000'; end if;
  if (select count(*) from public.workspaces w where w.created_by = uid) >= 20 then
    raise exception 'workspace limit reached' using errcode = 'P0001';
  end if;
  -- One transaction: a workspace never exists without its first owner.
  insert into public.workspaces (name, created_by) values (btrim(p_name), uid) returning id into ws;
  insert into public.memberships (workspace_id, user_id, role, display_name, scope_all, can_connect_repos)
    values (ws, uid, 'owner', btrim(p_display_name), true, true);
  insert into public.activity (workspace_id, actor, kind, subject, summary)
    values (ws, uid, 'workspace.created', ws::text, 'Workspace created');
  return ws;
end $$;

create function public.create_join_link(p_workspace uuid, p_role text, p_hours integer, p_max_uses integer)
returns table (id uuid, token text, expires_at timestamptz)
language plpgsql security definer set search_path = '' as $$
declare
  uid text := (select auth.uid());
  tok text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  exp timestamptz := now() + make_interval(hours => p_hours);
  new_id uuid;
begin
  if uid is null then raise exception 'sign in required' using errcode = '28000'; end if;
  if not private.has_role(p_workspace, array['owner']) then
    raise exception 'only an owner can create join links' using errcode = '42501';
  end if;
  insert into public.join_links (workspace_id, token_hash, role, created_by, expires_at, max_uses)
    values (p_workspace, sha256(convert_to(tok, 'UTF8')), p_role, uid, exp, p_max_uses)
    returning public.join_links.id into new_id;
  insert into public.activity (workspace_id, actor, kind, subject, summary)
    values (p_workspace, uid, 'join_link.created', new_id::text, 'Join link created for the ' || p_role || ' role');
  return query select new_id, tok, exp;
end $$;

create function public.revoke_join_link(p_link uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  uid text := (select auth.uid());
  ws uuid;
begin
  select l.workspace_id into ws from public.join_links l where l.id = p_link;
  if ws is null or not private.has_role(ws, array['owner']) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  update public.join_links set revoked_at = coalesce(revoked_at, now()) where id = p_link;
  insert into public.activity (workspace_id, actor, kind, subject, summary)
    values (ws, uid, 'join_link.revoked', p_link::text, 'Join link revoked');
end $$;

create function public.redeem_join_link(p_token text, p_display_name text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  uid text := (select auth.uid());
  l public.join_links;
begin
  if uid is null then raise exception 'sign in required' using errcode = '28000'; end if;
  select * into l from public.join_links j where j.token_hash = sha256(convert_to(coalesce(p_token, ''), 'UTF8')) for update;
  if not found then raise exception 'This join link is not valid' using errcode = 'P0001'; end if;
  if exists (select 1 from public.memberships m where m.workspace_id = l.workspace_id and m.user_id = uid) then
    return l.workspace_id; -- already a member: nothing changes and no use is consumed
  end if;
  -- One message for unknown, expired, revoked and used-up links, so the reason is not revealed.
  if l.revoked_at is not null or l.expires_at <= now() or l.use_count >= l.max_uses then
    raise exception 'This join link is not valid' using errcode = 'P0001';
  end if;
  insert into public.memberships (workspace_id, user_id, role, display_name, scope_all, can_connect_repos)
    values (l.workspace_id, uid, l.role, btrim(p_display_name), true, false);
  update public.join_links set use_count = use_count + 1 where id = l.id;
  insert into public.activity (workspace_id, actor, kind, subject, summary)
    values (l.workspace_id, uid, 'member.joined', uid, 'A member joined as ' || l.role);
  return l.workspace_id;
end $$;

-- Owners change another member's role, delegation and (with repositories) scope here, not by UPDATE.
create function public.set_member_access(p_workspace uuid, p_user text, p_role text, p_can_connect boolean, p_scope_all boolean)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  uid text := (select auth.uid());
  cur public.memberships;
begin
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

create function public.remove_member(p_workspace uuid, p_user text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  uid text := (select auth.uid());
  cur public.memberships;
begin
  if not (private.has_role(p_workspace, array['owner']) or p_user = uid) then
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

revoke execute on function public.create_workspace(text, text) from public, anon;
revoke execute on function public.create_join_link(uuid, text, integer, integer) from public, anon;
revoke execute on function public.revoke_join_link(uuid) from public, anon;
revoke execute on function public.redeem_join_link(text, text) from public, anon;
revoke execute on function public.set_member_access(uuid, text, text, boolean, boolean) from public, anon;
revoke execute on function public.remove_member(uuid, text) from public, anon;
grant execute on function public.create_workspace(text, text) to authenticated;
grant execute on function public.create_join_link(uuid, text, integer, integer) to authenticated;
grant execute on function public.revoke_join_link(uuid) to authenticated;
grant execute on function public.redeem_join_link(text, text) to authenticated;
grant execute on function public.set_member_access(uuid, text, text, boolean, boolean) to authenticated;
grant execute on function public.remove_member(uuid, text) to authenticated;
revoke execute on all functions in schema private from public, anon;
grant execute on function private.is_member(uuid), private.has_role(uuid, text[]) to authenticated;
