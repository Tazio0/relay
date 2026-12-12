-- Found by running the live screens' queries against this schema: inserting resources and reading them
-- back in one statement (INSERT ... RETURNING, which the Data API uses) was refused, because the SELECT
-- policy looked the row up again by id and a statement cannot see its own new rows.
-- The policy now reads the columns of the row itself. The rule is the same one private.can_read_resource
-- applies: a member sees a resource when it belongs to no repository or when its repository's synced
-- details are readable by them.
drop policy resources_select on public.resources;
create policy resources_select on public.resources for select to authenticated
  using (private.is_member(workspace_id) and (repository_id is null or private.can_read_repo_data(workspace_id, repository_id)));
