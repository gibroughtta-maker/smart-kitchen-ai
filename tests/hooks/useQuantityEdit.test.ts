import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useQuantityEdit } from '../../hooks/useQuantityEdit';

const item = { id: '1', businessId: 'b', name: 'Mayo', quantity: '10 L', quantityValue: 10, quantityUnit: 'L', category: '', location: '', expiryDate: '', addedDate: '' };
const tick = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

describe('useQuantityEdit', () => {
    beforeEach(() => { vi.useFakeTimers(); });
    afterEach(() => { vi.useRealTimers(); });
    const setup = (save = vi.fn().mockResolvedValue(true)) =>
        ({ save, ...renderHook(({ it: current }) => useQuantityEdit(current, save), { initialProps: { it: item } }) });

    it('shows taps at once and saves them together as one difference', async () => {
        const { result, save } = setup();
        act(() => result.current.change(9, false));
        act(() => result.current.change(8, false));
        expect(result.current.quantity).toBe(8);
        expect(save).not.toHaveBeenCalled();
        await tick(700);
        expect(save).toHaveBeenCalledExactlyOnceWith(item, { mode: 'delta', amount: -2 });
    });

    it('saves taps made while a save is running, counted from that save', async () => {
        let finish: (ok: boolean) => void = () => undefined;
        const { result, save } = setup(vi.fn().mockImplementationOnce(() => new Promise(r => { finish = r; })).mockResolvedValue(true));
        act(() => result.current.change(9, false));
        await tick(700);
        act(() => result.current.change(8, false));
        await act(async () => finish(true));
        await tick(700);
        expect(save.mock.calls.map(c => c[1])).toEqual([{ mode: 'delta', amount: -1 }, { mode: 'delta', amount: -1 }]);
    });

    it('saves a typed number when the field is left, and restores an emptied one', async () => {
        const { result, save } = setup();
        act(() => result.current.change(15, true));
        await tick(2000);
        expect(save).not.toHaveBeenCalled();
        await act(async () => result.current.flush());
        expect(save).toHaveBeenCalledExactlyOnceWith(item, { mode: 'set', amount: 15 });
        act(() => result.current.change(null, true));
        expect(result.current.quantity).toBeNull();
        await act(async () => result.current.flush());
        expect(result.current.quantity).toBe(10);
        expect(save).toHaveBeenCalledTimes(1);
    });

    it('goes back to the stored quantity and says so when saving fails', async () => {
        const { result } = setup(vi.fn().mockResolvedValue(false));
        act(() => result.current.change(9, false));
        await tick(700);
        expect(result.current).toMatchObject({ quantity: 10, failed: true });
    });

    it('saves a tap made just before leaving the page', () => {
        const { result, save, unmount } = setup();
        act(() => result.current.change(9, false));
        unmount();
        expect(save).toHaveBeenCalledTimes(1);
    });
});
