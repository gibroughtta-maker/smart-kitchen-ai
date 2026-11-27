-- 017: permission hardening + purchases restock inventory  (2026-11-27)
-- Run once in the Supabase SQL editor. Wrapped in a transaction: any error rolls everything back.
-- Safe to re-run. The last statement prints the resulting write policies for review.
--
--   * business_members: only a store manager can add members (staff join via /api/join-store,
--     which uses the service role). Closes "insert yourself as owner of any store".
--   * businesses: you can only create a store you own; drop "read any store by join_code".
--   * inventory_items: only managers delete; staff price edits are ignored (unit_cost kept).
--   * menu_items: only managers edit. shifts (wages): managers, or your own rows read-only.
--   * Unchecked SECURITY DEFINER functions / views fixed so they respect the caller's access.
--   * shopping_list: marking an item purchased adds its quantity to the linked inventory item
--     (same unit only); un-marking subtracts it again.
--   * auto_create_manager_business(): writes join_code (it wrote a non-existent invite_code).
--   * menu_items.sort_order added (missing in prod).

BEGIN;

-- 0. Helper: a store manager is the owner, or an active member with role 'owner' --------------
CREATE OR REPLACE FUNCTION public.is_business_manager(p_business_id uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM businesses WHERE id = p_business_id AND owner_id = auth.uid())
      OR EXISTS (SELECT 1 FROM business_members
                 WHERE business_id = p_business_id AND user_id = auth.uid()
                   AND role = 'owner' AND status = 'active');
$$;

-- Drops every policy on a table for the given commands (names differ between environments).
CREATE OR REPLACE FUNCTION pg_temp.drop_policies(p_table text, p_cmds text[])
RETURNS void LANGUAGE plpgsql AS $$
DECLARE r record;
BEGIN
  FOR r IN SELECT policyname FROM pg_policies
           WHERE schemaname = 'public' AND tablename = p_table AND cmd = ANY (p_cmds) LOOP
    EXECUTE format('DROP POLICY %I ON public.%I', r.policyname, p_table);
  END LOOP;
END $$;

-- 1. business_members: no self-enrolment ------------------------------------------------------
SELECT pg_temp.drop_policies('business_members', ARRAY['INSERT']);
CREATE POLICY bm_insert_by_manager ON public.business_members
  FOR INSERT TO authenticated
  WITH CHECK (public.is_business_manager(business_id));

-- 2. businesses -----------------------------------------------------------------------------
SELECT pg_temp.drop_policies('businesses', ARRAY['INSERT']);
CREATE POLICY businesses_insert_own ON public.businesses
  FOR INSERT TO authenticated
  WITH CHECK (owner_id = auth.uid());
DROP POLICY IF EXISTS "Allow SELECT by join_code" ON public.businesses;

-- 3. inventory_items: delete = managers; staff can't change price -----------------------------
SELECT pg_temp.drop_policies('inventory_items', ARRAY['DELETE']);
CREATE POLICY inventory_delete_manager ON public.inventory_items
  FOR DELETE TO authenticated
  USING (public.is_business_manager(business_id));

CREATE OR REPLACE FUNCTION public.keep_price_for_staff()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  -- auth.uid() is null for the service role / server jobs: leave those alone.
  IF auth.uid() IS NOT NULL
     AND NEW.unit_cost IS DISTINCT FROM OLD.unit_cost
     AND NOT public.is_business_manager(OLD.business_id) THEN
    NEW.unit_cost := OLD.unit_cost;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_inventory_keep_price_for_staff ON public.inventory_items;
CREATE TRIGGER trg_inventory_keep_price_for_staff
  BEFORE UPDATE ON public.inventory_items
  FOR EACH ROW EXECUTE FUNCTION public.keep_price_for_staff();

-- 4. menu_items: edits = managers -------------------------------------------------------------
DO $$ BEGIN
  IF to_regclass('public.menu_items') IS NOT NULL THEN
    PERFORM pg_temp.drop_policies('menu_items', ARRAY['UPDATE']);
    CREATE POLICY menu_items_update_manager ON public.menu_items
      FOR UPDATE TO authenticated
      USING (public.is_business_manager(business_id))
      WITH CHECK (public.is_business_manager(business_id));
  END IF;
END $$;

-- 5. shifts (hourly_rate, total_cost): managers; staff may read their own rows ---------------
DO $$ BEGIN
  IF to_regclass('public.shifts') IS NOT NULL THEN
    ALTER TABLE public.shifts ENABLE ROW LEVEL SECURITY;
    PERFORM pg_temp.drop_policies('shifts', ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'ALL']);
    IF EXISTS (SELECT 1 FROM information_schema.columns
               WHERE table_schema = 'public' AND table_name = 'shifts' AND column_name = 'user_id') THEN
      CREATE POLICY shifts_select ON public.shifts FOR SELECT TO authenticated
        USING (public.is_business_manager(business_id) OR user_id = auth.uid());
    ELSE
      CREATE POLICY shifts_select ON public.shifts FOR SELECT TO authenticated
        USING (public.is_business_manager(business_id));
    END IF;
    CREATE POLICY shifts_write_manager ON public.shifts FOR ALL TO authenticated
      USING (public.is_business_manager(business_id))
      WITH CHECK (public.is_business_manager(business_id));
  END IF;
END $$;

-- 6. SECURITY DEFINER functions that trusted their arguments ---------------------------------
CREATE OR REPLACE FUNCTION public.get_shopping_list_summary(p_owner_id uuid)
RETURNS TABLE (business_id uuid, business_name text, pending_count bigint, urgent_count bigint, total_items bigint)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF p_owner_id IS DISTINCT FROM auth.uid() THEN
    RETURN;  -- only your own stores
  END IF;
  RETURN QUERY
  SELECT b.id, b.name,
         COUNT(sl.id) FILTER (WHERE sl.status = 'pending'),
         COUNT(sl.id) FILTER (WHERE sl.status = 'pending' AND sl.priority = 'urgent'),
         COUNT(sl.id)  -- COUNT(*) counted the LEFT JOIN's empty row as 1
  FROM businesses b
  LEFT JOIN shopping_list sl ON sl.business_id = b.id
  WHERE b.owner_id = p_owner_id
  GROUP BY b.id, b.name
  ORDER BY 4 DESC, 3 DESC;
END $$;

DO $$ DECLARE f record; BEGIN
  -- Not called by the app; could write into any store.
  FOR f IN SELECT p.oid::regprocedure AS sig FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
           WHERE n.nspname = 'public' AND p.proname = 'record_shopping_learning' LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', f.sig);
  END LOOP;
  -- Used by signed-in users only.
  FOR f IN SELECT p.oid::regprocedure AS sig FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
           WHERE n.nspname = 'public' AND p.proname = 'increment_template_usage' LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon', f.sig);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated', f.sig);
  END LOOP;
END $$;

-- 7. Views ran with the owner's rights (saw every store); make them use the caller's RLS -----
DO $$ DECLARE v text; BEGIN
  FOREACH v IN ARRAY ARRAY['inventory_with_containers', 'wastage_stats', 'scan_correction_stats', 'shopping_learning_scores'] LOOP
    IF EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
               WHERE n.nspname = 'public' AND c.relname = v AND c.relkind = 'v') THEN
      EXECUTE format('ALTER VIEW public.%I SET (security_invoker = true)', v);
      EXECUTE format('REVOKE ALL ON public.%I FROM anon', v);
    END IF;
  END LOOP;
END $$;

-- 8. Purchases restock the linked inventory item ----------------------------------------------
CREATE OR REPLACE FUNCTION public.restock_on_purchase()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
DECLARE delta numeric := 0;
BEGIN
  IF NEW.inventory_item_id IS NULL THEN
    RETURN NEW;
  END IF;
  IF NEW.status = 'purchased' AND OLD.status IS DISTINCT FROM 'purchased' THEN
    delta := COALESCE(NEW.quantity_needed, 0);
  ELSIF OLD.status = 'purchased' AND NEW.status IS DISTINCT FROM 'purchased' THEN
    delta := -COALESCE(OLD.quantity_needed, 0);
  END IF;
  IF delta <> 0 THEN
    -- Same unit only: there is no unit conversion (kg vs pcs would be wrong).
    UPDATE inventory_items
       SET quantity_value = GREATEST(0, COALESCE(quantity_value, 0) + delta)
     WHERE id = NEW.inventory_item_id
       AND business_id = NEW.business_id
       AND (quantity_unit IS NULL OR lower(trim(quantity_unit)) = lower(trim(NEW.unit)));
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_shopping_restock ON public.shopping_list;
CREATE TRIGGER trg_shopping_restock
  AFTER UPDATE OF status ON public.shopping_list
  FOR EACH ROW EXECUTE FUNCTION public.restock_on_purchase();

-- 9. Email-confirm trigger wrote businesses.invite_code, which the app never reads -------------
DO $$ BEGIN
  IF to_regprocedure('public.auto_create_manager_business()') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM information_schema.columns
                     WHERE table_schema = 'public' AND table_name = 'businesses' AND column_name = 'invite_code') THEN
    EXECUTE $fn$
      CREATE OR REPLACE FUNCTION public.auto_create_manager_business()
      RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $body$
      DECLARE new_business_id uuid; manager_name text;
      BEGIN
        IF (NEW.raw_user_meta_data->>'role') = 'Manager'
           AND NOT EXISTS (SELECT 1 FROM businesses WHERE owner_id = NEW.id) THEN
          manager_name := COALESCE(NULLIF(trim(NEW.raw_user_meta_data->>'full_name'), ''), split_part(NEW.email, '@', 1));
          INSERT INTO businesses (owner_id, name, join_code)
          VALUES (NEW.id, manager_name || '''s Restaurant', upper(substring(md5(random()::text), 1, 8)))
          RETURNING id INTO new_business_id;
          INSERT INTO business_members (business_id, user_id, role, status)
          VALUES (new_business_id, NEW.id, 'owner', 'active');
        END IF;
        RETURN NEW;
      END $body$;
    $fn$;
  END IF;
END $$;

-- 10. Prod was missing menu_items.sort_order: menu reads (ORDER BY) and inserts failed -------
DO $$ BEGIN
  IF to_regclass('public.menu_items') IS NOT NULL THEN
    ALTER TABLE public.menu_items ADD COLUMN IF NOT EXISTS sort_order integer NOT NULL DEFAULT 0;
  END IF;
END $$;

COMMIT;

-- Review: every policy that can still write to the hardened tables.
SELECT tablename, policyname, cmd, qual AS using_expr, with_check
FROM pg_policies
WHERE schemaname = 'public'
  AND tablename IN ('business_members', 'businesses', 'inventory_items', 'menu_items', 'shifts')
  AND cmd IN ('INSERT', 'UPDATE', 'DELETE', 'ALL')
ORDER BY tablename, cmd, policyname;
