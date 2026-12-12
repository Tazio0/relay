-- Relay releases and recovery: release candidates, gates, verification evidence, findings, sign-offs,
-- recovery plans, tasks and comments. Evidence is keyed to the exact revision and policy version.

create table public.releases (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 80),
  policy_version integer not null default 1 check (policy_version >= 1),
  status text not null default 'active' check (status in ('active', 'shipped', 'archived')),
  created_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (workspace_id, id)
);

create table public.release_repositories (
  workspace_id uuid not null,
  release_id uuid not null,
  repository_id uuid not null,
  ref text not null check (char_length(ref) between 1 and 250),
  head_sha text check (head_sha ~ '^[0-9a-f]{40,64}$'),
  updated_at timestamptz not null default now(),
  primary key (release_id, repository_id),
  foreign key (workspace_id, release_id) references public.releases (workspace_id, id) on delete cascade,
  foreign key (workspace_id, repository_id) references public.repositories (workspace_id, id) on delete cascade
);

create table public.release_gates (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  release_id uuid not null,
  key text not null check (key ~ '^[a-z0-9-]{1,40}$'),
  name text not null check (char_length(btrim(name)) between 1 and 80),
  kind text not null check (kind in ('check', 'manual')),
  required boolean not null default true,
  -- how a provider check is recognised, e.g. {"check_name": "contract-suite"}; never a URL to fetch
  check_identity jsonb not null default '{}'::jsonb,
  depends_on text[] not null default '{}',
  policy_version integer not null check (policy_version >= 1),
  foreign key (workspace_id, release_id) references public.releases (workspace_id, id) on delete cascade,
  unique (release_id, key, policy_version),
  unique (workspace_id, id)
);

create table public.verification_records (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  release_id uuid not null,
  gate_id uuid not null,
  repository_id uuid,
  revision text not null check (revision ~ '^[0-9a-f]{7,64}$'),
  policy_version integer not null check (policy_version >= 1),
  run_id text not null check (char_length(run_id) between 1 and 100),
  attempt integer not null default 1 check (attempt >= 1),
  outcome text not null check (outcome in ('success', 'failure', 'cancelled', 'skipped', 'neutral', 'pending')),
  started_at timestamptz not null,
  completed_at timestamptz,
  source_url text check (char_length(source_url) <= 300 and source_url ~ '^https://'),
  recorded_by text,
  created_at timestamptz not null default now(),
  foreign key (workspace_id, release_id) references public.releases (workspace_id, id) on delete cascade,
  foreign key (workspace_id, gate_id) references public.release_gates (workspace_id, id) on delete cascade,
  foreign key (workspace_id, repository_id) references public.repositories (workspace_id, id) on delete cascade,
  -- the same run and attempt for the same revision is recorded once
  unique nulls not distinct (release_id, gate_id, revision, run_id, attempt)
);
create index verification_lookup on public.verification_records (release_id, gate_id, revision);

create table public.findings (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  release_id uuid not null,
  key text not null check (char_length(key) between 1 and 120),
  kind text not null check (kind ~ '^[a-z][a-z-]{0,39}$'),
  title text not null check (char_length(title) between 1 and 200),
  gating boolean not null default false,
  reviewed_by text,
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  foreign key (workspace_id, release_id) references public.releases (workspace_id, id) on delete cascade,
  unique (release_id, key)
);

create table public.signoffs (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  release_id uuid not null,
  gate_id uuid not null,
  revision text not null check (revision ~ '^[0-9a-f]{7,64}$'),
  policy_version integer not null check (policy_version >= 1),
  decision text not null check (decision in ('approve', 'decline')),
  -- the evidence this approval relied on; a new revision or new evidence makes it stale
  based_on uuid[] not null default '{}',
  user_id text not null,
  created_at timestamptz not null default now(),
  foreign key (workspace_id, release_id) references public.releases (workspace_id, id) on delete cascade,
  foreign key (workspace_id, gate_id) references public.release_gates (workspace_id, id) on delete cascade
);

create table public.recovery_plans (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  release_id uuid not null,
  analysis_id uuid,
  strategy_id text not null check (char_length(strategy_id) between 1 and 40),
  -- fingerprint of the analysis the plan was written against; a different one makes the plan stale
  analysis_key text not null check (char_length(analysis_key) between 1 and 120),
  status text not null default 'proposed' check (status in ('proposed', 'approved', 'superseded', 'cancelled')),
  approved_by text,
  approved_at timestamptz,
  created_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  foreign key (workspace_id, release_id) references public.releases (workspace_id, id) on delete cascade,
  foreign key (workspace_id, analysis_id) references public.analyses (workspace_id, id) on delete set null (analysis_id),
  unique (workspace_id, id)
);

create table public.plan_tasks (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  plan_id uuid not null,
  key text not null check (char_length(key) between 1 and 80),
  title text not null check (char_length(btrim(title)) between 1 and 200),
  owner_user_id text,
  resource_id uuid,
  minutes integer check (minutes is null or minutes between 0 and 100000),
  status text not null default 'todo' check (status in ('todo', 'doing', 'done', 'cancelled')),
  help_requested boolean not null default false,
  after_keys text[] not null default '{}',
  completed_by text,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  foreign key (workspace_id, plan_id) references public.recovery_plans (workspace_id, id) on delete cascade,
  foreign key (workspace_id, resource_id) references public.resources (workspace_id, id) on delete set null (resource_id),
  -- approving the same plan twice cannot duplicate its tasks
  unique (plan_id, key),
  unique (workspace_id, id)
);

create table public.task_comments (
  id bigint generated always as identity primary key,
  workspace_id uuid not null,
  task_id uuid not null,
  author text not null default auth.uid(),
  body text not null check (char_length(btrim(body)) between 1 and 500),
  created_at timestamptz not null default now(),
  foreign key (workspace_id, task_id) references public.plan_tasks (workspace_id, id) on delete cascade
);

create trigger releases_version before update on public.releases for each row execute function private.touch_and_check_version();
create trigger plans_version before update on public.recovery_plans for each row execute function private.touch_and_check_version();
create trigger tasks_version before update on public.plan_tasks for each row execute function private.touch_and_check_version();

-- A contributor may move their own task along, ask for help and comment; leads allocate and change plans.
create function private.guard_task_update() returns trigger language plpgsql security definer set search_path = '' as $$
declare uid text := (select auth.uid());
begin
  if uid is null then return new; end if; -- trusted server code
  if private.has_role(new.workspace_id, array['contributor']) and
     (new.owner_user_id is distinct from old.owner_user_id or new.minutes is distinct from old.minutes
      or new.title is distinct from old.title) then
    raise exception 'contributors cannot reassign or re-estimate tasks' using errcode = '42501';
  end if;
  if new.status = 'done' and old.status <> 'done' then
    new.completed_by := uid; new.completed_at := now();
  elsif new.status <> 'done' then
    new.completed_by := null; new.completed_at := null;
  end if;
  return new;
end $$;
create trigger tasks_guard before update on public.plan_tasks for each row execute function private.guard_task_update();

-- ------------------------------------------------------------------ grants and policies
alter table public.releases enable row level security;
alter table public.release_repositories enable row level security;
alter table public.release_gates enable row level security;
alter table public.verification_records enable row level security;
alter table public.findings enable row level security;
alter table public.signoffs enable row level security;
alter table public.recovery_plans enable row level security;
alter table public.plan_tasks enable row level security;
alter table public.task_comments enable row level security;

grant all on public.releases, public.release_repositories, public.release_gates, public.verification_records,
  public.findings, public.signoffs, public.recovery_plans, public.plan_tasks, public.task_comments to service_role;
grant usage on sequence public.task_comments_id_seq to service_role;

grant select on public.releases, public.release_repositories, public.release_gates, public.verification_records,
  public.findings, public.signoffs, public.recovery_plans, public.plan_tasks, public.task_comments to authenticated;
grant insert (workspace_id, name, policy_version, created_by) on public.releases to authenticated;
grant update (name, status, policy_version, version) on public.releases to authenticated;
grant insert (workspace_id, release_id, repository_id, ref, head_sha) on public.release_repositories to authenticated;
grant update (ref, head_sha) on public.release_repositories to authenticated;
grant delete on public.release_repositories to authenticated;
grant insert (workspace_id, release_id, key, name, kind, required, check_identity, depends_on, policy_version) on public.release_gates to authenticated;
grant insert (workspace_id, release_id, gate_id, repository_id, revision, policy_version, run_id, attempt, outcome, started_at, completed_at, source_url, recorded_by)
  on public.verification_records to authenticated;
grant update (reviewed_by, reviewed_at) on public.findings to authenticated;
grant insert (workspace_id, release_id, gate_id, revision, policy_version, decision, based_on, user_id) on public.signoffs to authenticated;
grant insert (workspace_id, release_id, analysis_id, strategy_id, analysis_key, created_by) on public.recovery_plans to authenticated;
grant update (status, help_requested, version) on public.plan_tasks to authenticated;
grant update (owner_user_id, minutes, title) on public.plan_tasks to authenticated;
grant insert (workspace_id, task_id, body) on public.task_comments to authenticated;

create policy releases_select on public.releases for select to authenticated using (private.is_member(workspace_id));
create policy releases_insert on public.releases for insert to authenticated
  with check (private.has_role(workspace_id, array['owner', 'lead']) and created_by = (select auth.uid()));
create policy releases_update on public.releases for update to authenticated
  using (private.has_role(workspace_id, array['owner', 'lead'])) with check (private.has_role(workspace_id, array['owner', 'lead']));

create policy release_repos_select on public.release_repositories for select to authenticated
  using (private.can_read_repo_data(workspace_id, repository_id));
create policy release_repos_insert on public.release_repositories for insert to authenticated
  with check (private.has_role(workspace_id, array['owner', 'lead']) and private.can_read_repo_data(workspace_id, repository_id));
create policy release_repos_update on public.release_repositories for update to authenticated
  using (private.has_role(workspace_id, array['owner', 'lead']) and private.can_read_repo_data(workspace_id, repository_id))
  with check (private.has_role(workspace_id, array['owner', 'lead']) and private.can_read_repo_data(workspace_id, repository_id));
create policy release_repos_delete on public.release_repositories for delete to authenticated
  using (private.has_role(workspace_id, array['owner', 'lead']) and private.can_read_repo_data(workspace_id, repository_id));

create policy gates_select on public.release_gates for select to authenticated using (private.is_member(workspace_id));
create policy gates_insert on public.release_gates for insert to authenticated
  with check (private.has_role(workspace_id, array['owner']));

-- Provider checks arrive through trusted server code; only manual gates take evidence from a person.
create policy verification_select on public.verification_records for select to authenticated
  using (private.is_member(workspace_id) and (repository_id is null or private.can_read_repo_data(workspace_id, repository_id)));
create policy verification_insert_manual on public.verification_records for insert to authenticated
  with check (private.has_role(workspace_id, array['owner', 'lead']) and recorded_by = (select auth.uid())
    and exists (select 1 from public.release_gates g where g.workspace_id = verification_records.workspace_id
                and g.id = verification_records.gate_id and g.kind = 'manual'));

create policy findings_select on public.findings for select to authenticated using (private.is_member(workspace_id));
create policy findings_review on public.findings for update to authenticated
  using (private.has_role(workspace_id, array['owner', 'lead']))
  with check (private.has_role(workspace_id, array['owner', 'lead']) and reviewed_by = (select auth.uid()));

create policy signoffs_select on public.signoffs for select to authenticated using (private.is_member(workspace_id));
create policy signoffs_insert on public.signoffs for insert to authenticated
  with check (private.has_role(workspace_id, array['owner', 'lead']) and user_id = (select auth.uid())
    and exists (select 1 from public.release_gates g where g.workspace_id = signoffs.workspace_id and g.id = signoffs.gate_id and g.kind = 'manual'));

create policy plans_select on public.recovery_plans for select to authenticated using (private.is_member(workspace_id));
create policy plans_insert on public.recovery_plans for insert to authenticated
  with check (private.has_role(workspace_id, array['owner', 'lead', 'contributor']) and created_by = (select auth.uid()));

create policy tasks_select on public.plan_tasks for select to authenticated
  using (private.is_member(workspace_id) and (resource_id is null or private.can_read_resource(workspace_id, resource_id)));
create policy tasks_update_lead on public.plan_tasks for update to authenticated
  using (private.has_role(workspace_id, array['owner', 'lead']))
  with check (private.has_role(workspace_id, array['owner', 'lead']));
create policy tasks_update_own on public.plan_tasks for update to authenticated
  using (private.has_role(workspace_id, array['contributor']) and owner_user_id = (select auth.uid()))
  with check (private.has_role(workspace_id, array['contributor']) and owner_user_id = (select auth.uid()));

create policy comments_select on public.task_comments for select to authenticated
  using (exists (select 1 from public.plan_tasks t where t.workspace_id = task_comments.workspace_id and t.id = task_comments.task_id));
create policy comments_insert on public.task_comments for insert to authenticated
  with check (private.has_role(workspace_id, array['owner', 'lead', 'contributor']) and author = (select auth.uid())
    and exists (select 1 from public.plan_tasks t where t.workspace_id = task_comments.workspace_id and t.id = task_comments.task_id));

-- ------------------------------------------------------------------ entry points
-- True when some input to the release is hidden from the caller. The UI then shows a safe incomplete
-- state instead of a partial verdict; no names or counts of the hidden inputs are returned.
create function public.release_has_restricted_inputs(p_release uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.releases r
    join public.release_repositories rr on rr.workspace_id = r.workspace_id and rr.release_id = r.id
    where r.id = p_release and private.is_member(r.workspace_id)
      and not private.can_read_repo_data(rr.workspace_id, rr.repository_id))
$$;

-- Approving a plan is one atomic step: it checks that the plan and the analysis it was written against
-- are still current, supersedes any earlier approved plan for the release, and creates the tasks.
create function public.approve_plan(p_plan uuid, p_expected_version integer, p_expected_analysis_key text, p_tasks jsonb)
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
  if pl.version <> p_expected_version or pl.analysis_key <> p_expected_analysis_key then
    raise exception 'stale_plan: the plan or the analysis changed; reload and review' using errcode = '40001';
  end if;
  if pl.status = 'approved' then return 0; end if; -- approving twice is a no-op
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

revoke execute on function public.release_has_restricted_inputs(uuid) from public, anon;
revoke execute on function public.approve_plan(uuid, integer, text, jsonb) from public, anon;
grant execute on function public.release_has_restricted_inputs(uuid) to authenticated;
grant execute on function public.approve_plan(uuid, integer, text, jsonb) to authenticated;
revoke execute on all functions in schema private from public, anon;
grant execute on function private.guard_task_update() to authenticated;
