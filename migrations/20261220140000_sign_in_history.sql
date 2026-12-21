-- Record each server-confirmed session once. No IPs, raw user agents, device
-- fingerprints, emails, session IDs or credentials are retained.
create table private.sign_in_history (
  account_id text not null,
  session_digest text not null,
  started_at timestamptz not null,
  browser text not null check (browser in ('Edge','Firefox','Chrome','Safari','Browser')),
  primary key(account_id, session_digest)
);
create index sign_in_history_time on private.sign_in_history(started_at);
create index sign_in_history_account_time on private.sign_in_history(account_id,started_at desc);
revoke all on private.sign_in_history from public, anon, authenticated;

create function public.account_sign_ins(p_user text, p_session text, p_started timestamptz, p_browser text, p_login text)
returns table(started_at timestamptz, browser text, current_browser boolean)
language plpgsql security definer set search_path = '' as $$
begin
  delete from private.sign_in_history where ctid in (
    select h.ctid from private.sign_in_history h where h.started_at < now() - interval '30 days'
    order by h.started_at limit 64 for update skip locked
  );
  if p_started >= now() - interval '30 days' then
    insert into private.sign_in_history values (p_user,p_session,p_started,p_browser) on conflict do nothing;
    -- Credit successful sign-ins only on the first observation of a new session.
    if found and p_login is not null and p_started >= now() - interval '2 minutes' then
      delete from private.request_windows where subject = p_login and operation = 'login';
    end if;
  end if;
  return query select h.started_at,h.browser,h.session_digest = p_session
    from private.sign_in_history h where h.account_id = p_user and h.started_at >= now() - interval '30 days'
    order by h.started_at desc limit 20;
end $$;
revoke all on function public.account_sign_ins(text,text,timestamptz,text,text) from public, anon, authenticated;
grant execute on function public.account_sign_ins(text,text,timestamptz,text,text) to service_role;
