-- A decision belongs to the account, including people who have not joined a workspace.
create table public.tutorial_progress (
  user_id text primary key default auth.uid(),
  outcome text not null check (outcome in ('completed','skipped')),
  decided_at timestamptz not null default now()
);
alter table public.tutorial_progress enable row level security;
revoke all on public.tutorial_progress from public, anon, authenticated;
grant select, insert (outcome) on public.tutorial_progress to authenticated;
create policy tutorial_read_self on public.tutorial_progress for select to authenticated
  using (user_id = (select auth.uid()));
create policy tutorial_insert_self on public.tutorial_progress for insert to authenticated
  with check (user_id = (select auth.uid()));

-- First decision wins even if two tabs are open. Replaying is read-only.
create function public.finish_tutorial(p_outcome text) returns void
language sql security invoker set search_path = '' as $$
  insert into public.tutorial_progress(outcome) values(p_outcome) on conflict do nothing
$$;
revoke execute on function public.finish_tutorial(text) from public, anon;
grant execute on function public.finish_tutorial(text) to authenticated;
