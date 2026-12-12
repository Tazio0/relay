-- approve_plan: approving a plan that is already approved is a no-op whatever version the caller holds.
-- Before, the version check ran first, so a retry of a request that had already succeeded (the first
-- approval bumps the plan's version) was reported as a stale plan. The stale checks still apply to a
-- plan that is not yet approved.
create or replace function public.approve_plan(p_plan uuid, p_expected_version integer, p_expected_analysis_key text, p_tasks jsonb)
returns integer
language plpgsql security definer set search_path = '' as $$
declare
  uid text := (select auth.uid());
  pl public.recovery_plans;
  n integer := 0;
  t jsonb;
begin
  select * into pl from public.recovery_plans x where x.id = p_plan for update;
  if not found or not private.has_role(pl.workspace_id, array['owner', 'lead']) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if pl.status = 'approved' then return 0; end if;
  if pl.status <> 'proposed' then
    raise exception 'stale_plan: this plan was replaced or cancelled; reload and review' using errcode = '40001';
  end if;
  if pl.version <> p_expected_version or pl.analysis_key <> p_expected_analysis_key then
    raise exception 'stale_plan: the plan or the analysis changed; reload and review' using errcode = '40001';
  end if;
  if jsonb_typeof(p_tasks) <> 'array' or jsonb_array_length(p_tasks) > 100 then
    raise exception 'tasks must be an array of at most 100' using errcode = '22023';
  end if;
  update public.plan_tasks set status = 'cancelled'
   where plan_id in (select id from public.recovery_plans where release_id = pl.release_id and status = 'approved' and id <> pl.id)
     and status in ('todo', 'doing');
  update public.recovery_plans set status = 'superseded' where release_id = pl.release_id and status = 'approved' and id <> pl.id;
  for t in select * from jsonb_array_elements(p_tasks) loop
    insert into public.plan_tasks (workspace_id, plan_id, key, title, owner_user_id, resource_id, minutes, after_keys)
    values (pl.workspace_id, pl.id, t->>'key', t->>'title', nullif(t->>'owner', ''), nullif(t->>'resource_id', '')::uuid,
            nullif(t->>'minutes', '')::integer,
            coalesce(array(select jsonb_array_elements_text(coalesce(t->'after', '[]'::jsonb))), '{}'))
    on conflict (plan_id, key) do nothing;
    n := n + 1;
  end loop;
  update public.recovery_plans set status = 'approved', approved_by = uid, approved_at = now() where id = pl.id;
  insert into public.activity (workspace_id, actor, kind, subject, summary)
    values (pl.workspace_id, uid, 'plan.approved', pl.id::text, 'Recovery plan approved with ' || n || ' tasks');
  return n;
end $$;
