import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

const useShoppingList = vi.fn();

vi.mock('../features/shopping-list/hooks/useShoppingList', () => ({
    useShoppingList: (opts: unknown) => useShoppingList(opts),
}));
vi.mock('../features/shopping-list/hooks/useShoppingListMutations', () => ({
    useShoppingListMutations: () => ({
        addItem: vi.fn(), updateItem: vi.fn(), deleteItem: vi.fn(),
        markAsPurchased: vi.fn(), markAsCancelled: vi.fn(), markAsPending: vi.fn(),
    }),
}));
vi.mock('../hooks/useMemberNames', () => ({ useMemberNames: () => () => 'Amy' }));
vi.mock('../lib/AuthContext', () => ({ useAuthContext: () => ({ user: { id: 'u1' } }) }));
vi.mock('../features/shopping-list/components/AddItemModal', () => ({ default: () => null }));
vi.mock('../features/shopping-list/components/ExportButton', () => ({ default: () => null }));
vi.mock('../features/shopping-list/components/AutoGenerateButton', () => ({ default: () => null }));
vi.mock('../features/shopping-list/components/RoutineListView', () => ({ default: () => null }));

import ShoppingListView from '../features/shopping-list/components/ShoppingListView';

const item = (id: string, name: string, status: string, purchasedAt: string | null) => ({
    id, business_id: 'b1', inventory_item_id: null, item_name: name, category: null,
    quantity_needed: 1, unit: 'kg', estimated_cost: null, reason: 'manual', priority: 'normal',
    status, created_by: 'u1', updated_by: 'u1', purchased_by: 'u1',
    created_at: '2026-11-20T09:00:00Z', updated_at: '2026-11-20T09:00:00Z',
    purchased_at: purchasedAt, notes: null, supplier: null,
});

const lastPage = () => (useShoppingList.mock.calls.at(-1)?.[0] as { page: number }).page;

describe('ShoppingListView', () => {
    beforeEach(() => useShoppingList.mockReset());

    it('paginates when there are more than 20 items', () => {
        useShoppingList.mockReturnValue({
            items: [item('1', 'Onions', 'pending', null)],
            loading: false, error: null, refetch: vi.fn(), totalCount: 45,
        });
        render(<ShoppingListView businessId="b1" />);

        expect(screen.getByText('Page 1 of 3')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: /prev/i })).toBeDisabled();
        fireEvent.click(screen.getByRole('button', { name: /next/i }));
        expect(lastPage()).toBe(2);
        expect(screen.getByText('Page 2 of 3')).toBeInTheDocument();
    });

    it('hides the pager when everything fits on one page', () => {
        useShoppingList.mockReturnValue({
            items: [item('1', 'Onions', 'pending', null)],
            loading: false, error: null, refetch: vi.fn(), totalCount: 1,
        });
        render(<ShoppingListView businessId="b1" />);
        expect(screen.queryByText(/Page 1 of/)).not.toBeInTheDocument();
    });

    it('collapses purchased day groups until tapped', () => {
        useShoppingList.mockImplementation((opts?: { filters: { tab: string } }) => {
            const purchased = opts?.filters.tab === 'purchased';
            return {
                items: purchased ? [item('2', 'Rice', 'purchased', '2026-11-25T14:05:00Z')] : [],
                loading: false, error: null, refetch: vi.fn(), totalCount: purchased ? 1 : 0,
            };
        });
        render(<ShoppingListView businessId="b1" />);

        fireEvent.click(screen.getByRole('button', { name: /^purchased$/i }));
        expect(screen.queryByText('Rice')).not.toBeInTheDocument();

        const dayHeader = screen.getByRole('button', { expanded: false });
        fireEvent.click(dayHeader);
        expect(screen.getByText('Rice')).toBeInTheDocument();
        expect(screen.getByText(/✓ Amy/)).toBeInTheDocument();
    });
});
