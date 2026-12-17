import { supabase } from '../lib/supabase';
import { resultQuantity, StockChange } from '../utils/voiceStock';

/**
 * Saves reviewed stock changes; only quantities are written to existing items.
 * Returns the keys that were saved, so failed ones can stay on screen.
 */
export async function saveStockChanges(changes: StockChange[], businessId: string): Promise<string[]> {
    const ids = changes.flatMap(c => (c.itemId ? [c.itemId] : []));
    const { data: rows, error } = await supabase
        .from('inventory_items')
        .select('id, quantity_value')
        .eq('business_id', businessId)
        .in('id', ids);
    if (error) throw error;
    // "+2" must build on today's stock, not on what was loaded when the page opened.
    const latest = new Map((rows ?? []).map(r => [String(r.id), Number(r.quantity_value)]));

    const results = await Promise.all(changes.map(async change => {
        const quantity = resultQuantity({ ...change, current: latest.get(change.itemId ?? '') ?? change.current });
        if (quantity === null) return null;

        const { data, error: saveError } = change.itemId
            ? await supabase
                .from('inventory_items')
                .update({ quantity_value: quantity })
                .eq('id', change.itemId)
                .eq('business_id', businessId)
                .select('id')
            : await supabase
                .from('inventory_items')
                .insert({
                    business_id: businessId,
                    name: change.name,
                    canonical_name: change.name,
                    quantity_value: quantity,
                    quantity_unit: change.unit,
                    unit_cost: 0,
                    added_date: new Date().toISOString().split('T')[0],
                })
                .select('id');
        // No row back = the item was deleted meanwhile, or access was refused.
        if (saveError || !data?.length) {
            console.error('Saving stock change failed:', change.name, saveError);
            return null;
        }
        return change.key;
    }));
    return results.filter((key): key is string => key !== null);
}
