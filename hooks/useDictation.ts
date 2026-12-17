import { useCallback, useEffect, useRef, useState } from 'react';
import { transcribeSpeech } from '../services/geminiService';
import { canRecord, openRecorder, Recorder } from '../services/speechRecorder';

/** A browser session that ends this fast without hearing anything counts as a failed start. */
const FAILED_START_MS = 1000;
const MAX_FAILED_STARTS = 5;
/** Waits before each try at sending a recorded phrase (rate limit, flaky kitchen wifi). */
const SEND_DELAYS_MS = [0, 1500, 4000];
/** Shown while a recorded phrase is being spoken or transcribed; recordings have no live words. */
const HEARING = 'Hearing you…';

const recorderError = (err: unknown): string => {
    const name = err instanceof DOMException ? err.name : '';
    if (name === 'NotAllowedError') return 'Microphone access is blocked. Allow it for this browser in the settings.';
    if (name === 'NotFoundError') return 'No microphone found.';
    return 'The microphone could not be started. Tap it to try again.';
};

/**
 * Hands-free dictation: keeps listening until `stop()`, calling `onSentence` for every finished phrase.
 * Uses the browser's speech recognition (live words) and switches to recording + `/api/ai` transcription
 * where that is missing or fails, e.g. Chrome on iPhone and Firefox.
 * (`useVoiceInput` is the one-shot version used by the prep list.)
 */
export function useDictation(onSentence: (text: string) => void, lang = 'en-GB') {
    const [listening, setListening] = useState(false);
    const [interim, setInterim] = useState('');
    const [error, setError] = useState<string | null>(null);

    const session = useRef<Recorder | null>(null);
    const browserFailed = useRef(false);
    const mounted = useRef(true);
    const onSentenceRef = useRef(onSentence);
    useEffect(() => { onSentenceRef.current = onSentence; }, [onSentence]);

    const Recognition = window.SpeechRecognition ?? window.webkitSpeechRecognition;

    const emit = useCallback((text: string) => {
        if (mounted.current && text.trim()) onSentenceRef.current(text.trim());
    }, []);

    const startRecording = useCallback(() => {
        let speaking = false;
        let sending = 0;
        let order = Promise.resolve();
        let recorder: Recorder | null = null;
        let ended: 'stop' | 'cancel' | null = null;

        const showState = () => { if (mounted.current) setInterim(speaking || sending ? HEARING : ''); };
        const finish = (message: string) => {
            if (!mounted.current || session.current !== current) return;
            session.current = null;
            setListening(false);
            setError(message);
        };
        const send = async (clip: string) => {
            for (const delay of SEND_DELAYS_MS) {
                if (delay) await new Promise(resolve => setTimeout(resolve, delay));
                if (!mounted.current) return;
                try {
                    emit(await transcribeSpeech(clip));
                    return;
                } catch (err) {
                    console.error('Transcription failed:', err);
                }
            }
            if (mounted.current) setError('The last sentence was not processed. Please say it again.');
        };
        const current: Recorder = {
            stop: () => { ended = 'stop'; recorder?.stop(); },
            cancel: () => { ended = 'cancel'; recorder?.cancel(); },
        };
        session.current = current;

        openRecorder({
            onSpeaking: value => { speaking = value; showState(); },
            onClip: clip => {
                sending++;
                setError(null);
                // One at a time, so sentences arrive in the order they were spoken.
                order = order.then(() => send(clip)).finally(() => { sending--; showState(); });
                showState();
            },
            onLost: () => finish('The microphone was interrupted. Tap it to continue.'),
        }).then(opened => {
            recorder = opened;
            if (ended) opened[ended]();
        }, (err: unknown) => {
            console.error('Microphone failed:', err);
            finish(recorderError(err));
        });
    }, [emit]);

    const startBrowser = useCallback(() => {
        const recognition = new Recognition();
        recognition.lang = lang;
        recognition.interimResults = true;
        // Android Chrome repeats finished phrases in continuous mode; one phrase per session avoids that.
        recognition.continuous = !/Android/i.test(navigator.userAgent);

        let pending = '';
        let startedAt = 0;
        let failedStarts = 0;

        const begin = () => {
            startedAt = Date.now();
            recognition.start();
        };
        const fallBack = () => {
            browserFailed.current = true;
            startRecording();
        };

        recognition.onresult = (event: SpeechRecognitionEvent) => {
            failedStarts = 0;
            pending = '';
            for (let i = event.resultIndex; i < event.results.length; i++) {
                const text = event.results[i][0].transcript;
                if (event.results[i].isFinal) emit(text);
                else pending += text;
            }
            setInterim(pending);
        };
        recognition.onerror = (event: SpeechRecognitionErrorEvent) => {
            // These two just end the session; onend restarts it.
            if (event.error === 'no-speech' || event.error === 'aborted') return;
            console.warn('Speech recognition unavailable, recording instead:', event.error);
            if (session.current === current) fallBack();
        };
        recognition.onend = () => {
            // iOS Safari can end a session without marking the last phrase as final.
            emit(pending);
            pending = '';
            if (session.current !== current) {
                if (!session.current) setInterim('');
                return;
            }
            setInterim('');
            failedStarts = Date.now() - startedAt < FAILED_START_MS ? failedStarts + 1 : 0;
            if (failedStarts >= MAX_FAILED_STARTS) fallBack();
            else begin();
        };

        const current: Recorder = {
            stop: () => recognition.stop(),
            cancel: () => {
                recognition.onresult = null;
                recognition.onend = null;
                recognition.onerror = null;
                recognition.abort();
            },
        };
        session.current = current;
        begin();
    }, [Recognition, emit, lang, startRecording]);

    const start = useCallback(() => {
        if (session.current) return;
        const useBrowser = Boolean(Recognition) && !browserFailed.current;
        if (!useBrowser && !canRecord()) return;
        setError(null);
        setListening(true);
        if (useBrowser) startBrowser();
        else startRecording();
    }, [Recognition, startBrowser, startRecording]);

    /** Stops listening; a phrase still being recognised is delivered first. */
    const stop = useCallback(() => {
        const current = session.current;
        session.current = null;
        setListening(false);
        current?.stop();
    }, []);

    // A phone that locks its screen stops the microphone, so keep it awake while listening.
    useEffect(() => {
        if (!listening || !('wakeLock' in navigator)) return;
        const lock = navigator.wakeLock.request('screen');
        lock.catch(err => console.warn('Screen wake lock unavailable:', err));
        return () => { lock.then(l => l.release()).catch(() => undefined); };
    }, [listening]);

    useEffect(() => {
        mounted.current = true;
        return () => {
            mounted.current = false;
            session.current?.cancel();
            session.current = null;
        };
    }, []);

    return { supported: Boolean(Recognition) || canRecord(), listening, interim, error, start, stop };
}
