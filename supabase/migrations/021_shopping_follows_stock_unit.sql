-- When an inventory item's unit changes (voice count "two boxes", +/- card, edit form), its pending
-- shopping list items switch to the same unit, so purchases still restock it (restock_on_purchase
-- only adds when the units match). Convertible amounts are converted (500 g -> 0.5 kg); others
-- become 1 of the new unit with the old amount kept in the notes.

CREATE OR REPLACE FUNCTION public.stock_unit_ratio(from_unit text, to_unit text)
RETURNS numeric
LANGUAGE sql
IMMUTABLE
SET search_path = public
AS $$
  WITH u AS (
    SELECT lower(trim(x)) AS a, n
      FROM (VALUES (from_unit, 1), (to_unit, 2)) v(x, n)
  ), f AS (
    SELECT n,
           CASE
             WHEN a IN ('g', 'gram', 'grams', 'gr') THEN 'mass'
             WHEN a IN ('kg', 'kgs', 'kilo', 'kilos', 'kilogram', 'kilograms') THEN 'mass'
             WHEN a IN ('oz', 'ounce', 'ounces') THEN 'mass'
             WHEN a IN ('lb', 'lbs', 'pound', 'pounds') THEN 'mass'
             WHEN a IN ('ml', 'millilitre', 'millilitres', 'milliliter', 'milliliters') THEN 'volume'
             WHEN a IN ('l', 'litre', 'litres', 'liter', 'liters') THEN 'volume'
             WHEN a IN ('pcs', 'pc', 'piece', 'pieces', 'each') THEN 'count'
             WHEN a IN ('dozen') THEN 'count'
           END AS kind,
           CASE
             WHEN a IN ('g', 'gram', 'grams', 'gr', 'ml', 'millilitre', 'millilitres', 'milliliter', 'milliliters', 'pcs', 'pc', 'piece', 'pieces', 'each') THEN 1
             WHEN a IN ('kg', 'kgs', 'kilo', 'kilos', 'kilogram', 'kilograms', 'l', 'litre', 'litres', 'liter', 'liters') THEN 1000
             WHEN a IN ('oz', 'ounce', 'ounces') THEN 28.3495
             WHEN a IN ('lb', 'lbs', 'pound', 'pounds') THEN 453.592
             WHEN a = 'dozen' THEN 12
           END AS factor,
           a
      FROM u
  )
  SELECT CASE
           WHEN s.a = t.a THEN 1
           WHEN s.kind = t.kind THEN s.factor / t.factor
         END
    FROM f s, f t
   WHERE s.n = 1 AND t.n = 2;
$$;

CREATE OR REPLACE FUNCTION public.shopping_follow_stock_unit()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  UPDATE shopping_list s
     SET unit = NEW.quantity_unit,
         quantity_needed = COALESCE(round(s.quantity_needed * public.stock_unit_ratio(s.unit, NEW.quantity_unit), 3), 1),
         notes = CASE
                   WHEN public.stock_unit_ratio(s.unit, NEW.quantity_unit) IS NULL
                   THEN concat_ws(' · ', nullif(trim(s.notes), ''), 'Was ' || trim_scale(s.quantity_needed) || ' ' || s.unit)
                   ELSE s.notes
                 END
   WHERE s.inventory_item_id = NEW.id
     AND s.business_id = NEW.business_id
     AND s.status = 'pending'
     AND lower(trim(coalesce(s.unit, ''))) <> lower(trim(NEW.quantity_unit));
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_inventory_unit_to_shopping ON public.inventory_items;
CREATE TRIGGER trg_inventory_unit_to_shopping
AFTER UPDATE OF quantity_unit ON public.inventory_items
FOR EACH ROW
WHEN (NEW.quantity_unit IS NOT NULL AND lower(trim(NEW.quantity_unit)) IS DISTINCT FROM lower(trim(OLD.quantity_unit)))
EXECUTE FUNCTION public.shopping_follow_stock_unit();
