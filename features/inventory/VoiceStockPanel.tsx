import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2, MapPin, Mic, Square, Tag, X } from 'lucide-react';
import QuantityStepper from '../../components/QuantityStepper';
import { InventoryItem } from '../../types';
import { useDictation } from '../../hooks/useDictation';
import { parseStockSpeech } from '../../services/geminiService';
import { saveStockChanges } from '../../services/stockChanges';
import { convertQuantity, STOCK_UNITS } from '../../utils/stockUnits';
import { mentionsChange, mentionsQuantity, mergeUpdates, resultQuantity, StockChange, StorePlaces } from '../../utils/voiceStock';

/** Keeps this to 20 of the 40 `/api/ai` requests a minute a user gets (recording needs the rest); sentences spoken faster than this are sent together. */
const MIN_REQUEST_GAP_MS = 3000;

interface VoiceStockPanelProps {
    businessId: string;
    /** Every item of the store (not the searched/filtered list). */
    inventory: InventoryItem[];
    /** The store's places and categories, for "in the freezer" and for new items. */
    places: StorePlaces;
    onClose: () => void;
    onSaved: () => Promise<void>;
}

/** Talk through the shelves: speech becomes a list of stock changes, saved together with one tap. */
export function VoiceStockPanel({ businessId, inventory, places, onClose, onSaved }: VoiceStockPanelProps) {
    const [changes, setChanges] = useState<StockChange[]>([]);
    const [lastHeard, setLastHeard] = useState('');
    const [processing, setProcessing] = useState(false);
    const [saving, setSaving] = useState(false);
    const [failed, setFailed] = useState(false);
    const [saveError, setSaveError] = useState(false);
    const [confirmClose, setConfirmClose] = useState(false);

    const queue = useRef<string[]>([]);
    /** Last phrase that gave no update, so "milk" ... "three litres" still works across a pause. */
    const carry = useRef('');
    const running = useRef(false);
    /** Speech waits while saving, so a change can't be edited and dropped at the same time. */
    const savingRef = useRef(false);
    const lastRequest = useRef(0);
    const mounted = useRef(true);
    const inventoryRef = useRef(inventory);
    const listRef = useRef<HTMLUListElement>(null);
    const placesRef = useRef(places);
    /** The cards on screen, sent with each sentence so corrections ("no, two boxes") can refer to them. */
    const changesRef = useRef(changes);
    useEffect(() => { changesRef.current = changes; }, [changes]);
    useEffect(() => { inventoryRef.current = inventory; }, [inventory]);
    useEffect(() => { placesRef.current = places; }, [places]);
    useEffect(() => {
        mounted.current = true;
        return () => { mounted.current = false; };
    }, []);

    const processQueue = useCallback(async () => {
        if (running.current || savingRef.current) return;
        running.current = true;
        setFailed(false);
        try {
            while (queue.current.length && mounted.current) {
                const heard = [carry.current, ...queue.current].join(' ');
                if (!mentionsQuantity(heard) && !(changesRef.current.length && mentionsChange(heard))) {
                    carry.current = queue.current[queue.current.length - 1];
                    queue.current = [];
                    break;
                }
                setProcessing(true);
                const wait = lastRequest.current + MIN_REQUEST_GAP_MS - Date.now();
                if (wait > 0) await new Promise(resolve => setTimeout(resolve, wait));
                if (!mounted.current) return;

                const batch = queue.current;
                queue.current = [];
                lastRequest.current = Date.now();
                try {
                    const speech = [carry.current, ...batch].filter(Boolean).join('. ');
                    const updates = await parseStockSpeech(speech, inventoryRef.current.map(i => i.name), placesRef.current, changesRef.current);
                    carry.current = updates.length ? '' : batch[batch.length - 1];
                    setChanges(list => mergeUpdates(list, updates, inventoryRef.current, placesRef.current));
                    if (updates.length) listRef.current?.scrollTo?.({ top: 0, behavior: 'smooth' });
                } catch (err) {
                    console.error('Could not read stock speech:', err);
                    queue.current = [...batch, ...queue.current];
                    setFailed(true);
                    return;
                }
            }
        } finally {
            running.current = false;
            setProcessing(false);
        }
    }, []);

    const { supported, listening, interim, error, start, stop } = useDictation(useCallback((text: string) => {
        if (!mounted.current) return;
        setLastHeard(text);
        queue.current.push(text);
        void processQueue();
    }, [processQueue]));

    // Opening the panel is the tap that starts listening.
    useEffect(() => { start(); }, [start]);

    const ready = changes.filter(c => c.amount !== null);

    const edit = (key: string, patch: (change: StockChange) => Partial<StockChange>) =>
        setChanges(list => list.map(c => (c.key === key ? { ...c, ...patch(c) } : c)));

    const setUnit = (key: string, unit: string) => edit(key, c => {
        const total = resultQuantity(c);
        // A spoken count keeps its number ("2 box" was really "2 bag"); a total based on existing stock is converted.
        const keepNumber = total === null || c.mode === 'set' || !c.itemId;
        return { unit, mode: 'set', amount: keepNumber ? total : convertQuantity(total, c.unit, unit) };
    });

    const handleApply = async () => {
        stop();
        savingRef.current = true;
        setSaving(true);
        setSaveError(false);
        try {
            const saved = await saveStockChanges(ready, businessId);
            setChanges(list => list.filter(c => !saved.some(s => s.key === c.key)));
            setSaveError(saved.length < ready.length);
            await onSaved();
            if (saved.length === changes.length && !queue.current.length) onClose();
        } catch (err) {
            console.error('Saving stock changes failed:', err);
            setSaveError(true);
        } finally {
            savingRef.current = false;
            setSaving(false);
            if (queue.current.length) void processQueue();
        }
    };

    const handleClose = () => {
        if (changes.length && !confirmClose) {
            stop();
            setConfirmClose(true);
        } else {
            onClose();
        }
    };

    const message = !supported
        ? 'This browser cannot use the microphone.'
        : error ?? (saveError ? 'Some changes were not saved. Try again.' : null);

    return (
        <div className="fixed inset-0 bg-black/40 md:flex md:items-center md:justify-center z-[70] md:p-4">
            <div role="dialog" aria-label="Voice stock update" className="bg-[#f7f6f3] w-full h-[100dvh] md:h-[85vh] md:max-w-lg md:rounded-xl shadow-xl flex flex-col overflow-hidden">
                <div className="flex items-center justify-between pl-4 pr-2 bg-white border-b border-[#e9e9e7] pt-[env(safe-area-inset-top)]">
                    <h3 className="text-lg font-bold text-[#37352f]">Stock count{changes.length ? ` · ${changes.length}` : ''}</h3>
                    <button onClick={handleClose} aria-label="Close" className="w-12 h-12 flex items-center justify-center text-[#787774] hover:text-[#37352f]">
                        <X className="w-6 h-6" />
                    </button>
                </div>

                {message && <p role="alert" className="px-4 py-3 text-base bg-[#ffe5e5] text-[#8b3a3a]">{message}</p>}
                {failed && (
                    <div role="alert" className="pl-4 pr-2 text-base bg-[#fff3e0] text-[#9a6324] flex items-center justify-between gap-3">
                        <span className="min-w-0 py-2">Not processed: “{queue.current.join('. ')}”</span>
                        <button onClick={() => void processQueue()} className="font-semibold underline h-12 px-2 flex-shrink-0">Retry</button>
                    </div>
                )}

                <ul ref={listRef} className="flex-1 overflow-y-auto p-3 space-y-3">
                    {changes.map((change, index) => (
                        <li key={change.key} className={`p-3 bg-white rounded-xl border-2 ${index === 0 ? 'border-[#27ae60]' : 'border-transparent'}`}>
                            <div className="flex items-start gap-2 mb-2">
                                <div className="flex-1 min-w-0 pl-1">
                                    <p className="text-xl leading-tight font-bold text-[#37352f] break-words">{change.name}</p>
                                    {change.amount === null ? (
                                        <p className="text-base text-[#9a6324]">Heard “{change.said}” · had {change.current} {change.currentUnit}</p>
                                    ) : change.itemId ? (
                                        <p className="text-base text-[#787774]">Was {change.current} {change.currentUnit}</p>
                                    ) : (
                                        <p className="text-base font-semibold text-[#2d5f2e]">New item</p>
                                    )}
                                </div>
                                <button
                                    onClick={() => setChanges(list => list.filter(c => c.key !== change.key))}
                                    disabled={saving}
                                    aria-label={`Remove ${change.name}`}
                                    className="w-11 h-11 -mt-1 -mr-1 flex-shrink-0 flex items-center justify-center text-[#9b9a97] hover:text-[#8b3a3a]"
                                >
                                    <X className="w-5 h-5" />
                                </button>
                            </div>
                            <div className="flex gap-2 mb-2">
                                <label className={`flex-1 min-w-0 h-11 flex items-center gap-1.5 px-2 rounded-lg border ${change.location !== change.currentLocation && change.itemId ? 'border-[#27ae60] bg-[#eef8f1]' : 'border-[#e9e9e7]'}`}>
                                    <MapPin className="w-4 h-4 flex-shrink-0 text-[#787774]" />
                                    <select
                                        aria-label={`${change.name} place`}
                                        value={change.location}
                                        onChange={e => edit(change.key, () => ({ location: e.target.value }))}
                                        disabled={saving}
                                        className="min-w-0 flex-1 h-full bg-transparent text-base text-[#37352f] focus:outline-none"
                                    >
                                        {!change.location && <option value="">No place</option>}
                                        {[...new Set([change.location, change.currentLocation, ...places.locations].filter(Boolean))].map(l => <option key={l} value={l}>{l}</option>)}
                                    </select>
                                </label>
                                {!change.itemId && (
                                    <label className="flex-1 min-w-0 h-11 flex items-center gap-1.5 px-2 rounded-lg border border-[#e9e9e7]">
                                        <Tag className="w-4 h-4 flex-shrink-0 text-[#787774]" />
                                        <select
                                            aria-label={`${change.name} category`}
                                            value={change.category}
                                            onChange={e => edit(change.key, () => ({ category: e.target.value }))}
                                            disabled={saving}
                                            className="min-w-0 flex-1 h-full bg-transparent text-base text-[#37352f] focus:outline-none"
                                        >
                                            {!change.category && <option value="">No category</option>}
                                            {[...new Set([change.category, ...places.categories].filter(Boolean))].map(c => <option key={c} value={c}>{c}</option>)}
                                        </select>
                                    </label>
                                )}
                            </div>
                            <div className="flex items-center gap-2">
                                <div className="flex-1 min-w-0">
                                    <QuantityStepper
                                        large
                                        label={change.name}
                                        value={resultQuantity(change)}
                                        unit={change.unit}
                                        onChange={amount => edit(change.key, () => ({ mode: 'set', amount }))}
                                        disabled={saving}
                                    />
                                </div>
                                <select
                                    aria-label={`${change.name} unit`}
                                    value={change.unit}
                                    onChange={e => setUnit(change.key, e.target.value)}
                                    disabled={saving}
                                    className="w-24 h-14 px-2 text-lg font-semibold text-[#37352f] bg-white border border-[#e9e9e7] rounded-lg focus:outline-none focus:border-[#37352f]"
                                >
                                    {[...new Set([change.unit, change.currentUnit, ...STOCK_UNITS])].map(u => <option key={u} value={u}>{u}</option>)}
                                </select>
                            </div>
                        </li>
                    ))}
                </ul>

                <div className="bg-white border-t border-[#e9e9e7] px-3 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
                    <div className="flex items-center gap-2 min-h-[3.5rem] mb-2 px-1">
                        <p aria-live="polite" className={`flex-1 min-w-0 text-xl leading-snug line-clamp-3 ${interim || lastHeard ? 'text-[#37352f]' : 'text-[#787774]'}`}>
                            {interim || lastHeard || (listening ? 'Listening…' : 'Paused')}
                        </p>
                        {processing && <Loader2 aria-label="Processing" className="w-6 h-6 flex-shrink-0 animate-spin text-[#787774]" />}
                    </div>
                    {confirmClose && changes.length > 0 ? (
                        <div className="flex gap-2">
                            <button onClick={() => setConfirmClose(false)} className="flex-1 h-16 rounded-xl border border-[#e9e9e7] text-lg font-semibold text-[#37352f]">Keep</button>
                            <button onClick={onClose} className="flex-1 h-16 rounded-xl bg-[#c0392b] text-white text-lg font-semibold">Discard {changes.length}</button>
                        </div>
                    ) : (
                        <div className="flex gap-2">
                            <button
                                onClick={listening ? stop : start}
                                disabled={!supported || saving}
                                aria-label={listening ? 'Stop listening' : 'Start listening'}
                                className={`w-20 h-16 flex-shrink-0 rounded-xl flex items-center justify-center text-white disabled:opacity-40 ${listening ? 'bg-[#c0392b] animate-pulse' : 'bg-[#37352f]'}`}
                            >
                                {listening ? <Square className="w-7 h-7" /> : <Mic className="w-7 h-7" />}
                            </button>
                            <button
                                onClick={handleApply}
                                disabled={!ready.length || processing || saving || interim !== ''}
                                className="flex-1 h-16 rounded-xl bg-[#27ae60] text-white text-xl font-bold hover:bg-[#229954] transition-colors disabled:opacity-40"
                            >
                                {saving ? 'Saving…' : `Apply ${ready.length || ''}`.trim()}
                            </button>
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
}
