-- 018: adding menu items is manager-only too (017 restricted UPDATE; prod still let any member INSERT).
DROP POLICY IF EXISTS menu_items_insert ON public.menu_items;
CREATE POLICY menu_items_insert_manager ON public.menu_items
  FOR INSERT TO authenticated
  WITH CHECK (public.is_business_manager(business_id));
