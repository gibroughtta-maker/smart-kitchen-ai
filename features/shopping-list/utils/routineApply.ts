/**
 * Plans which routine-list items get added to the shopping list.
 *
 * - Each item is linked to the store's inventory item with the same name (trimmed,
 *   case-insensitive), so marking it purchased restocks inventory (DB trigger, same unit only).
 *   A name shared by several inventory items is ambiguous and stays unlinked.
 * - Items already pending (same linked inventory item, or same name) are skipped, and so are
 *   repeats inside the routine list itself.
 */

export interface RoutineItemInput {
    item_name: string;
}

export interface PendingShoppingRow {
    item_name: string;
    inventory_item_id: string | null;
}

export interface InventoryNameRow {
    id: string;
    name: string;
}

export interface PlannedRoutineItem<T extends RoutineItemInput> {
    item: T;
    inventoryItemId: string | null;
}

const normalize = (value: string | null | undefined) => (value ?? '').trim().toLowerCase();

export function planRoutineApply<T extends RoutineItemInput>(
    items: T[],
    pending: PendingShoppingRow[],
    inventory: InventoryNameRow[],
): { toAdd: PlannedRoutineItem<T>[]; skipped: number } {
    const inventoryByName = new Map<string, string | null>();
    for (const row of inventory) {
        const key = normalize(row.name);
        if (!key) continue;
        // null marks a name used by more than one inventory item
        inventoryByName.set(key, inventoryByName.has(key) ? null : row.id);
    }

    const pendingNames = new Set(pending.map(row => normalize(row.item_name)));
    const pendingIds = new Set(pending.map(row => row.inventory_item_id).filter((id): id is string => !!id));

    const toAdd: PlannedRoutineItem<T>[] = [];
    let skipped = 0;
    for (const item of items) {
        const name = normalize(item.item_name);
        const inventoryItemId = inventoryByName.get(name) ?? null;
        if (!name || pendingNames.has(name) || (inventoryItemId && pendingIds.has(inventoryItemId))) {
            skipped++;
            continue;
        }
        pendingNames.add(name);
        if (inventoryItemId) pendingIds.add(inventoryItemId);
        toAdd.push({ item, inventoryItemId });
    }
    return { toAdd, skipped };
}
