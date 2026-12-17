import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowRight, Loader2, Mic, Square, X } from 'lucide-react';
import { InventoryItem } from '../../types';
import { useDictation } from '../../hooks/useDictation';
import { parseStockSpeech } from '../../services/geminiService';
import { saveStockChanges } from '../../services/stockChanges';
import { mentionsQuantity, mergeUpdates, resultQuantity, StockChange } from '../../utils/voiceStock';

/** Keeps this to 20 of the 40 `/api/ai` requests a minute a user gets (recording needs the rest); sentences spoken faster than this are sent together. */
const MIN_REQUEST_GAP_MS = 3000;

interface VoiceStockPanelProps {
    businessId: string;
    /** Every item of the store (not the searched/filtered list). */
    inventory: InventoryItem[];
    onClose: () => void;
    onSaved: () => Promise<void>;
}

/** Talk through the shelves: speech becomes a list of stock changes, saved together with one tap. */
export function VoiceStockPanel({ businessId, inventory, onClose, onSaved }: VoiceStockPanelProps) {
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
    useEffect(() => { inventoryRef.current = inventory; }, [inventory]);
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
                if (!mentionsQuantity([carry.current, ...queue.current].join(' '))) {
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
                    const updates = await parseStockSpeech(speech, inventoryRef.current.map(i => i.name));
                    carry.current = updates.length ? '' : batch[batch.length - 1];
                    setChanges(list => mergeUpdates(list, updates, inventoryRef.current));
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

    const setQuantity = (key: string, text: string) => {
        const value = parseFloat(text);
        const amount = Number.isFinite(value) ? Math.max(0, value) : null;
        setChanges(list => list.map(c => (c.key === key ? { ...c, mode: 'set', amount } : c)));
    };

    const handleApply = async () => {
        stop();
        savingRef.current = true;
        setSaving(true);
        setSaveError(false);
        try {
            const saved = await saveStockChanges(ready, businessId);
            setChanges(list => list.filter(c => !saved.includes(c.key)));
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
        <div className="fixed inset-0 bg-black/40 flex items-end md:items-center justify-center z-[70] md:p-4">
            <div role="dialog" aria-label="Voice stock update" className="bg-white w-full md:max-w-lg rounded-t-2xl md:rounded-xl shadow-xl flex flex-col h-[85dvh] md:h-[70vh]">
                <div className="flex items-center gap-3 p-4 border-b border-[#e9e9e7]">
                    <button
                        onClick={listening ? stop : start}
                        disabled={!supported || saving}
                        aria-label={listening ? 'Stop listening' : 'Start listening'}
                        className={`w-12 h-12 flex-shrink-0 rounded-full flex items-center justify-center text-white disabled:opacity-40 ${listening ? 'bg-[#c0392b] animate-pulse' : 'bg-[#37352f]'}`}
                    >
                        {listening ? <Square className="w-5 h-5" /> : <Mic className="w-5 h-5" />}
                    </button>
                    <p aria-live="polite" className={`flex-1 min-w-0 text-sm line-clamp-3 ${interim ? 'text-[#37352f]' : 'text-[#787774]'}`}>
                        {interim || lastHeard || (listening ? 'Listening…' : 'Paused')}
                    </p>
                    {processing && <Loader2 aria-label="Processing" className="w-5 h-5 flex-shrink-0 animate-spin text-[#787774]" />}
                    <button onClick={handleClose} aria-label="Close" className="p-2 -mr-2 flex-shrink-0 text-[#787774] hover:text-[#37352f]">
                        <X className="w-5 h-5" />
                    </button>
                </div>

                {message && <p role="alert" className="px-4 py-3 text-sm bg-[#ffe5e5] text-[#8b3a3a]">{message}</p>}
                {failed && (
                    <div role="alert" className="px-4 py-2 text-sm bg-[#fff3e0] text-[#9a6324] flex items-center justify-between gap-3">
                        <span className="min-w-0 truncate">Not processed: “{queue.current.join('. ')}”</span>
                        <button onClick={() => void processQueue()} className="font-semibold underline p-1 flex-shrink-0">Retry</button>
                    </div>
                )}

                <ul className="flex-1 overflow-y-auto p-4 space-y-2">
                    {changes.map(change => (
                        <li key={change.key} className="flex items-center gap-2 p-3 border border-[#e9e9e7] rounded-lg">
                            <div className="flex-1 min-w-0">
                                <p className="font-semibold text-sm text-[#37352f] truncate">{change.name}</p>
                                {change.amount === null ? (
                                    <p className="text-xs text-[#9a6324]">Heard “{change.said}”</p>
                                ) : change.itemId ? (
                                    <p className="text-xs text-[#787774] truncate">{change.location}</p>
                                ) : (
                                    <span className="text-[11px] font-semibold px-1.5 py-0.5 rounded bg-[#d3e5d0] text-[#2d5f2e]">New</span>
                                )}
                            </div>
                            {change.itemId && (
                                <span className="flex items-center gap-1 text-sm text-[#787774] flex-shrink-0">
                                    {change.current} <ArrowRight className="w-3.5 h-3.5" />
                                </span>
                            )}
                            <input
                                type="number"
                                inputMode="decimal"
                                min="0"
                                step="any"
                                aria-label={`${change.name} quantity`}
                                value={resultQuantity(change) ?? ''}
                                onChange={e => setQuantity(change.key, e.target.value)}
                                disabled={saving}
                                className={`w-20 px-2 py-2 text-right text-base font-semibold text-[#37352f] bg-white border rounded-lg focus:outline-none focus:border-[#37352f] ${change.amount === null ? 'border-[#e0a458]' : 'border-[#e9e9e7]'}`}
                            />
                            <span className="text-sm text-[#787774] w-12 truncate">{change.unit}</span>
                            <button
                                onClick={() => setChanges(list => list.filter(c => c.key !== change.key))}
                                disabled={saving}
                                aria-label={`Remove ${change.name}`}
                                className="p-2 -mr-2 text-[#9b9a97] hover:text-[#8b3a3a]"
                            >
                                <X className="w-4 h-4" />
                            </button>
                        </li>
                    ))}
                </ul>

                <div className="p-4 border-t border-[#e9e9e7] flex gap-2 pb-[max(1rem,env(safe-area-inset-bottom))]">
                    {confirmClose && changes.length > 0 ? (
                        <>
                            <button onClick={() => setConfirmClose(false)} className="flex-1 py-3 rounded-lg border border-[#e9e9e7] text-sm font-semibold text-[#37352f]">Keep</button>
                            <button onClick={onClose} className="flex-1 py-3 rounded-lg bg-[#c0392b] text-white text-sm font-semibold">Discard {changes.length}</button>
                        </>
                    ) : (
                        <button
                            onClick={handleApply}
                            disabled={!ready.length || processing || saving || interim !== ''}
                            className="flex-1 py-3 rounded-lg bg-[#27ae60] text-white text-sm font-semibold hover:bg-[#229954] transition-colors disabled:opacity-40"
                        >
                            {saving ? 'Saving…' : `Apply ${ready.length || ''}`.trim()}
                        </button>
                    )}
                </div>
            </div>
        </div>
    );
}
