-- A human decision covers the complete candidate. A change of branch, even
-- with the same SHA, or a change to another repository needs a new decision.
alter table public.releases add column candidate_version integer not null default 1;
alter table public.signoffs add column candidate_version integer;
alter table public.verification_records add column candidate_version integer;
grant insert (candidate_version) on public.signoffs, public.verification_records to authenticated;

create function private.advance_candidate() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and (old.ref,old.head_sha) is not distinct from (new.ref,new.head_sha) then
    return null;
  end if;
  update public.releases set candidate_version = candidate_version + 1
    where id = coalesce(new.release_id,old.release_id);
  return null;
end $$;
create trigger advance_candidate after insert or update or delete on public.release_repositories
  for each row execute function private.advance_candidate();

create function private.stamp_decision() returns trigger
language plpgsql security invoker set search_path = '' as $$
declare expected integer;
begin
  if public.release_has_restricted_inputs(new.release_id) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  select r.candidate_version into expected from public.releases r
    join public.release_gates g on g.release_id = r.id and g.workspace_id = r.workspace_id
    where r.workspace_id = new.workspace_id and r.id = new.release_id and g.id = new.gate_id
      and g.kind = 'manual' and r.policy_version = new.policy_version and g.policy_version = r.policy_version;
  if not found then raise exception 'not allowed' using errcode = '42501'; end if;
  if new.candidate_version is not null and new.candidate_version <> expected then
    raise exception 'stale_candidate' using errcode = '40001';
  end if;
  new.candidate_version := expected;
  return new;
end $$;
create trigger stamp_signoff before insert on public.signoffs
  for each row execute function private.stamp_decision();
create trigger stamp_verification before insert on public.verification_records
  for each row when (new.recorded_by is not null) execute function private.stamp_decision();

-- Serialize approvals for one release, including concurrent requests for different plans.
create unique index one_approved_plan_per_release on public.recovery_plans(release_id)
  where status = 'approved';

-- Apply the same release boundary to approval through the Data API.
create function private.check_plan_scope() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if public.release_has_restricted_inputs(new.release_id) or exists (
    select 1 from public.plan_tasks k where k.plan_id = new.id and k.resource_id is not null
      and not private.can_read_resource(new.workspace_id,k.resource_id)
  ) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger check_plan_scope before update of status on public.recovery_plans
  for each row when (new.status = 'approved' and old.status <> 'approved') execute function private.check_plan_scope();
