-- 007: keep-alive ping
--
-- Supabase pauses a Free-plan project when it sees too little database activity
-- over 7 days. This happened on 2026-12-06: the database was shut down at 02:36 KST
-- and the live app could not log in until the project was resumed.
--
-- `.github/workflows/supabase-keepalive.yml` calls this function a few times a day
-- through the public REST API, which counts as database activity. If the call fails,
-- the workflow run fails and GitHub emails the repository owner.
--
-- The function only returns the server time. It reads no table and exposes no data.
-- It can be dropped once the project moves to a paid plan, which is never paused.

CREATE OR REPLACE FUNCTION public.ongeol_ping()
RETURNS timestamptz
LANGUAGE sql
STABLE
SET search_path = ''
AS $$ SELECT pg_catalog.now() $$;

REVOKE ALL ON FUNCTION public.ongeol_ping() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.ongeol_ping() TO anon, authenticated;
