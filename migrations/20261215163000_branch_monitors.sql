-- One workspace policy per connected repository. The browser can read, never attest to CI.
create table public.branch_monitors (
  workspace_id uuid not null,
  repository_id uuid primary key,
  branch text not null check (char_length(branch) between 1 and 250),
  policy jsonb not null check (jsonb_typeof(policy)='object' and jsonb_typeof(policy->'checks')='array'
    and policy ?& array['checks','blocker','requireReview','requireProtection'] and octet_length(policy::text)<=8192),
  evidence jsonb check (jsonb_typeof(evidence)='object' and evidence ? 'head'
    and evidence->>'head' ~ '^([a-f0-9]{40}|[a-f0-9]{64})$' and octet_length(evidence::text)<=131072),
  observed_at timestamptz,
  version int not null default 1,
  check ((evidence is null) = (observed_at is null)),
  foreign key(workspace_id,repository_id) references public.repositories(workspace_id,id) on delete cascade
);
create index branch_monitors_workspace on public.branch_monitors(workspace_id,repository_id);
alter table public.branch_monitors enable row level security;
revoke all on public.branch_monitors from public,anon,authenticated;
grant select on public.branch_monitors to authenticated;
create policy branch_read on public.branch_monitors for select to authenticated
  using (private.can_read_repo_data(workspace_id,repository_id));

-- These functions use the server-verified subject. Check access before provider I/O and again at commit.
create function public.branch_context(p_workspace uuid,p_repository uuid,p_user text,p_provider text)
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object('id',r.provider_repo_id,'name',r.full_name,'visibility',r.visibility,
    'version',r.version,'lead',m.role in ('owner','lead'),'monitor',to_jsonb(b))
  from public.repositories r
  join public.memberships m on m.workspace_id=r.workspace_id and m.user_id=p_user
  join public.provider_installations i on i.id=r.installation_id and i.workspace_id=r.workspace_id and i.status='active'
  left join public.branch_monitors b on b.repository_id=r.id
  where r.workspace_id=p_workspace and r.id=p_repository and r.provider=p_provider and r.status='active'
    and (m.scope_all or exists(select from public.membership_scopes s where s.workspace_id=r.workspace_id and s.user_id=p_user and s.repository_id=r.id))
    and (r.visibility='public' or exists(select from public.repo_entitlements e where e.workspace_id=r.workspace_id
      and e.repository_id=r.id and e.user_id=p_user and e.expires_at>now()))
$$;

create function public.save_branch_report(p_workspace uuid,p_repository uuid,p_user text,p_provider text,
  p_repo_version int,p_version int,p_branch text,p_policy jsonb,p_evidence jsonb)
returns int language plpgsql security definer set search_path='' as $$
declare ctx jsonb; saved int;
begin
  perform 1 from public.repositories where id=p_repository and workspace_id=p_workspace for update;
  perform 1 from public.branch_monitors where repository_id=p_repository for update;
  ctx := public.branch_context(p_workspace,p_repository,p_user,p_provider);
  if ctx is null or ctx->>'lead' is distinct from 'true' then raise exception 'not allowed' using errcode='42501'; end if;
  if (ctx->>'version')::int is distinct from p_repo_version or
    coalesce((ctx->'monitor'->>'version')::int,0) is distinct from p_version then
    raise exception 'refresh before updating' using errcode='40001';
  end if;
  insert into public.branch_monitors as b (workspace_id,repository_id,branch,policy,evidence,observed_at)
    values(p_workspace,p_repository,p_branch,p_policy,p_evidence,case when p_evidence is not null then clock_timestamp() end)
    on conflict(repository_id) do update set branch=excluded.branch,policy=excluded.policy,
      evidence=excluded.evidence,observed_at=excluded.observed_at,version=b.version+1 returning version into saved;
  return saved;
end $$;
revoke all on function public.branch_context(uuid,uuid,text,text),
  public.save_branch_report(uuid,uuid,text,text,int,int,text,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.branch_context(uuid,uuid,text,text),
  public.save_branch_report(uuid,uuid,text,text,int,int,text,jsonb,jsonb) to service_role;

-- An incoming change invalidates the cached observation, even before its age limit.
create function private.invalidate_branch_report() returns trigger language plpgsql security definer set search_path='' as $$
begin
  if tg_table_name='repositories' then
    update public.branch_monitors set evidence=null, observed_at=null,version=version+1 where repository_id=new.id;
  else
    update public.branch_monitors set evidence=null, observed_at=null,version=version+1 where repository_id=new.repository_id;
  end if;
  return new;
end $$;
create trigger branch_status after update of status,visibility,installation_id on public.repositories for each row
  when (old.status is distinct from new.status or old.visibility is distinct from new.visibility or old.installation_id is distinct from new.installation_id)
  execute function private.invalidate_branch_report();
create trigger branch_change after insert on public.change_events for each row
  when (new.repository_id is not null) execute function private.invalidate_branch_report();
