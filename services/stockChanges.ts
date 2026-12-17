import { supabase } from '../lib/supabase';
import { convertQuantity, normalizeUnit } from '../utils/stockUnits';
import { resultQuantity, StockChange } from '../utils/voiceStock';

interface StockRow {
    id: string;
    quantity_value: number;
    quantity_unit: string | null;
    unit_cost: number | null;
    min_stock_level: number | null;
    location: string | null;
}

/** The columns to write for one existing item, or null when the total can't be worked out. */
export function stockUpdate(change: StockChange, row: StockRow) {
    const update = quantityUpdate(change, row);
    // A place that was said (or picked) moves the item; nothing said keeps it where it is.
    const moved = change.location.trim() && change.location.trim() !== (row.location ?? '').trim();
    return update && moved ? { ...update, location: change.location.trim() } : update;
}

function quantityUpdate(change: StockChange, row: StockRow) {
    const rowUnit = row.quantity_unit || 'pcs';
    // "+2" must build on today's stock, not on what was loaded when the page opened.
    const current = convertQuantity(Number(row.quantity_value), rowUnit, change.unit);
    if (change.mode === 'delta' && current === null) return null;
    const quantity = resultQuantity({ ...change, current: current ?? 0 });
    if (quantity === null) return null;
    if (normalizeUnit(rowUnit) === normalizeUnit(change.unit)) return { quantity_value: quantity };

    const inRowUnit = convertQuantity(quantity, change.unit, rowUnit);
    // The price is per stocked unit and staff can't change it, so a priced item stays in its unit.
    if (inRowUnit !== null && Number(row.unit_cost) > 0) return { quantity_value: inRowUnit };
    return {
        quantity_value: quantity,
        quantity_unit: change.unit,
        // 500 g -> 0.5 kg; a minimum in g says nothing about boxes, so it is cleared.
        min_stock_level: row.min_stock_level === null ? null : convertQuantity(Number(row.min_stock_level), rowUnit, change.unit),
    };
}

/**
 * Saves reviewed stock changes: quantity, unit and place only, never name or price.
 * Returns what was saved, so failed changes can stay on screen.
 */
export async function saveStockChanges(changes: StockChange[], businessId: string): Promise<{ key: string; quantity: number }[]> {
    const ids = changes.flatMap(c => (c.itemId ? [c.itemId] : []));
    const { data: rows, error } = await supabase
        .from('inventory_items')
        .select('id, quantity_value, quantity_unit, unit_cost, min_stock_level, location')
        .eq('business_id', businessId)
        .in('id', ids);
    if (error) throw error;
    const latest = new Map((rows ?? []).map((r: StockRow) => [r.id, r]));

    const saveOne = async (change: StockChange): Promise<{ key: string; quantity: number }[]> => {
        if (!change.itemId) {
            const quantity = resultQuantity(change);
            if (quantity === null) return [];
            const { error: insertError } = await supabase
                .from('inventory_items')
                .insert({
                    business_id: businessId,
                    name: change.name,
                    canonical_name: change.name,
                    quantity_value: quantity,
                    quantity_unit: change.unit,
                    location: change.location.trim() || null,
                    category: change.category.trim() || null,
                    unit_cost: 0,
                    added_date: new Date().toISOString().split('T')[0],
                });
            if (insertError) console.error('Adding item failed:', change.name, insertError);
            return insertError ? [] : [{ key: change.key, quantity }];
        }

        const row = latest.get(change.itemId);
        const update = row ? stockUpdate(change, row) : null;
        if (!update) return [];
        const { data, error: updateError } = await supabase
            .from('inventory_items')
            .update(update)
            .eq('id', change.itemId)
            .eq('business_id', businessId)
            .select('id');
        // No row back = the item was deleted meanwhile, or access was refused.
        if (updateError || !data?.length) {
            console.error('Saving stock change failed:', change.name, updateError);
            return [];
        }
        return [{ key: change.key, quantity: update.quantity_value }];
    };
    return (await Promise.all(changes.map(saveOne))).flat();
}
