-- Latest automated project health scan, separate from release evidence and policy.
create table public.import_diagnostics (
  workspace_id uuid not null,
  repository_id uuid primary key,
  report jsonb not null check(jsonb_typeof(report->'checks')='array' and octet_length(report::text)<32768),
  checked_at timestamptz not null default now(),
  foreign key(workspace_id,repository_id) references public.repositories(workspace_id,id) on delete cascade
);
alter table public.import_diagnostics enable row level security;
revoke all on public.import_diagnostics from public,anon,authenticated;
grant select on public.import_diagnostics to authenticated;
create policy read_import_checks on public.import_diagnostics for select to authenticated
  using (private.can_read_repo_data(workspace_id,repository_id));
create function public.save_import_diagnostics(p_workspace uuid,p_repository uuid,p_user text,p_provider text,p_report jsonb)
returns void language plpgsql security definer set search_path='' as $$
declare ctx jsonb;
begin
  perform 1 from public.repositories where workspace_id=p_workspace and id=p_repository for update;
  ctx:=public.branch_context(p_workspace,p_repository,p_user,p_provider);
  if ctx is null or (ctx->>'lead')::boolean is not true then raise exception 'access denied' using errcode='42501'; end if;
  insert into public.import_diagnostics(workspace_id,repository_id,report) values(p_workspace,p_repository,p_report)
  on conflict (repository_id) do update set report=excluded.report,checked_at=now()
    where public.import_diagnostics.checked_at <= now();
end $$;
revoke execute on function public.save_import_diagnostics(uuid,uuid,text,text,jsonb) from public,anon,authenticated;
grant execute on function public.save_import_diagnostics(uuid,uuid,text,text,jsonb) to service_role;

create or replace function public.branch_context(p_workspace uuid,p_repository uuid,p_user text,p_provider text)
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object('content_inspection',r.content_inspection,'id',r.provider_repo_id,'name',r.full_name,'visibility',r.visibility,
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
