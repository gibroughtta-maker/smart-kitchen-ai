import { describe, expect, it, vi } from 'vitest';

vi.mock('../lib/supabase', () => ({ supabase: {} }));
import { inUse } from '../pages/InventoryPage';

describe('inUse', () => {
    it("lists a store's places once each, keeping the first spelling", () => {
        expect(inUse(['shelf', 'Freezer', '', undefined, 'freezer ', 'Shelf'])).toEqual(['Freezer', 'shelf']);
    });
    it('falls back to defaults for an empty store', () => {
        expect(inUse([], [], ['Fridge'])).toEqual(['Fridge']);
    });
});
