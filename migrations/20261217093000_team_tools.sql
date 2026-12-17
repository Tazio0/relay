-- Shared team space. Repository data is never copied into these tables.
create table public.team_cards (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  creator text not null,
  assignee text,
  title text not null check (char_length(btrim(title)) between 1 and 160),
  detail text not null check (char_length(detail)<=3000),
  resolution text not null check (char_length(resolution)<=1500),
  lane text not null check (lane in ('todo','doing','review','done','archived')),
  priority text not null check (priority in ('low','normal','high')),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (workspace_id,id),
  foreign key (workspace_id,assignee) references public.memberships(workspace_id,user_id) on delete set null (assignee)
);
create index team_cards_recent on public.team_cards(workspace_id,updated_at desc);

create table public.team_messages (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  author text not null,
  body text not null check (char_length(btrim(body)) between 1 and 2000),
  reply_to uuid,
  created_at timestamptz not null default clock_timestamp(),
  unique(workspace_id,id),
  foreign key (workspace_id,reply_to) references public.team_messages(workspace_id,id)
);
create index team_messages_recent on public.team_messages(workspace_id,created_at desc);

create table public.fix_feedback (
  workspace_id uuid not null,
  member text not null,
  card_id uuid not null,
  source_id uuid not null,
  helpful boolean not null,
  primary key(workspace_id,member,card_id,source_id),
  foreign key(workspace_id,member) references public.memberships(workspace_id,user_id) on delete cascade,
  foreign key(workspace_id,card_id) references public.team_cards(workspace_id,id) on delete cascade,
  foreign key(workspace_id,source_id) references public.team_cards(workspace_id,id) on delete cascade,
  check (card_id <> source_id)
);

alter table public.team_cards enable row level security;
alter table public.team_messages enable row level security;
alter table public.fix_feedback enable row level security;
revoke all on public.team_cards, public.team_messages, public.fix_feedback from public, anon, authenticated;
grant select on public.team_cards, public.team_messages, public.fix_feedback to authenticated;
create policy read_team_cards on public.team_cards for select to authenticated using (private.is_member(workspace_id));
create policy read_team_messages on public.team_messages for select to authenticated using (private.is_member(workspace_id));
create policy read_my_feedback on public.fix_feedback for select to authenticated
  using (member = (select auth.uid()) and private.is_member(workspace_id));

create function public.save_team_card(p_workspace uuid, p_id uuid, p_version integer, p_title text, p_detail text,
  p_lane text, p_priority text, p_assignee text, p_resolution text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  uid text := auth.uid();
  prior public.team_cards;
  result uuid;
  lead boolean := private.has_role(p_workspace,array['owner','lead']);
begin
  if uid is null or not private.has_role(p_workspace,array['owner','lead','contributor']) then
    raise exception 'no write access' using errcode='42501';
  end if;
  if p_assignee is not null and not exists(select 1 from public.memberships where workspace_id=p_workspace
      and user_id=p_assignee and role <> 'viewer') then
    raise exception 'Choose an active team member.' using errcode='P0001';
  end if;
  if p_id is null then
    if not lead and p_assignee is not null and p_assignee <> uid then
      raise exception 'cannot assign another member' using errcode='42501';
    end if;
    insert into public.team_cards(workspace_id,creator,title,detail,lane,priority,assignee,resolution)
      values(p_workspace,uid,btrim(p_title),btrim(p_detail),p_lane,p_priority,p_assignee,btrim(p_resolution)) returning id into result;
  else
    select * into prior from public.team_cards where id=p_id and workspace_id=p_workspace for update;
    if not found or (not lead and (prior.creator <> uid and prior.assignee is distinct from uid)) then
      raise exception 'no write access' using errcode='42501';
    end if;
    if not lead and p_assignee is distinct from prior.assignee and p_assignee is distinct from uid then
      raise exception 'cannot reassign' using errcode='42501';
    end if;
    if prior.version is distinct from p_version then raise exception 'stale_card' using errcode='40001'; end if;
    update public.team_cards set title=btrim(p_title),detail=btrim(p_detail),lane=p_lane,priority=p_priority,
      assignee=p_assignee,resolution=btrim(p_resolution),version=version+1,updated_at=clock_timestamp()
      where id=p_id returning id into result;
  end if;
  return result;
end $$;

create function public.send_team_message(p_workspace uuid, p_body text, p_reply uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare result uuid;
begin
  if auth.uid() is null or not private.has_role(p_workspace,array['owner','lead','contributor']) then
    raise exception 'no write access' using errcode='42501';
  end if;
  if btrim(p_body) = '' or p_body !~ '[^[:space:]]' or char_length(p_body)>2000 then
    raise exception 'invalid message' using errcode='22023';
  end if;
  insert into public.team_messages(workspace_id,author,body,reply_to)
    values(p_workspace,auth.uid(),btrim(p_body),p_reply) returning id into result;
  return result;
end $$;

create function public.rate_fix(p_workspace uuid, p_card uuid, p_source uuid, p_helpful boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare uid text := auth.uid();
begin
  if uid is null or not private.is_member(p_workspace) then raise exception 'not a member' using errcode='42501'; end if;
  if p_helpful is null then
    delete from public.fix_feedback where workspace_id=p_workspace and member=uid;
    return;
  end if;
  if not exists (select 1 from public.team_cards where workspace_id=p_workspace and id=p_card and assignee=uid)
    or not exists(select 1 from public.team_cards where workspace_id=p_workspace and id=p_source and lane='done' and resolution<>'') then
    raise exception 'invalid feedback' using errcode='42501';
  end if;
  insert into public.fix_feedback(workspace_id,member,card_id,source_id,helpful)
    values(p_workspace,uid,p_card,p_source,p_helpful)
    on conflict(workspace_id,member,card_id,source_id) do update set helpful=excluded.helpful;
end $$;
revoke execute on function public.save_team_card(uuid,uuid,integer,text,text,text,text,text,text),
  public.send_team_message(uuid,text,uuid), public.rate_fix(uuid,uuid,uuid,boolean) from public, anon;
grant execute on function public.save_team_card(uuid,uuid,integer,text,text,text,text,text,text),
  public.send_team_message(uuid,text,uuid), public.rate_fix(uuid,uuid,uuid,boolean) to authenticated;
