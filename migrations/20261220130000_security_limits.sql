-- Service callers supply a digest, never a password, raw address, key or request.
create table private.request_windows (
  subject text not null,
  operation text not null,
  hits timestamptz[] not null default '{}',
  expires_at timestamptz not null,
  primary key (subject, operation)
);
create index request_windows_expiry on private.request_windows(expires_at);
revoke all on private.request_windows from public, anon, authenticated;

create function public.take_request_slot(p_subject text, p_operation text) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  quota integer;
  duration interval;
  stamp timestamptz;
  history timestamptz[];
begin
  select n, span into quota, duration from (values
    ('assistant',10,interval '1 minute'), ('sync',10,interval '1 minute'),
    ('queue',10,interval '1 minute'), ('provider',90,interval '1 minute'),
    ('consent',15,interval '1 minute'), ('invite',10,interval '1 hour'),
    ('registration',5,interval '1 hour'), ('reset',3,interval '1 hour'),
    ('login',5,interval '15 minutes')
  ) as rules(op,n,span) where op = p_operation;
  if quota is null or p_subject is null or p_subject !~ '^[a-f0-9]{64}$' then
    raise exception 'unknown limit' using errcode = '22023';
  end if;
  -- Bounded cleanup. A busy worker never waits for unrelated users' rows.
  delete from private.request_windows where ctid in (
    select ctid from private.request_windows where expires_at <= statement_timestamp()
    order by expires_at limit 32 for update skip locked
  );
  insert into private.request_windows(subject, operation, expires_at)
    values(p_subject, p_operation, clock_timestamp() + duration)
    on conflict do nothing;
  select hits into strict history from private.request_windows
    where subject = p_subject and operation = p_operation for update;
  stamp := clock_timestamp();
  history := array(select t from unnest(history) t where t > stamp - duration order by t);
  if cardinality(history) >= quota then
    return greatest(1,ceil(extract(epoch from history[1] + duration - stamp))::integer);
  end if;
  update private.request_windows set hits = array_append(history, stamp), expires_at = stamp + duration
    where subject = p_subject and operation = p_operation;
  return 0;
end $$;
revoke all on function public.take_request_slot(text,text) from public, anon, authenticated;
grant execute on function public.take_request_slot(text,text) to service_role;

create function private.limit_invitations() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if public.take_request_slot(encode(sha256(convert_to(new.created_by,'UTF8')), 'hex'), 'invite') > 0 then
    raise exception 'You can create ten invitations per hour. Please try again later.' using errcode = 'P0001';
  end if;
  return new;
end $$;
revoke all on function private.limit_invitations() from public, anon, authenticated;
create trigger limit_invitations before insert on public.join_links
  for each row execute function private.limit_invitations();

-- Cover direct Data API calls too. Do not charge scheduled ingestion against a user.
alter function public.request_sync(uuid,text) set schema private;
revoke all on function private.request_sync(uuid,text) from public, anon, authenticated;
create function public.request_sync(p_repository uuid, p_kind text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare uid text := auth.uid();
begin
  if uid is null then raise exception 'sign in required' using errcode = '28000'; end if;
  if public.take_request_slot(encode(sha256(convert_to(uid,'UTF8')), 'hex'), 'queue') > 0 then
    raise exception 'You can request ten repository syncs per minute. Please try again later.' using errcode = 'P0001';
  end if;
  return private.request_sync(p_repository,p_kind);
end $$;
revoke all on function public.request_sync(uuid,text) from public, anon;
grant execute on function public.request_sync(uuid,text) to authenticated;
