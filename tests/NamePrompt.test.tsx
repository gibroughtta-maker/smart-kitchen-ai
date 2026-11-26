import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const updateUser = vi.fn();
let currentUser: { id: string; user_metadata: Record<string, unknown> } | null = null;

vi.mock('../lib/supabase', () => ({ supabase: { auth: { updateUser: (a: unknown) => updateUser(a) } } }));
vi.mock('../lib/AuthContext', () => ({ useAuthContext: () => ({ user: currentUser }) }));

import { NamePrompt } from '../components/NamePrompt';
import ShoppingListItemRow from '../features/shopping-list/components/ShoppingListItem';

describe('NamePrompt', () => {
    beforeEach(() => {
        updateUser.mockReset();
        updateUser.mockResolvedValue({ error: null });
    });

    it('is hidden when the user already has a name', () => {
        currentUser = { id: 'u1', user_metadata: { full_name: 'Amy' } };
        const { container } = render(<NamePrompt />);
        expect(container).toBeEmptyDOMElement();
    });

    it('asks users without a name and saves the trimmed name', async () => {
        currentUser = { id: 'u1', user_metadata: { full_name: '   ' } };
        render(<NamePrompt />);

        fireEvent.click(screen.getByRole('button', { name: 'Save' }));
        expect(screen.getByText('Please enter your name')).toBeInTheDocument();
        expect(updateUser).not.toHaveBeenCalled();

        fireEvent.change(screen.getByPlaceholderText('Your name'), { target: { value: '  Amy Chen ' } });
        fireEvent.click(screen.getByRole('button', { name: 'Save' }));
        await waitFor(() => expect(updateUser).toHaveBeenCalledWith({ data: { full_name: 'Amy Chen' } }));
    });
});

describe('Shopping item names', () => {
    it('shows who added a pending item', () => {
        const at = new Date(2026, 10, 26, 9, 7).toISOString();
        render(
            <ShoppingListItemRow
                nameOf={() => 'Ben'}
                item={{
                    id: 'i1', business_id: 'b1', inventory_item_id: null, item_name: 'Onions', category: null,
                    quantity_needed: 2, unit: 'kg', estimated_cost: null, reason: 'manual', priority: 'normal',
                    status: 'pending', created_by: 'u2', updated_by: null, created_at: at, updated_at: at,
                    purchased_at: null, notes: null,
                }}
            />
        );
        expect(screen.getByText('Added by Ben · 09:07')).toBeInTheDocument();
    });
});
