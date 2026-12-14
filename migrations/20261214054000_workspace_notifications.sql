-- Store preferences and opaque read receipts, never a second copy of repository data.
create table public.workspace_notifications (
  workspace_id uuid not null,
  user_id text not null default auth.uid(),
  changes boolean not null default true,
  failures boolean not null default true,
  activity boolean not null default true,
  muted uuid[] not null default '{}' check (cardinality(muted) <= 50),
  seen text[] not null default '{}' check (cardinality(seen) <= 500 and octet_length(array_to_string(seen,',')) <= 24000),
  primary key (workspace_id, user_id),
  foreign key (workspace_id, user_id) references public.memberships(workspace_id, user_id) on delete cascade
);
alter table public.workspace_notifications enable row level security;
revoke all on public.workspace_notifications from public, anon, authenticated;
grant select on public.workspace_notifications to authenticated;
create policy personal_inbox on public.workspace_notifications for select to authenticated
  using (user_id = (select auth.uid()) and private.is_member(workspace_id));

-- Only the current user can change their settings. A saved filter must not reset read receipts.
create function public.configure_notifications(p_workspace uuid, p_changes boolean, p_failures boolean,
  p_activity boolean, p_muted uuid[]) returns void language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_member(p_workspace) or cardinality(p_muted)>50 or exists (
    select 1 from unnest(p_muted) m(id) where m.id is null or not private.can_see_repo(p_workspace,m.id)
  ) then raise exception 'not allowed' using errcode='42501'; end if;
  insert into public.workspace_notifications(workspace_id,user_id,changes,failures,activity,muted)
    values(p_workspace,auth.uid(),p_changes,p_failures,p_activity,p_muted)
    on conflict(workspace_id,user_id) do update set changes=excluded.changes,failures=excluded.failures,
      activity=excluded.activity,muted=excluded.muted;
end $$;

-- Merge simultaneous reads from different tabs and bound storage per membership.
create function public.read_notifications(p_workspace uuid, p_keys text[]) returns void
language plpgsql security definer set search_path = '' as $$
declare receipts text[];
begin
  if not private.is_member(p_workspace) then raise exception 'not allowed' using errcode='42501'; end if;
  if p_keys is null or cardinality(p_keys) not between 1 and 50 or exists (
    select 1 from unnest(p_keys) k where k is null or k !~ '^(a:[0-9]{1,20}|[cf]:[a-f0-9-]{36})$'
  ) then raise exception 'invalid receipt' using errcode='22023'; end if;
  insert into public.workspace_notifications(workspace_id,user_id) values(p_workspace,auth.uid()) on conflict do nothing;
  select seen into receipts from public.workspace_notifications
    where workspace_id=p_workspace and user_id=auth.uid() for update;
  update public.workspace_notifications set seen=array(
    select k from unnest(p_keys || receipts) with ordinality as vals(k,n) group by k order by min(n) limit 500
  ) where workspace_id=p_workspace and user_id=auth.uid();
end $$;
revoke all on function public.configure_notifications(uuid,boolean,boolean,boolean,uuid[]), public.read_notifications(uuid,text[]) from public,anon;
grant execute on function public.configure_notifications(uuid,boolean,boolean,boolean,uuid[]), public.read_notifications(uuid,text[]) to authenticated;
