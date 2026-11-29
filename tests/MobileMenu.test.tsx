import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

vi.mock('../hooks/useTheme', () => ({ useTheme: () => ({ theme: 'light', toggleTheme: vi.fn() }) }));

import MobileNav from '../components/MobileNav';
import { DesktopSidebar } from '../components/layout/DesktopSidebar';
import { ViewState, User } from '../types';

const user: User = { id: 'u1', name: 'Amy', email: 'a@example.com', role: 'Manager', ownedBusinessIds: [] };

describe('Mobile navigation', () => {
    it('bottom bar shows only Shop, Prep and Items', () => {
        render(<MobileNav view={ViewState.SHOPPING} setView={vi.fn()} />);
        expect(screen.getAllByRole('button').map(b => b.textContent)).toEqual(['Shop', 'Prep', 'Items']);
    });

    it('drawer navigates and closes when an entry is tapped', () => {
        const setView = vi.fn();
        const onCloseMobile = vi.fn();
        const { container } = render(
            <DesktopSidebar
                user={user}
                view={ViewState.SHOPPING}
                setView={setView}
                activeBusiness={null}
                accessibleBusinesses={[]}
                currentBusinessId={null}
                isBusinessDropdownOpen={false}
                setIsBusinessDropdownOpen={vi.fn()}
                staffMemberships={[]}
                onSwitchBusiness={vi.fn()}
                onLogout={vi.fn()}
                mobileOpen
                onCloseMobile={onCloseMobile}
            />
        );

        expect(container.querySelector('aside')?.className).toMatch(/(^|\s)flex(\s|$)/);
        // Module order follows the bottom bar first; only the current view is marked active
        const modules = screen.getAllByRole('button')
            .map(b => b.textContent)
            .filter(t => ['Shopping List', 'Prep List', 'Inventory', 'Overview', 'AI Chef', 'Store Ops'].includes(t ?? ''));
        expect(modules).toEqual(['Shopping List', 'Prep List', 'Inventory', 'Overview', 'AI Chef', 'Store Ops']);
        expect(screen.getByRole('button', { name: 'Shopping List' })).toHaveAttribute('aria-current', 'page');
        expect(screen.getByRole('button', { name: 'Overview' })).not.toHaveAttribute('aria-current');
        fireEvent.click(screen.getByRole('button', { name: /store ops/i }));
        expect(setView).toHaveBeenCalledWith(ViewState.RESTAURANT);
        expect(onCloseMobile).toHaveBeenCalledTimes(1);

        // Tapping the backdrop closes too
        fireEvent.click(container.querySelector('div[aria-hidden="true"]')!);
        expect(onCloseMobile).toHaveBeenCalledTimes(2);
    });

    it('drawer is hidden on mobile when closed', () => {
        const { container } = render(
            <DesktopSidebar
                user={user}
                view={ViewState.SHOPPING}
                setView={vi.fn()}
                activeBusiness={null}
                accessibleBusinesses={[]}
                currentBusinessId={null}
                isBusinessDropdownOpen={false}
                setIsBusinessDropdownOpen={vi.fn()}
                staffMemberships={[]}
                onSwitchBusiness={vi.fn()}
                onLogout={vi.fn()}
            />
        );
        expect(container.querySelector('aside')?.className).toMatch(/^hidden md:flex/);
        expect(container.querySelector('div[aria-hidden="true"]')).toBeNull();
    });
});
