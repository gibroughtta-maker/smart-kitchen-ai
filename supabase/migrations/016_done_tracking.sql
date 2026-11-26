-- Track who marked shopping items purchased, and expose member display names
-- so the app can show "done by <name> on <date>" for prep tasks and shopping items.

-- 1. shopping_list.purchased_by
ALTER TABLE shopping_list
  ADD COLUMN IF NOT EXISTS purchased_by UUID REFERENCES auth.users(id) ON DELETE SET NULL;

-- 2. Trigger: stamp purchased_at/purchased_by on purchase, clear them when undone.
CREATE OR REPLACE FUNCTION update_shopping_list_timestamp()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = now();
  IF NEW.status = 'purchased' AND (OLD.status IS NULL OR OLD.status != 'purchased') THEN
    NEW.purchased_at = now();
    NEW.purchased_by = COALESCE(NEW.updated_by, auth.uid());
  ELSIF NEW.status != 'purchased' AND OLD.status = 'purchased' THEN
    NEW.purchased_at = NULL;
    NEW.purchased_by = NULL;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- 3. Display names of everyone with access to a store (owner + active members).
--    Only callable for a store the caller can access.
CREATE OR REPLACE FUNCTION get_business_member_names(p_business_id uuid)
RETURNS TABLE (user_id uuid, display_name text)
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = public
AS $$
  SELECT u.id,
         COALESCE(NULLIF(u.raw_user_meta_data->>'full_name', ''), split_part(u.email, '@', 1))
  FROM auth.users u
  WHERE has_business_access(p_business_id)
    AND (
      u.id IN (SELECT owner_id FROM businesses WHERE id = p_business_id)
      OR u.id IN (
        SELECT bm.user_id FROM business_members bm
        WHERE bm.business_id = p_business_id AND bm.status = 'active'
      )
    );
$$;

REVOKE ALL ON FUNCTION get_business_member_names(uuid) FROM PUBLIC;
-- Supabase grants EXECUTE to anon by default; signed-in users only.
REVOKE ALL ON FUNCTION get_business_member_names(uuid) FROM anon;
GRANT EXECUTE ON FUNCTION get_business_member_names(uuid) TO authenticated;
