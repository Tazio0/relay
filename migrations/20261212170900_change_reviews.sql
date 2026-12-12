-- An immutable, attributed decision about one change for one release.
create table public.release_change_reviews (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  release_id uuid not null,
  change_id uuid not null,
  reviewed_by text not null default auth.uid(),
  reason text not null check (char_length(btrim(reason)) between 1 and 500),
  created_at timestamptz not null default now(),
  foreign key (workspace_id, release_id) references public.releases(workspace_id,id) on delete cascade,
  foreign key (workspace_id, change_id) references public.change_events(workspace_id,id) on delete cascade,
  unique (release_id, change_id)
);
alter table public.release_change_reviews enable row level security;
grant select on public.release_change_reviews to authenticated;
grant insert (workspace_id,release_id,change_id,reason) on public.release_change_reviews to authenticated;
grant select on public.release_change_reviews to service_role;
create policy change_review_read on public.release_change_reviews for select to authenticated
using (private.is_member(workspace_id)
  and not public.release_has_restricted_inputs(release_id)
  and exists (select 1 from public.change_events c where c.workspace_id = release_change_reviews.workspace_id and c.id = release_change_reviews.change_id
    and private.can_read_all_resources(c.workspace_id,c.resource_ids)));
create policy change_review_write on public.release_change_reviews for insert to authenticated
with check (private.has_role(workspace_id,array['owner','lead'])
  and reviewed_by = (select auth.uid())
  and not public.release_has_restricted_inputs(release_id)
  and exists (select 1 from public.change_events c where c.workspace_id = release_change_reviews.workspace_id and c.id = release_change_reviews.change_id
    and private.can_read_all_resources(c.workspace_id,c.resource_ids)));
