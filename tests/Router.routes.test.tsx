import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Outlet, useLocation } from 'react-router-dom';
import { AppRoutes } from '../AppRoutes';

vi.mock('../pages/LoginPage', () => ({
    LoginPage: () => <div data-testid="login-page" />,
}));
vi.mock('../pages/PrepListPage', () => ({
    PrepListPage: () => <div data-testid="page">prep</div>,
}));
vi.mock('../pages/DashboardPage', () => ({
    DashboardPage: () => <div data-testid="page">dashboard</div>,
}));
vi.mock('../pages/InventoryPage', () => ({
    InventoryPage: () => <div data-testid="page">inventory</div>,
}));

vi.mock('../App', () => ({
    default: function AppShell() {
        const location = useLocation();
        return (
            <>
                <div data-testid="path">{location.pathname}</div>
                <Outlet />
            </>
        );
    },
}));

const renderAt = (path: string) =>
    render(
        <MemoryRouter initialEntries={[path]}>
            <AppRoutes />
        </MemoryRouter>
    );

describe('Routing', () => {
    it.each(['/', '/unknown/route'])('sends %s to /shopping-list', (path) => {
        renderAt(path);
        expect(screen.getByTestId('path')).toHaveTextContent(/^\/shopping-list$/);
    });

    it.each([
        ['/prep', 'prep'],
        ['/dashboard', 'dashboard'],
        ['/inventory', 'inventory'],
        ['/chef', 'dashboard'],
        ['/operations', 'dashboard'],
    ])('renders %s', (path, page) => {
        renderAt(path);
        expect(screen.getByTestId('path')).toHaveTextContent(new RegExp(`^${path}$`));
        expect(screen.getByTestId('page')).toHaveTextContent(page);
    });
});
