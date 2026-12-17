import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useDictation } from '../../hooks/useDictation';

class FakeRecognition {
    static last: FakeRecognition;
    onresult: ((e: unknown) => void) | null = null;
    onerror: ((e: unknown) => void) | null = null;
    onend: (() => void) | null = null;
    lang = ''; continuous = false; interimResults = false;
    start = vi.fn(); stop = vi.fn(); abort = vi.fn();
    constructor() { FakeRecognition.last = this; }
    hear(transcript: string, isFinal: boolean) {
        this.onresult?.({ resultIndex: 0, results: [Object.assign([{ transcript }], { isFinal })] });
    }
}

describe('useDictation', () => {
    beforeEach(() => { vi.useFakeTimers(); vi.stubGlobal('webkitSpeechRecognition', FakeRecognition); });
    afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

    const setup = () => {
        const onSentence = vi.fn();
        const view = renderHook(() => useDictation(onSentence));
        act(() => view.result.current.start());
        return { ...view, onSentence, mic: FakeRecognition.last };
    };

    it('listens in British English and reports interim and finished phrases', () => {
        const { result, onSentence, mic } = setup();
        expect(mic.lang).toBe('en-GB');
        act(() => mic.hear('three lit', false));
        expect(result.current.interim).toBe('three lit');
        expect(onSentence).not.toHaveBeenCalled();
        act(() => mic.hear('three litres of milk', true));
        expect(onSentence).toHaveBeenCalledExactlyOnceWith('three litres of milk');
        expect(result.current.interim).toBe('');
    });

    it('restarts when the browser ends the session, keeping an unfinished phrase', () => {
        const { result, onSentence, mic } = setup();
        act(() => mic.hear('two eggs', false));
        act(() => { vi.advanceTimersByTime(5000); mic.onend?.(); });
        expect(onSentence).toHaveBeenCalledExactlyOnceWith('two eggs');
        expect(mic.start).toHaveBeenCalledTimes(2);
        expect(result.current.listening).toBe(true);
    });

    it('does not restart after stop, and still delivers the last phrase', () => {
        const { result, onSentence, mic } = setup();
        act(() => result.current.stop());
        act(() => { mic.hear('one bag', true); mic.onend?.(); });
        expect(onSentence).toHaveBeenCalledExactlyOnceWith('one bag');
        expect(mic.start).toHaveBeenCalledTimes(1);
        expect(result.current.listening).toBe(false);
    });

    it('stops with a message when the microphone is blocked or keeps failing', () => {
        const blocked = setup();
        act(() => { blocked.mic.onerror?.({ error: 'not-allowed' }); blocked.mic.onend?.(); });
        expect(blocked.result.current).toMatchObject({ listening: false, error: expect.stringContaining('blocked') });
        expect(blocked.mic.start).toHaveBeenCalledTimes(1);

        const failing = setup();
        act(() => { for (let i = 0; i < 5; i++) failing.mic.onend?.(); });
        expect(failing.result.current.listening).toBe(false);
        expect(failing.mic.start).toHaveBeenCalledTimes(5);
    });
});
