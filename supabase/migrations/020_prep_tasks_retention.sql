-- 020: keep only the last 7 days of finished prep tasks.
-- Done tasks (completed = true) whose completion is older than 7 days are deleted daily by pg_cron.
-- Open tasks are never auto-deleted. The app shows the same 7-day window (DONE_HISTORY_DAYS).

CREATE EXTENSION IF NOT EXISTS pg_cron;

CREATE OR REPLACE FUNCTION public.purge_old_prep_tasks()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    deleted_count integer;
BEGIN
    DELETE FROM public.prep_tasks
    WHERE completed = true
      AND COALESCE(completed_at, created_at) < now() - interval '7 days';
    GET DIAGNOSTICS deleted_count = ROW_COUNT;
    RETURN deleted_count;
END;
$$;

-- Only the scheduler (postgres) runs it; not exposed as a client RPC.
REVOKE ALL ON FUNCTION public.purge_old_prep_tasks() FROM PUBLIC, anon, authenticated;

-- Daily at 03:00 UTC. cron.schedule with an existing name replaces that job.
SELECT cron.schedule('purge-old-prep-tasks', '0 3 * * *', 'SELECT public.purge_old_prep_tasks()');

-- Clear the backlog now.
SELECT public.purge_old_prep_tasks();
