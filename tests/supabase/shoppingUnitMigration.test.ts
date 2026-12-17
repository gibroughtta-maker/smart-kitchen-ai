import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

describe('shopping list follows the inventory unit (migration 021)', () => {
    const sql = readFileSync(join(process.cwd(), 'supabase/migrations/021_shopping_follows_stock_unit.sql'), 'utf8');

    it('only touches pending items linked to the changed item', () => {
        expect(sql).toContain('WHERE s.inventory_item_id = NEW.id');
        expect(sql).toContain("AND s.status = 'pending'");
        expect(sql).toContain('AFTER UPDATE OF quantity_unit ON public.inventory_items');
    });
    it('converts what it can and keeps the old amount in the notes otherwise', () => {
        expect(sql).toContain('COALESCE(round(s.quantity_needed * public.stock_unit_ratio(s.unit, NEW.quantity_unit), 3), 1)');
        expect(sql).toContain("'Was ' || trim_scale(s.quantity_needed) || ' ' || s.unit");
    });
});
