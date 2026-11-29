import { describe, it, expect } from 'vitest';
import { planRoutineApply } from '../../features/shopping-list/utils/routineApply';

describe('planRoutineApply', () => {
    const inventory = [
        { id: 'inv-rice', name: 'Rice' },
        { id: 'inv-oil-a', name: 'Oil' },
        { id: 'inv-oil-b', name: ' oil ' },
    ];

    it('links by name, skips pending and in-list repeats, leaves ambiguous names unlinked', () => {
        const items = [
            { item_name: ' rice ' },  // linked to inventory
            { item_name: 'Oil' },     // two inventory items share the name -> unlinked
            { item_name: 'Eggs' },    // already pending by name
            { item_name: 'Salt' },    // not in inventory -> unlinked
            { item_name: 'SALT' },    // repeat inside the routine list
            { item_name: '   ' },     // blank
        ];
        const pending = [{ item_name: 'eggs', inventory_item_id: null }];

        const { toAdd, skipped } = planRoutineApply(items, pending, inventory);

        expect(toAdd.map(p => [p.item.item_name, p.inventoryItemId])).toEqual([
            [' rice ', 'inv-rice'],
            ['Oil', null],
            ['Salt', null],
        ]);
        expect(skipped).toBe(3);
    });

    it('skips an item whose inventory item is already pending under another name', () => {
        const pending = [{ item_name: 'Jasmine rice 5kg', inventory_item_id: 'inv-rice' }];
        const { toAdd, skipped } = planRoutineApply([{ item_name: 'Rice' }], pending, inventory);
        expect(toAdd).toEqual([]);
        expect(skipped).toBe(1);
    });
});
