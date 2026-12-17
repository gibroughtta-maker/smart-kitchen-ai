import { useCallback, useEffect, useRef, useState } from 'react';

const ERROR_TEXT: Record<string, string> = {
    'not-allowed': 'Microphone access is blocked. Allow it in the browser settings.',
    'service-not-allowed': 'Speech recognition is turned off on this device.',
    'audio-capture': 'No microphone found.',
    network: 'Speech recognition needs an internet connection.',
    'language-not-supported': 'English speech recognition is not available in this browser.',
};

/** A session that ends this fast without hearing anything counts as a failed start. */
const FAILED_START_MS = 1000;
const MAX_FAILED_STARTS = 5;

/**
 * Hands-free dictation: keeps listening until `stop()`, calling `onSentence` for every finished phrase.
 * Browsers end a session by themselves after a pause, so it is restarted until the user stops it.
 * (`useVoiceInput` is the one-shot version used by the prep list.)
 */
export function useDictation(onSentence: (text: string) => void, lang = 'en-GB') {
    const [listening, setListening] = useState(false);
    const [interim, setInterim] = useState('');
    const [error, setError] = useState<string | null>(null);

    const recognitionRef = useRef<SpeechRecognition | null>(null);
    const onSentenceRef = useRef(onSentence);
    useEffect(() => { onSentenceRef.current = onSentence; }, [onSentence]);

    const Recognition = window.SpeechRecognition ?? window.webkitSpeechRecognition;

    const start = useCallback(() => {
        if (!Recognition || recognitionRef.current) return;
        const recognition = new Recognition();
        recognition.lang = lang;
        recognition.interimResults = true;
        // Android Chrome repeats finished phrases in continuous mode; one phrase per session avoids that.
        recognition.continuous = !/Android/i.test(navigator.userAgent);

        let pending = '';
        let startedAt = 0;
        let failedStarts = 0;

        const emit = (text: string) => {
            if (text.trim()) onSentenceRef.current(text.trim());
        };
        const begin = () => {
            startedAt = Date.now();
            recognition.start();
        };
        const finish = (message: string | null) => {
            recognitionRef.current = null;
            setListening(false);
            if (message) setError(message);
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
            // 'no-speech' and 'aborted' just end the session; onend restarts it.
            const message = ERROR_TEXT[event.error];
            if (message) finish(message);
        };
        recognition.onend = () => {
            // iOS Safari can end a session without marking the last phrase as final.
            emit(pending);
            pending = '';
            setInterim('');
            if (recognitionRef.current !== recognition) return;
            failedStarts = Date.now() - startedAt < FAILED_START_MS ? failedStarts + 1 : 0;
            if (failedStarts >= MAX_FAILED_STARTS) {
                finish('Speech recognition stopped. Tap the microphone to try again.');
                return;
            }
            begin();
        };

        recognitionRef.current = recognition;
        setError(null);
        setListening(true);
        begin();
    }, [Recognition, lang]);

    /** Stops listening; a phrase still being recognised is delivered first. */
    const stop = useCallback(() => {
        const recognition = recognitionRef.current;
        recognitionRef.current = null;
        setListening(false);
        recognition?.stop();
    }, []);

    // A phone that locks its screen stops the microphone, so keep it awake while listening.
    useEffect(() => {
        if (!listening || !('wakeLock' in navigator)) return;
        const lock = navigator.wakeLock.request('screen');
        lock.catch(err => console.warn('Screen wake lock unavailable:', err));
        return () => { lock.then(l => l.release()).catch(() => undefined); };
    }, [listening]);

    useEffect(() => () => {
        const recognition = recognitionRef.current;
        recognitionRef.current = null;
        if (recognition) {
            recognition.onresult = null;
            recognition.onend = null;
            recognition.onerror = null;
            recognition.abort();
        }
    }, []);

    return { supported: Boolean(Recognition), listening, interim, error, start, stop };
}
