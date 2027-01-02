-- GitLab was retired by 20261220120000_github_only.sql. A later change that
-- updates persisted event refs must not restore its privileged sync endpoint.
drop function if exists public.save_gitlab_project(uuid,text,bigint,text,text,text,text,text,uuid[],jsonb,text);
