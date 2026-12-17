import { useCallback, useEffect, useRef, useState } from 'react';
import { InventoryItem } from '../types';

export interface QuantityEdit {
    /** 'delta' for taps on +/- (added to the latest stock), 'set' for a typed number. */
    mode: 'set' | 'delta';
    amount: number;
}

/** Taps in quick succession are saved together. */
const SAVE_DELAY_MS = 700;

/** Shows quantity changes at once and saves them shortly after the last tap. */
export function useQuantityEdit(item: InventoryItem, save: (item: InventoryItem, edit: QuantityEdit) => Promise<boolean>) {
    const stored = item.quantityValue ?? 0;
    /** undefined = not editing, null = the field is empty. */
    const [shown, setShown] = useState<number | null | undefined>(undefined);
    const [failed, setFailed] = useState(false);

    const edit = useRef<{ value: number | null; typed: boolean } | null>(null);
    /** The quantity the unsaved edit started from. */
    const base = useRef(stored);
    const busy = useRef(false);
    const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
    const latest = useRef({ item, save });
    useEffect(() => { latest.current = { item, save }; }, [item, save]);

    const flush = useCallback(async () => {
        clearTimeout(timer.current);
        if (busy.current || !edit.current) return;
        const { value, typed } = edit.current;
        edit.current = null;
        if (value !== null && value !== base.current) {
            busy.current = true;
            const ok = await latest.current.save(latest.current.item, typed
                ? { mode: 'set', amount: value }
                : { mode: 'delta', amount: value - base.current });
            busy.current = false;
            setFailed(!ok);
            if (ok) base.current = value;
            else edit.current = null; // back to what is stored
        }
        // More taps while saving: save those too.
        if (edit.current) void flush();
        else setShown(undefined);
    }, []);

    const change = useCallback((value: number | null, typed: boolean) => {
        if (!edit.current && !busy.current) base.current = latest.current.item.quantityValue ?? 0;
        edit.current = { value, typed: typed || Boolean(edit.current?.typed) };
        setShown(value);
        setFailed(false);
        clearTimeout(timer.current);
        // Typing is saved when the field is left, so "15" isn't saved as "1" first.
        if (!typed) timer.current = setTimeout(() => void flush(), SAVE_DELAY_MS);
    }, [flush]);

    // Leaving the page right after a tap must not lose it.
    useEffect(() => () => { void flush(); }, [flush]);

    return { quantity: shown === undefined ? stored : shown, failed, change, flush };
}
