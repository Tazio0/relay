-- A signed-in user's interactive request must never drain another repository's queue.
-- The service supplies the verified subject, never a browser-supplied user id.
create function public.claim_repository_sync_job(p_worker text, p_lease_seconds integer, p_repository uuid, p_user text)
returns public.sync_jobs language plpgsql security definer set search_path = '' as $$
declare j public.sync_jobs;
begin
  if not exists (
    select 1 from public.repositories r
    join public.memberships m on m.workspace_id = r.workspace_id
    join public.provider_installations i on i.id = r.installation_id and i.workspace_id = r.workspace_id
    where r.id = p_repository and r.status = 'active' and i.status = 'active'
      and m.user_id = p_user and m.role in ('owner','lead')
      and (m.scope_all or exists (
        select 1 from public.membership_scopes s
        where s.workspace_id = r.workspace_id and s.repository_id = r.id and s.user_id = p_user))
      and (r.visibility = 'public' or exists (
        select 1 from public.repo_entitlements e
        where e.workspace_id = r.workspace_id and e.repository_id = r.id and e.user_id = p_user and e.expires_at > now()))
  ) then return null; end if;
  update public.sync_jobs set status = 'failed', claimed_by = null, claimed_until = null,
    last_error = coalesce(last_error, 'retry limit reached'), updated_at = now()
    where repository_id = p_repository and status in ('queued','running')
      and attempts >= max_attempts and (claimed_until is null or claimed_until < now());
  select * into j from public.sync_jobs s
    where s.repository_id = p_repository and s.attempts < s.max_attempts
      and ((s.status = 'queued' and s.run_after <= now()) or (s.status = 'running' and s.claimed_until < now()))
    order by s.run_after, s.created_at for update skip locked limit 1;
  if not found then return null; end if;
  update public.sync_jobs set status = 'running', attempts = attempts + 1, claimed_by = p_worker,
    claimed_until = now() + make_interval(secs => greatest(1,least(p_lease_seconds,300))), updated_at = now()
    where id = j.id returning * into j;
  return j;
end $$;
revoke execute on function public.claim_repository_sync_job(text, integer, uuid, text) from public, anon, authenticated;
grant execute on function public.claim_repository_sync_job(text, integer, uuid, text) to service_role;
