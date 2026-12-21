-- Enrollment is account-wide. Only Relay's server can attest the Amplify account
-- flags. Existing owner, role, scope and optimistic locking checks still apply.
create table private.admin_checks (
  account_id text primary key,
  valid_until timestamptz not null
);
revoke all on private.admin_checks from public, anon, authenticated;

create function public.confirm_admin_security(p_user text, p_enabled boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if p_enabled then
    insert into private.admin_checks values (p_user, clock_timestamp() + interval '30 seconds')
      on conflict (account_id) do update set valid_until = excluded.valid_until;
  else
    delete from private.admin_checks where account_id = p_user;
  end if;
end $$;
revoke all on function public.confirm_admin_security(text,boolean) from public, anon, authenticated;
grant execute on function public.confirm_admin_security(text,boolean) to service_role;

create function private.require_admin_security() returns trigger
language plpgsql security definer set search_path = '' as $$
declare uid text := auth.uid();
begin
  -- A member can still leave without MFA. Cascades from trusted service cleanup
  -- have no end-user identity. Direct table writes are already denied by RLS.
  if tg_op = 'DELETE' then
    if old.user_id = uid then return old; end if;
  end if;
  if uid is not null and (
    (auth.jwt()->>'email_verified') is distinct from 'true'
    or not exists(select 1 from private.admin_checks where account_id = uid and valid_until > clock_timestamp())
  ) then
    raise exception 'Verify your email and set up two-step verification in Settings before managing access.' using errcode = '42501';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end $$;
revoke all on function private.require_admin_security() from public, anon, authenticated;
create trigger admin_invitation before insert on public.join_links
  for each row execute function private.require_admin_security();
create trigger admin_members before delete or update of role, can_connect_repos, scope_all on public.memberships
  for each row execute function private.require_admin_security();
create trigger admin_disconnect before update of status on public.repositories
  for each row when (new.status = 'disconnected' and old.status <> 'disconnected')
  execute function private.require_admin_security();
