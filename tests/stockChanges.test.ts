import { describe, expect, it, vi } from 'vitest';
import { StockChange } from '../utils/voiceStock';

vi.mock('../lib/supabase', () => ({ supabase: {} }));
import { stockUpdate } from '../services/stockChanges';

const row = { id: '1', quantity_value: 400, quantity_unit: 'g', unit_cost: 0, min_stock_level: 500, location: 'Fridge' };
const change = (patch: Partial<StockChange>): StockChange => ({
    key: '1', itemId: '1', name: 'pistachio', location: '', currentLocation: 'Fridge', category: '', unit: 'g', current: 100, currentUnit: 'g', mode: 'set', amount: 1, said: '', ...patch,
});

describe('stockUpdate', () => {
    it('moves the item only to a place that was said', () => {
        expect(stockUpdate(change({ amount: 2, location: 'Freezer' }), row)).toEqual({ quantity_value: 2, location: 'Freezer' });
        expect(stockUpdate(change({ amount: 2, location: 'Fridge' }), row)).toEqual({ quantity_value: 2 });
        expect(stockUpdate(change({ amount: 2 }), row)).toEqual({ quantity_value: 2 });
    });
    it('adds to the latest stock, not the loaded one, and never goes below zero', () => {
        expect(stockUpdate(change({ mode: 'delta', amount: 100 }), row)).toEqual({ quantity_value: 500 });
        expect(stockUpdate(change({ mode: 'delta', amount: -900 }), row)).toEqual({ quantity_value: 0 });
    });
    it('switches the unit and converts the minimum', () => {
        expect(stockUpdate(change({ amount: 2, unit: 'kg' }), row)).toEqual({ quantity_value: 2, quantity_unit: 'kg', min_stock_level: 0.5 });
    });
    it('clears a minimum that means nothing in the new unit', () => {
        expect(stockUpdate(change({ amount: 2, unit: 'box' }), row)).toEqual({ quantity_value: 2, quantity_unit: 'box', min_stock_level: null });
    });
    it('keeps a priced item in its unit, so the price per unit stays right', () => {
        expect(stockUpdate(change({ amount: 2, unit: 'kg' }), { ...row, unit_cost: 0.02 })).toEqual({ quantity_value: 2000 });
    });
    it('refuses to add boxes to grams', () => {
        expect(stockUpdate(change({ mode: 'delta', amount: 2, unit: 'box' }), row)).toBeNull();
    });
});
