-- Privacy-safe readiness, provider webhook and pending-work foundation.
create table public.readiness_policies (
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  repository_id uuid,
  branch text,
  categories jsonb not null check (jsonb_typeof(categories)='object'),
  version integer not null default 1,
  primary key(workspace_id, repository_id, branch),
  foreign key(workspace_id,repository_id) references public.repositories(workspace_id,id) on delete cascade
);

create table public.readiness_snapshots (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  release_id uuid,
  repository text not null,
  branch text not null,
  revision text not null,
  verdict text not null check (verdict in ('Ready','Not ready','In progress','Unknown')),
  category_results jsonb not null check (jsonb_typeof(category_results)='object'),
  observed_at timestamptz not null default clock_timestamp()
);

create table public.security_doc_summaries (
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  repository_id uuid not null,
  kind text not null check (kind in ('security','documentation')),
  revision text not null,
  finding_count integer not null check (finding_count >= 0),
  counts jsonb not null check (jsonb_typeof(counts)='object'),
  kinds text[] not null,
  observed_at timestamptz not null default clock_timestamp(),
  primary key(workspace_id,repository_id,kind,revision),
  foreign key(workspace_id,repository_id) references public.repositories(workspace_id,id) on delete cascade
);

create table public.issue_fingerprints (
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  fingerprint text not null check (char_length(fingerprint)=8),
  category text not null,
  title text not null check (char_length(title)<=160),
  provider_issue text,
  revision text,
  status text not null default 'open' check (status in ('open','closed','dismissed')),
  updated_at timestamptz not null default clock_timestamp(),
  primary key(workspace_id,fingerprint)
);

create table public.pending_work (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  repository_id uuid,
  kind text not null,
  event_key text,
  claimed_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz not null default clock_timestamp()
);

alter table public.readiness_policies enable row level security;
alter table public.readiness_snapshots enable row level security;
alter table public.security_doc_summaries enable row level security;
alter table public.issue_fingerprints enable row level security;
alter table public.pending_work enable row level security;

revoke all on public.readiness_policies,public.readiness_snapshots,public.security_doc_summaries,
  public.issue_fingerprints,public.pending_work from public,anon,authenticated;
grant select on public.readiness_policies,public.readiness_snapshots,public.security_doc_summaries,
  public.issue_fingerprints,public.pending_work to authenticated;

create policy readiness_read on public.readiness_policies for select to authenticated
  using (private.is_member(workspace_id));
create policy snapshots_read on public.readiness_snapshots for select to authenticated
  using (private.is_member(workspace_id));
create policy security_docs_read on public.security_doc_summaries for select to authenticated
  using (private.can_read_repo_data(workspace_id,repository_id));
create policy issue_fingerprints_read on public.issue_fingerprints for select to authenticated
  using (private.is_member(workspace_id));
create policy pending_work_read on public.pending_work for select to authenticated
  using (private.is_member(workspace_id));
