import { describe, it, expect } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { resolveParLevel } from '../features/shopping-list/utils/generateShoppingList';
import { predictReorderQuantity } from '../features/shopping-list/utils/predictQuantity';

describe('resolveParLevel', () => {
    it("prefers the item's own min stock level", () => {
        expect(resolveParLevel(5, 'kg', { par_level: 20, default_unit: 'kg' })).toBe(5);
    });

    it('falls back to the Kitchen Wiki par level when units match', () => {
        expect(resolveParLevel(null, 'KG', { par_level: 20, default_unit: 'kg' })).toBe(20);
        expect(resolveParLevel(0, 'pcs', { par_level: 3, default_unit: null })).toBe(3);
    });

    it('ignores a Wiki par level in a different unit, or no threshold at all', () => {
        expect(resolveParLevel(undefined, 'pcs', { par_level: 20, default_unit: 'kg' })).toBe(0);
        expect(resolveParLevel(undefined, 'kg', undefined)).toBe(0);
    });
});

/** Minimal stand-in for the supabase query chain used by predictReorderQuantity. */
function fakeHistory(rows: Array<{ quantity_needed: number; purchased_at: string }>): SupabaseClient {
    const chain = {
        select: () => chain, eq: () => chain, ilike: () => chain, gte: () => chain, order: () => chain,
        limit: () => Promise.resolve({ data: rows, error: null }),
    };
    return { from: () => chain } as unknown as SupabaseClient;
}

describe('predictReorderQuantity', () => {
    it('suggests the last amount again when bought only once (was ~7.7x too high)', async () => {
        const qty = await predictReorderQuantity(fakeHistory([{ quantity_needed: 4, purchased_at: '2026-11-01T10:00:00Z' }]), 'b1', 'Rice', 'kg');
        expect(qty).toBe(4);
    });

    it('uses n-1 intervals: 2 kg every 7 days -> one week is ~2 kg (+10%)', async () => {
        const qty = await predictReorderQuantity(fakeHistory([
            { quantity_needed: 2, purchased_at: '2026-11-15T10:00:00Z' },
            { quantity_needed: 2, purchased_at: '2026-11-08T10:00:00Z' },
            { quantity_needed: 2, purchased_at: '2026-11-01T10:00:00Z' },
        ]), 'b1', 'Rice', 'kg');
        expect(qty).toBe(3); // 2.2 rounded up
    });
});
