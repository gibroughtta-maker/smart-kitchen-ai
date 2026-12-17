import React, { useState } from 'react';
import { supabase } from '../lib/supabase';
import { useBusiness } from '../lib/BusinessContext';
import { useInventoryContext } from '../lib/InventoryContext';
import { useAuthContext } from '../lib/AuthContext';
import { InventoryView } from '../features/inventory/InventoryView';
import { VoiceStockPanel } from '../features/inventory/VoiceStockPanel';
import EditItemModal from '../components/EditItemModal';
import WastageModal from '../components/WastageModal';
import { InventoryItem } from '../types';
import { toISODate } from '../utils/dateUtils';
import { recordWastage } from '../services/wastageService';

const DEFAULT_CATEGORIES = ['Produce', 'Dairy', 'Meat', 'Pantry'];
const DEFAULT_LOCATIONS = ['Fridge', 'Freezer', 'Pantry'];

/** Distinct non-blank names (first spelling wins), sorted; `fallback` when there are none. */
export function inUse(used: (string | undefined)[], saved: string[] = [], fallback: string[] = []): string[] {
    const byKey = new Map<string, string>();
    [...saved, ...used].forEach(v => {
        const name = v?.trim();
        if (name && !byKey.has(name.toLowerCase())) byKey.set(name.toLowerCase(), name);
    });
    return byKey.size ? [...byKey.values()].sort((a, b) => a.localeCompare(b)) : fallback;
}

export const InventoryPage = () => {
    const { activeBusiness, isMasterView } = useBusiness();
    const inventoryCtx = useInventoryContext();
    const { user } = useAuthContext();
    // Delete and price changes are manager-only (DB enforces the same, migration 017).
    const isStoreManager = isMasterView || activeBusiness?.accessRole === 'Manager';

    // Reload whenever the page opens: purchases on the shopping list restock items in the DB (migration 017).
    const { loadInventory } = inventoryCtx;
    React.useEffect(() => {
        if (activeBusiness?.id) loadInventory(activeBusiness.id);
    }, [activeBusiness?.id, loadInventory]);

    // Local State
    const [inventorySearchQuery, setInventorySearchQuery] = useState('');
    const [isEditModalOpen, setIsEditModalOpen] = useState(false);
    const [editingItem, setEditingItem] = useState<InventoryItem | null>(null);
    const [wastageItem, setWastageItem] = useState<InventoryItem | null>(null);
    const [isVoiceOpen, setIsVoiceOpen] = useState(false);

    // Derived State
    const filteredInventory = React.useMemo(() => {
        let items = inventoryCtx.inventory;
        if (activeBusiness) {
            items = items.filter(i => i.businessId === activeBusiness.id);
        }
        if (inventorySearchQuery) {
            const q = inventorySearchQuery.toLowerCase();
            items = items.filter(i => i.name.toLowerCase().includes(q) || i.category?.toLowerCase().includes(q));
        }
        return items;
    }, [inventoryCtx.inventory, activeBusiness, inventorySearchQuery]);

    // Places and categories in use at this store (stores have no saved lists); defaults until it has items.
    const storeItems = React.useMemo(
        () => inventoryCtx.inventory.filter(i => i.businessId === activeBusiness?.id),
        [inventoryCtx.inventory, activeBusiness?.id],
    );
    const derivedCategories = React.useMemo(
        () => inUse(storeItems.map(i => i.category), activeBusiness?.customCategories, DEFAULT_CATEGORIES),
        [storeItems, activeBusiness?.customCategories],
    );
    const derivedLocations = React.useMemo(
        () => inUse(storeItems.map(i => i.location), activeBusiness?.customLocations, DEFAULT_LOCATIONS),
        [storeItems, activeBusiness?.customLocations],
    );

    // Handlers
    const handleSaveItem = async (item: InventoryItem) => {
        if (!activeBusiness?.id) return;

        try {
            // Logic moved from App.tsx
            const payload: any = {
                business_id: activeBusiness.id,
                name: item.name,
                canonical_name: item.name,
                category: item.category || null,
                location: item.location || null,
                quantity_value: Number(item.quantityValue || 0),
                quantity_unit: item.quantityUnit || 'pcs',
                unit_cost: Number(item.unitCost || 0),
                expiry_date: toISODate(item.expiryDate),
                added_date: toISODate(item.addedDate) || new Date().toISOString().split('T')[0],
                min_stock_level: item.minStockLevel ?? null,
            };

            if (editingItem) {
                const { error } = await supabase
                    .from('inventory_items')
                    .update(payload)
                    .eq('id', editingItem.id)
                    .eq('business_id', activeBusiness.id);
                if (error) throw error;
            } else {
                const { data, error } = await supabase
                    .from('inventory_items')
                    .insert(payload)
                    .select('*')
                    .single();
                if (error) throw error;
                // Assuming payload response updates local list via Context refresh or manual?
                // Context automatically listens? 
                // Phase 1 Context: uses loadInventory() manually? 
                // Let's call inventoryCtx.addItems if needed, or refresh.
            }

            await inventoryCtx.loadInventory(activeBusiness.id);
            setIsEditModalOpen(false);
            setEditingItem(null);

        } catch (err: any) {
            console.error('Save item failed:', err);
            alert(err.message);
        }
    };

    const handleDeleteInventoryItem = async (id: string) => {
        if (!activeBusiness?.id) return;
        const name = inventoryCtx.inventory.find(i => i.id === id)?.name ?? 'this item';
        if (!window.confirm(`Delete ${name}?`)) return;
        const success = await inventoryCtx.deleteItem(id, activeBusiness.id);
        if (!success) alert('Delete failed');
    };

    return (
        <div className="h-full">
            <InventoryView
                isMasterView={isMasterView}
                activeBusiness={activeBusiness}
                inventorySearchQuery={inventorySearchQuery}
                setInventorySearchQuery={setInventorySearchQuery}
                filteredInventory={filteredInventory}
                onDeleteInventoryItem={isStoreManager ? handleDeleteInventoryItem : undefined}
                onEditInventoryItem={it => {
                    setEditingItem(it);
                    setIsEditModalOpen(true);
                }}
                onAddItem={() => {
                    setEditingItem(null);
                    setIsEditModalOpen(true);
                }}
                onChangeQuantity={inventoryCtx.changeQuantity}
                onOpenVoice={() => setIsVoiceOpen(true)}
                onWastage={setWastageItem}
            />

            {isVoiceOpen && activeBusiness && (
                <VoiceStockPanel
                    businessId={activeBusiness.id}
                    inventory={storeItems}
                    places={{ locations: derivedLocations, categories: derivedCategories }}
                    onClose={() => setIsVoiceOpen(false)}
                    onSaved={() => loadInventory(activeBusiness.id)}
                />
            )}

            <EditItemModal
                canEditPrice={isStoreManager}
                isOpen={isEditModalOpen}
                onClose={() => setIsEditModalOpen(false)}
                onSave={handleSaveItem}
                item={editingItem}
                categories={derivedCategories}
                locations={derivedLocations}
            />

            <WastageModal
                item={wastageItem}
                onClose={() => setWastageItem(null)}
                // Re-implement onConfirm logic
                onConfirm={async (data) => {
                    if (!activeBusiness?.id || !wastageItem) return;
                    const result = await recordWastage({
                        businessId: activeBusiness.id,
                        inventoryItemId: data.itemId,
                        itemName: wastageItem.name,
                        quantity: data.quantity,
                        unit: wastageItem.quantityUnit || 'pcs',
                        unitCost: wastageItem.unitCost || 0,
                        reason: data.reason,
                        notes: data.notes,
                        expiryDate: wastageItem.expiryDate,
                        category: wastageItem.category,
                        userId: user?.id || ''
                    });
                    if (result.success) {
                        await inventoryCtx.loadInventory(activeBusiness.id);
                        setWastageItem(null);
                    } else {
                        alert(result.error);
                    }
                }}
            />
        </div>
    );
};
