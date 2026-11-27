import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { ReactNode } from 'react';

// Use vi.hoisted to share mocks
const { mockFrom, mockSelect, mockEq, mockUseAuth } = vi.hoisted(() => {
    const mockEq = vi.fn();
    const mockSelect = vi.fn(() => ({ eq: mockEq }));
    // Proper signature for mockFrom
    const mockFrom = vi.fn((_table?: any) => ({ select: mockSelect }));
    const mockUseAuth = vi.fn();
    return { mockFrom, mockSelect, mockEq, mockUseAuth };
});

// Mock AuthContext
vi.mock('../../lib/AuthContext', () => ({
    useAuthContext: mockUseAuth,
}));

// Mock Supabase
vi.mock('../../lib/supabase', () => ({
    supabase: {
        from: mockFrom,
    },
}));

// Import AFTER mocks
import { BusinessProvider, useBusiness } from '../../lib/BusinessContext';

describe('BusinessContext', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        // Default mock returns
        mockEq.mockResolvedValue({ data: [], error: null });
        mockSelect.mockReturnValue({ eq: mockEq });
        mockFrom.mockReturnValue({ select: mockSelect });

        // Default Auth: Manager
        mockUseAuth.mockReturnValue({
            user: {
                id: 'user-123',
                email: 'test@example.com',
                user_metadata: { role: 'Manager' }
            },
            loading: false
        });
    });

    it('should load businesses for manager', async () => {
        // Mock Manager Business List
        const mockBusinesses = [
            { id: 'biz-1', name: 'Cloud Cafe', owner_id: 'user-123', join_code: 'CODE' },
            { id: 'biz-2', name: 'Test Biz', owner_id: 'user-123', join_code: 'CODE2' }
        ];

        // Setup Supabase Return for 'businesses' table
        mockFrom.mockImplementation((table) => {
            if (table === 'businesses') {
                return { select: () => ({ eq: () => Promise.resolve({ data: mockBusinesses, error: null }) }) };
            }
            if (table === 'business_members') {
                const builder: any = {
                    select: () => builder,
                    eq: () => builder,
                    then: (resolve: any) => resolve({ data: [], error: null }),
                };
                return builder;
            }
            return { select: () => ({ eq: () => Promise.resolve({ data: [], error: null }) }) };
        });

        // Wrapper
        const wrapper = ({ children }: { children: ReactNode }) => (
            <BusinessProvider>{children}</BusinessProvider>
        );

        // Render Hook
        const { result } = renderHook(() => useBusiness(), { wrapper });

        // Assert initial loading state (might be too fast to catch true, but let's see)
        // await waitFor(() => expect(result.current.loading).toBe(true)); 

        // Wait for data load
        await waitFor(() => {
            expect(result.current.businesses).toHaveLength(2);
        });

        // All stores are visible; with more than one, none is auto-selected (Master View)
        expect(result.current.businesses.map(b => b.name)).toEqual(['Cloud Cafe', 'Test Biz']);
        expect(result.current.businesses[0].accessRole).toBe('Manager');
        expect(result.current.currentBusinessId).toBeNull();
        expect(result.current.isMasterView).toBe(true);
    });

    it('opens the store directly when there is only one', async () => {
        mockFrom.mockImplementation((table) => {
            if (table === 'businesses') {
                return { select: () => ({ eq: () => Promise.resolve({ data: [{ id: 'biz-9', name: 'Solo', owner_id: 'user-123', join_code: 'C' }], error: null }) }) };
            }
            const builder: any = { select: () => builder, eq: () => builder, then: (resolve: any) => resolve({ data: [], error: null }) };
            return builder;
        });
        const wrapper = ({ children }: { children: ReactNode }) => <BusinessProvider>{children}</BusinessProvider>;
        const { result } = renderHook(() => useBusiness(), { wrapper });
        await waitFor(() => expect(result.current.currentBusinessId).toBe('biz-9'));
    });
});
