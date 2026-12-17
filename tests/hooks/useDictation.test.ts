import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const transcribe = vi.fn();
const openRecorder = vi.fn();
let recordable = true;
vi.mock('../../services/geminiService', () => ({ transcribeSpeech: (clip: string) => transcribe(clip) }));
vi.mock('../../services/speechRecorder', () => ({
    canRecord: () => recordable,
    openRecorder: (handlers: unknown) => openRecorder(handlers),
}));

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
    beforeEach(() => {
        vi.useFakeTimers();
        vi.clearAllMocks();
        vi.spyOn(console, 'warn').mockImplementation(() => undefined);
        vi.spyOn(console, 'error').mockImplementation(() => undefined);
        recordable = true;
        openRecorder.mockResolvedValue({ stop: vi.fn(), cancel: vi.fn() });
        vi.stubGlobal('webkitSpeechRecognition', FakeRecognition);
    });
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

    it('switches to recording when the browser recognition fails', async () => {
        const { result, mic } = setup();
        await act(async () => { mic.onerror?.({ error: 'service-not-allowed' }); mic.onend?.(); });
        expect(openRecorder).toHaveBeenCalledTimes(1);
        expect(mic.start).toHaveBeenCalledTimes(1);
        expect(result.current).toMatchObject({ listening: true, error: null });

        const failing = setup();
        await act(async () => { for (let i = 0; i < 5; i++) failing.mic.onend?.(); });
        expect(openRecorder).toHaveBeenCalledTimes(2);
        expect(failing.mic.start).toHaveBeenCalledTimes(5);
    });

    describe('without browser speech recognition (Chrome on iPhone, Firefox)', () => {
        beforeEach(() => { vi.stubGlobal('webkitSpeechRecognition', undefined); });
        const record = async () => {
            const onSentence = vi.fn();
            const view = renderHook(() => useDictation(onSentence));
            await act(async () => view.result.current.start());
            return { ...view, onSentence, handlers: openRecorder.mock.calls[0][0] };
        };

        it('transcribes recorded phrases in order, retrying a failed one', async () => {
            const { result, onSentence, handlers } = await record();
            transcribe.mockRejectedValueOnce(new Error('502')).mockResolvedValueOnce('two eggs').mockResolvedValueOnce('');
            await act(async () => { handlers.onClip('A'); handlers.onClip('B'); });
            expect(result.current.interim).not.toBe('');
            await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
            expect(transcribe.mock.calls.map(c => c[0])).toEqual(['A', 'A', 'B']);
            expect(onSentence).toHaveBeenCalledExactlyOnceWith('two eggs');
            expect(result.current).toMatchObject({ supported: true, interim: '', error: null });
        });

        it('explains a blocked microphone', async () => {
            openRecorder.mockRejectedValue(new DOMException('', 'NotAllowedError'));
            const { result } = await record();
            expect(result.current).toMatchObject({ listening: false, error: expect.stringContaining('blocked') });
        });

        it('is unsupported only when recording is impossible too', () => {
            recordable = false;
            expect(renderHook(() => useDictation(vi.fn())).result.current.supported).toBe(false);
        });
    });
});
