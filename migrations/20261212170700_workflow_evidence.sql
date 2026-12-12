-- Only trusted GitHub ingestion can attach workflow evidence. Match a configured
-- workflow ID, connected repository, candidate branch/SHA and current policy.
alter table public.verification_records add column provider_ref text;
alter table public.verification_records add column provider_updated_at timestamptz;

create function public.record_workflow_evidence(
  p_workspace uuid, p_repository uuid, p_workflow_id text, p_ref text,
  p_revision text, p_run text, p_attempt integer, p_outcome text,
  p_started timestamptz, p_updated timestamptz
) returns integer
language plpgsql security definer set search_path = '' as $$
declare changed integer;
begin
  if p_workflow_id !~ '^[1-9][0-9]{0,19}$'
     or p_revision !~ '^[0-9a-f]{40,64}$'
     or p_run !~ '^[1-9][0-9]{0,19}$'
     or p_attempt < 1 or p_started is null or p_updated is null
     or p_started > p_updated or p_ref is null
     or p_outcome not in ('success','failure','cancelled','skipped','neutral','pending') then
    return 0;
  end if;

  insert into public.verification_records
    (workspace_id, release_id, gate_id, repository_id, revision, policy_version,
     run_id, attempt, outcome, started_at, completed_at, provider_ref, provider_updated_at)
  select r.workspace_id, r.id, g.id, p_repository, p_revision, r.policy_version,
    p_run, p_attempt, p_outcome, p_started,
    case when p_outcome <> 'pending' then p_updated else null end, p_ref, p_updated
  from public.releases r
  join public.release_gates g on g.workspace_id = r.workspace_id and g.release_id = r.id and g.policy_version = r.policy_version
  join public.release_repositories rr on rr.workspace_id = r.workspace_id and rr.release_id = r.id
  join public.repositories repo on repo.workspace_id = rr.workspace_id and repo.id = rr.repository_id
  join public.provider_installations inst on inst.workspace_id = repo.workspace_id and inst.id = repo.installation_id
  where r.workspace_id = p_workspace and r.status = 'active'
    and repo.id = p_repository and repo.status = 'active' and inst.status = 'active'
    and rr.head_sha = p_revision and rr.ref = p_ref
    and g.kind = 'check' and g.check_identity->>'source' = 'workflow_run'
    and g.check_identity->>'workflow_id' = p_workflow_id
    and g.check_identity->>'repository_id' = p_repository::text
  on conflict (release_id, gate_id, revision, run_id, attempt) do update
  set outcome = excluded.outcome, started_at = excluded.started_at,
      completed_at = excluded.completed_at, provider_updated_at = excluded.provider_updated_at
  where verification_records.provider_ref = excluded.provider_ref
    and (verification_records.provider_updated_at < excluded.provider_updated_at
      or (verification_records.provider_updated_at = excluded.provider_updated_at
        and verification_records.outcome = 'pending' and excluded.outcome <> 'pending'))
    and (verification_records.outcome = 'pending' or excluded.outcome <> 'pending');
  get diagnostics changed = row_count;
  return changed;
end $$;
revoke execute on function public.record_workflow_evidence(uuid, uuid, text, text, text, text, integer, text, timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function public.record_workflow_evidence(uuid, uuid, text, text, text, text, integer, text, timestamptz, timestamptz) to service_role;
