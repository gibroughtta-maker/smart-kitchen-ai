import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const parse = vi.fn();
const save = vi.fn();
let speak: (text: string) => void = () => undefined;

vi.mock('../../../services/geminiService', () => ({ parseStockSpeech: (...a: unknown[]) => parse(...a) }));
vi.mock('../../../services/stockChanges', () => ({ saveStockChanges: (...a: unknown[]) => save(...a) }));
vi.mock('../../../hooks/useDictation', () => ({
    useDictation: (onSentence: (text: string) => void) => {
        speak = onSentence;
        return { supported: true, listening: true, interim: '', error: null, start, stop };
    },
}));
const start = vi.fn();
const stop = vi.fn();

import { VoiceStockPanel } from '../../../features/inventory/VoiceStockPanel';

const inventory = [{ id: 'm', businessId: 'b', name: 'Milk', quantity: '5 L', quantityValue: 5, quantityUnit: 'L', category: '', location: 'Fridge', expiryDate: '', addedDate: '' }];
const onClose = vi.fn();
const onSaved = vi.fn().mockResolvedValue(undefined);
const places = { locations: ['Fridge', 'Freezer'], categories: ['Produce'] };
const open = () => render(<VoiceStockPanel businessId="b" inventory={inventory} places={places} onClose={onClose} onSaved={onSaved} />);

describe('VoiceStockPanel', () => {
    beforeEach(() => { vi.clearAllMocks(); });

    it('turns speech into changes and saves them with one tap', async () => {
        parse.mockResolvedValue([{ item: 'Milk', action: 'set', value: 3, unit: 'L', location: '', category: '' }, { item: 'lemon', action: 'add', value: 6, unit: '', location: 'freezer', category: '' }]);
        save.mockResolvedValue([{ key: 'm', quantity: 4 }, { key: 'new:lemon', quantity: 6 }]);
        open();
        expect(start).toHaveBeenCalled();
        await act(async () => speak('three litres of milk and six lemons'));
        expect(parse).toHaveBeenCalledWith('three litres of milk and six lemons', ['Milk'], places, []);
        expect((await screen.findByLabelText<HTMLInputElement>('Milk quantity')).value).toBe('3');
        expect(screen.getByText('New item')).toBeTruthy();

        fireEvent.click(screen.getByLabelText('More Milk'));
        fireEvent.click(screen.getByLabelText('More Milk'));
        fireEvent.change(screen.getByLabelText('lemon unit'), { target: { value: 'bag' } });
        expect(screen.getByLabelText<HTMLSelectElement>('lemon place').value).toBe('Freezer');
        fireEvent.change(screen.getByLabelText('lemon category'), { target: { value: 'Produce' } });
        fireEvent.click(screen.getByRole('button', { name: 'Apply 2' }));
        await waitFor(() => expect(onClose).toHaveBeenCalled());
        expect(save.mock.calls[0][0]).toEqual(expect.arrayContaining([expect.objectContaining({ itemId: 'm', mode: 'set', amount: 4 }), expect.objectContaining({ name: 'lemon', unit: 'bag', amount: 6, location: 'Freezer', category: 'Produce' })]));
        expect(onSaved).toHaveBeenCalled();
    });

    it('leaves an unknown total empty when its unit is changed', async () => {
        parse.mockResolvedValue([{ item: 'Milk', action: 'add', value: 2, unit: 'box', location: '', category: '' }]);
        open();
        await act(async () => speak('two more boxes of milk'));
        fireEvent.change(await screen.findByLabelText('Milk unit'), { target: { value: 'ml' } });
        expect(screen.getByLabelText<HTMLInputElement>('Milk quantity').value).toBe('');
        expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Apply' }).disabled).toBe(true);
    });

    it('joins a product and its amount spoken across a pause, without an AI call for the first half', async () => {
        parse.mockResolvedValue([]);
        open();
        await act(async () => speak('milk'));
        expect(parse).not.toHaveBeenCalled();
        await act(async () => speak('three litres'));
        expect(parse).toHaveBeenCalledWith('milk. three litres', ['Milk'], places, []);
    });

    it('sends a correction with the cards on screen, even without an amount', async () => {
        vi.useFakeTimers({ toFake: ['Date', 'setTimeout'] });
        try {
            parse.mockResolvedValueOnce([{ item: 'bacon', action: 'add', value: 1, unit: 'box', location: 'fridge 1', category: 'Meat' }])
                .mockResolvedValueOnce([{ item: 'bacon', action: 'cancel', value: 0, unit: '', location: '', category: '', fix: false }]);
            open();
            await act(async () => speak('a box of bacon in fridge 1'));
            expect(screen.getByLabelText<HTMLInputElement>('bacon quantity').value).toBe('1');
            await act(async () => speak('forget the bacon'));
            await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
            expect(parse).toHaveBeenLastCalledWith('forget the bacon', ['Milk'], places, [expect.objectContaining({ name: 'bacon', amount: 1 })]);
            expect(screen.queryByLabelText('bacon quantity')).toBeNull();
        } finally {
            vi.useRealTimers();
        }
    });

    it('keeps a sentence that could not be processed and retries it', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => undefined);
        parse.mockRejectedValueOnce(new Error('502'));
        open();
        await act(async () => speak('two litres of milk'));
        expect(screen.getByText(/two litres of milk”/)).toBeTruthy();
        expect(screen.getByRole('button', { name: 'Retry' })).toBeTruthy();
    });

    it('keeps changes that failed to save and warns before discarding', async () => {
        parse.mockResolvedValue([{ item: 'Milk', action: 'set', value: 3, unit: 'L', location: '', category: '' }]);
        save.mockResolvedValue([]);
        open();
        await act(async () => speak('three litres of milk'));
        fireEvent.click(await screen.findByRole('button', { name: 'Apply 1' }));
        expect(await screen.findByText(/were not saved/)).toBeTruthy();
        expect(onClose).not.toHaveBeenCalled();
        fireEvent.click(screen.getByRole('button', { name: 'Close' }));
        expect(onClose).not.toHaveBeenCalled();
        fireEvent.click(screen.getByRole('button', { name: 'Discard 1' }));
        expect(onClose).toHaveBeenCalled();
    });
});
