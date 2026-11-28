-- 019: staff can use routine lists (2026-11-28). They were owner-only.
-- Members (owner or active staff): view, apply, create and edit lists and their items.
-- Deleting a whole list stays manager-only. Needs is_business_manager() from 017.
BEGIN;

DO $$ DECLARE r record; BEGIN
  FOR r IN SELECT tablename, policyname FROM pg_policies
           WHERE schemaname = 'public' AND tablename IN ('routine_lists', 'routine_list_items') LOOP
    EXECUTE format('DROP POLICY %I ON public.%I', r.policyname, r.tablename);
  END LOOP;
END $$;

ALTER TABLE public.routine_lists ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.routine_list_items ENABLE ROW LEVEL SECURITY;

CREATE POLICY routine_lists_select ON public.routine_lists FOR SELECT TO authenticated
  USING (public.has_business_access(business_id));
CREATE POLICY routine_lists_insert ON public.routine_lists FOR INSERT TO authenticated
  WITH CHECK (public.has_business_access(business_id));
CREATE POLICY routine_lists_update ON public.routine_lists FOR UPDATE TO authenticated
  USING (public.has_business_access(business_id))
  WITH CHECK (public.has_business_access(business_id));
CREATE POLICY routine_lists_delete_manager ON public.routine_lists FOR DELETE TO authenticated
  USING (public.is_business_manager(business_id));

CREATE POLICY routine_list_items_member ON public.routine_list_items FOR ALL TO authenticated
  USING (EXISTS (SELECT 1 FROM public.routine_lists rl
                 WHERE rl.id = routine_list_id AND public.has_business_access(rl.business_id)))
  WITH CHECK (EXISTS (SELECT 1 FROM public.routine_lists rl
                      WHERE rl.id = routine_list_id AND public.has_business_access(rl.business_id)));

COMMIT;

SELECT tablename, policyname, cmd FROM pg_policies
WHERE schemaname = 'public' AND tablename IN ('routine_lists', 'routine_list_items')
ORDER BY tablename, cmd;
