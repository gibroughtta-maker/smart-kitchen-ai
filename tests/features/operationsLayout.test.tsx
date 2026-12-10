import React from 'react';
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { OperationsLayout } from '../../features/operations/components/OperationsLayout';

const tabs = [{ id: 'overview', label: 'Overview', component: () => <div>tab body</div> }];

describe('OperationsLayout header', () => {
    it('shows the store name and join code', () => {
        render(<OperationsLayout tabs={tabs} storeName="Cloud cafe" storeCode="52782A" />);
        expect(screen.getByRole('heading', { name: 'Cloud cafe' })).toBeTruthy();
        expect(screen.getByTestId('store-code').textContent).toBe('52782A');
    });

    it('falls back to "Operations" and hides the chip without a code', () => {
        render(<OperationsLayout tabs={tabs} />);
        expect(screen.getByRole('heading', { name: 'Operations' })).toBeTruthy();
        expect(screen.queryByTestId('store-code')).toBeNull();
    });
});
