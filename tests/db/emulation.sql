-- TEST-ONLY emulation of the pieces of an Amplify Gen 3 database that the migrations rely on:
-- the three Data API roles and auth.uid(). On a real backend these already exist, and the
-- Data API sets the caller's JWT subject; here a session setting stands in for it.
-- This proves the SQL (grants, row policies, functions, constraints). It does NOT prove the Data API.
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin bypassrls; end if;
end $$;
create schema if not exists auth;
create or replace function auth.uid() returns text language sql stable
  as $$ select nullif(current_setting('request.jwt.claim.sub', true), '') $$;
grant usage on schema public, auth to anon, authenticated, service_role;
grant execute on function auth.uid() to anon, authenticated, service_role;

create or replace function auth.jwt() returns jsonb language sql stable
  as $$ select jsonb_build_object('email_verified', current_setting('request.jwt.claim.verified', true) = 'true') $$;
grant execute on function auth.jwt() to authenticated, service_role;
