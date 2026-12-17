import { describe, expect, it } from 'vitest';
import { InventoryItem } from '../types';
import {
    buildStockSpeechPrompt, knownName, mentionsQuantity, mergeUpdates, parseSpokenUpdates, resultQuantity, SpokenUpdate,
} from '../utils/voiceStock';
import { convertQuantity, normalizeUnit, quantityStep } from '../utils/stockUnits';

const item = (id: string, name: string, quantityValue: number, quantityUnit: string): InventoryItem => ({
    id, name, quantityValue, quantityUnit, businessId: 'b', quantity: '', category: '', location: 'Fridge', expiryDate: '', addedDate: '',
});
const inventory = [item('1', 'pistachio', 400, 'g'), item('2', 'Mayo', 10, 'L'), item('3', 'Tomatoes', 6, 'pcs')];
const say = (name: string, action: SpokenUpdate['action'], value: number, unit = '', location = '', category = ''): SpokenUpdate =>
    ({ item: name, action, value, unit, location, category });
const places = { locations: ['Fridge', 'Freezer', 'Dry store'], categories: ['Produce', 'Dairy'] };
const merge = (...updates: SpokenUpdate[]) => mergeUpdates([], updates, inventory, places);

describe('units', () => {
    it('normalises spoken units', () => {
        expect(['Litres', 'kilos', 'grams', 'boxes', 'bags', 'pieces', 'L'].map(normalizeUnit)).toEqual(['L', 'kg', 'g', 'box', 'bag', 'pcs', 'L']);
    });
    it('converts only compatible units', () => {
        expect(convertQuantity(2, 'kilos', 'g')).toBe(2000);
        expect(convertQuantity(500, 'ml', 'L')).toBe(0.5);
        expect(convertQuantity(1, 'dozen', 'pcs')).toBe(12);
        expect(convertQuantity(2, 'box', 'g')).toBeNull();
    });
});

describe('quantityStep', () => {
    it('is bigger for grams than for pieces', () => {
        expect(['g', 'ml', 'kg', 'L', 'pcs', 'bottle'].map(quantityStep)).toEqual([100, 100, 0.5, 0.5, 1, 1]);
    });
});

describe('mergeUpdates', () => {
    it('matches items ignoring case and plurals, and adds in the stocked unit', () => {
        const [change] = merge(say('Pistachios', 'add', 2, 'kilos'));
        expect(change).toMatchObject({ itemId: '1', current: 400, amount: 2000, unit: 'g' });
        expect(merge(say('tomato', 'set', 3))[0].itemId).toBe('3');
    });
    it('adds and removes from current stock, never below zero', () => {
        expect(resultQuantity(merge(say('Mayo', 'add', 2, 'L'))[0])).toBe(12);
        expect(resultQuantity(merge(say('Mayo', 'remove', 3))[0])).toBe(7);
        expect(resultQuantity(merge(say('Mayo', 'remove', 30))[0])).toBe(0);
    });
    it('keeps a count in the unit it was spoken in', () => {
        expect(merge(say('pistachio', 'set', 2, 'kilos'))[0]).toMatchObject({ amount: 2, unit: 'kg', current: 400, currentUnit: 'g' });
        expect(merge(say('pistachio', 'set', 2, 'boxes'))[0]).toMatchObject({ amount: 2, unit: 'box' });
        expect(merge(say('tomatoes', 'set', 2, 'dozen'))[0]).toMatchObject({ amount: 24, unit: 'pcs' });
        expect(merge(say('pistachio', 'set', 0, 'box'))[0]).toMatchObject({ amount: 0, unit: 'g' });
    });
    it('asks for the total when boxes are added to grams', () => {
        expect(merge(say('pistachio', 'add', 2, 'box'))[0]).toMatchObject({ amount: null, said: '2 box', unit: 'g' });
    });
    it('continues in the unit of the pending change', () => {
        expect(merge(say('pistachio', 'set', 2, 'box'), say('pistachio', 'add', 1, 'box'))[0]).toMatchObject({ amount: 3, unit: 'box', currentUnit: 'g' });
        expect(merge(say('pistachio', 'set', 2, 'box'), say('pistachio', 'add', 1))[0]).toMatchObject({ amount: 3, unit: 'box' });
        expect(merge(say('pistachio', 'set', 2, 'kg'), say('pistachio', 'remove', 500, 'g'))[0]).toMatchObject({ amount: 1.5, unit: 'kg' });
        expect(merge(say('lemon', 'set', 2, 'bag'), say('lemon', 'add', 1))[0]).toMatchObject({ amount: 3, unit: 'bag' });
    });
    it('keeps an unknown total unknown when more is added', () => {
        expect(merge(say('pistachio', 'add', 2, 'box'), say('pistachio', 'add', 100, 'g'))[0]).toMatchObject({ amount: null, said: '2 box, 100 g' });
    });
    it('keeps one entry per item: a recount replaces, "more" accumulates', () => {
        const recount = merge(say('Mayo', 'set', 4), say('Mayo', 'set', 5));
        expect(recount).toHaveLength(1);
        expect(resultQuantity(recount[0])).toBe(5);
        expect(resultQuantity(merge(say('Mayo', 'set', 5), say('Mayo', 'add', 2))[0])).toBe(7);
        expect(resultQuantity(merge(say('Mayo', 'add', 1), say('Mayo', 'add', 2))[0])).toBe(13);
    });
    it('creates new items with a storable unit', () => {
        expect(merge(say('lemon', 'add', 6))[0]).toMatchObject({ itemId: null, name: 'lemon', unit: 'pcs', amount: 6 });
        expect(merge(say('bread roll', 'set', 2, 'dozen'))[0]).toMatchObject({ unit: 'pcs', amount: 24 });
        expect(merge(say('flour', 'set', 2, 'kg'), say('flour', 'add', 500, 'g'))[0]).toMatchObject({ unit: 'kg', amount: 2.5 });
    });
});

describe('places', () => {
    it("uses the store's spelling of a spoken place, or tidies a new one", () => {
        expect(knownName('the freezer', places.locations)).toBe('Freezer');
        expect(knownName('dry stores', places.locations)).toBe('Dry store');
        expect(knownName('top shelf', places.locations)).toBe('Top shelf');
        expect(knownName('', places.locations)).toBe('');
        expect(knownName('in the walk in', ['Walk-in'])).toBe('Walk-in');
        expect(knownName('freezer', ['Fridge'])).toBe('Freezer');
    });
    it('puts new items where they were said to go, with a category', () => {
        expect(merge(say('lemon', 'add', 6, '', 'the fridge', 'produce'))[0]).toMatchObject({ itemId: null, location: 'Fridge', category: 'Produce' });
        expect(merge(say('lemon', 'add', 6))[0]).toMatchObject({ location: '', category: '' });
    });
    it('moves an existing item only when a place is said, and remembers it', () => {
        expect(merge(say('Mayo', 'set', 3))[0]).toMatchObject({ location: 'Fridge', currentLocation: 'Fridge' });
        expect(merge(say('Mayo', 'set', 3, 'L', 'freezer'))[0]).toMatchObject({ location: 'Freezer', currentLocation: 'Fridge' });
        expect(merge(say('Mayo', 'set', 3, 'L', 'freezer'), say('Mayo', 'add', 1))[0]).toMatchObject({ location: 'Freezer', amount: 4 });
        expect(merge(say('Mayo', 'set', 3), say('Mayo', 'add', 1, '', 'dry store'))[0]).toMatchObject({ location: 'Dry store', amount: 4 });
    });
    it('gives the AI the places and categories', () => {
        const prompt = buildStockSpeechPrompt('x', ['Mayo'], places);
        expect(prompt).toContain('PLACES IN THIS KITCHEN: Fridge, Freezer, Dry store');
        expect(prompt).toContain('CATEGORIES: Produce, Dairy');
    });
});

describe('AI answer', () => {
    it('prefers the matched inventory name and drops invalid entries', () => {
        expect(parseSpokenUpdates(JSON.stringify([
            { said: 'mayonnaise', match: 'Mayo', action: 'set', value: 3, unit: 'L', location: 'none', category: 'none' },
            { said: 'lemon', match: '', action: 'add', value: 6, unit: 'none', location: 'Fridge', category: 'Produce' },
            { said: 'x', match: '', action: 'delete', value: 1, unit: '' },
            { said: 'y', match: '', action: 'set', value: -1, unit: '' },
        ]))).toEqual([
            { item: 'Mayo', action: 'set', value: 3, unit: 'L', location: '', category: '' },
            { item: 'lemon', action: 'add', value: 6, unit: '', location: 'Fridge', category: 'Produce' },
        ]);
    });
    it('accepts a single object and rejects non-JSON', () => {
        expect(parseSpokenUpdates('{"said":"egg","match":"","action":"set","value":2,"unit":"box"}')).toHaveLength(1);
        expect(() => parseSpokenUpdates('Sorry')).toThrow();
    });
    it('only sends speech that mentions an amount', () => {
        expect(['three litres of milk', 'out of eggs', '24 cans', 'half a bag'].every(mentionsQuantity)).toBe(true);
        expect(['milk', 'hang on', 'where is the lid'].some(mentionsQuantity)).toBe(false);
    });
});
