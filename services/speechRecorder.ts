/**
 * Records the microphone and cuts it into one WAV clip per spoken phrase.
 * Used where the browser has no speech recognition (Chrome on iPhone, Firefox).
 */

const CLIP_RATE = 16_000;
/** Blocks are ~90 ms at 44.1/48 kHz. */
const BLOCK_SIZE = 4096;
const PRE_ROLL_S = 0.35;
const PAUSE_S = 0.8;
const MIN_SPEECH_S = 0.25;
const MAX_CLIP_S = 12;
const MIN_LEVEL = 0.006;

const level = (block: Float32Array) => Math.sqrt(block.reduce((sum, v) => sum + v * v, 0) / block.length);

const concat = (blocks: Float32Array[]): Float32Array => {
    const out = new Float32Array(blocks.reduce((n, b) => n + b.length, 0));
    let at = 0;
    for (const block of blocks) {
        out.set(block, at);
        at += block.length;
    }
    return out;
};

/** Finds phrases in a stream of audio blocks, relative to the background noise (fans, fridges). */
export class PhraseDetector {
    private blocks: Float32Array[] = [];
    private floor = MIN_LEVEL;
    private loud = 0;
    private quiet = 0;
    speaking = false;

    constructor(private readonly sampleRate: number) {}

    private seconds(samples: number) { return samples / this.sampleRate; }

    /** Returns the finished phrase when this block completes one. */
    push(block: Float32Array): Float32Array | null {
        const now = level(block);
        const isLoud = now > Math.max(MIN_LEVEL, this.floor * 2);
        // Drops quickly to a quieter room; rises slowly, so steady noise ends up as background but speech doesn't.
        this.floor += (now - this.floor) * (now < this.floor ? 0.5 : this.speaking ? 0.01 : 0.05);

        this.blocks.push(block);
        if (!this.speaking) {
            if (isLoud) {
                this.speaking = true;
                this.loud = block.length;
                this.quiet = 0;
            } else {
                while (this.blocks.length > 1 && this.seconds((this.blocks.length - 1) * block.length) > PRE_ROLL_S) this.blocks.shift();
            }
            return null;
        }
        if (isLoud) {
            this.loud += block.length;
            this.quiet = 0;
        } else {
            this.quiet += block.length;
        }
        const tooLong = this.seconds(this.blocks.length * block.length) >= MAX_CLIP_S;
        return this.seconds(this.quiet) >= PAUSE_S || tooLong ? this.flush() : null;
    }

    /** Ends the current phrase; null if nothing long enough to be speech was heard. */
    flush(): Float32Array | null {
        const phrase = this.speaking && this.seconds(this.loud) >= MIN_SPEECH_S ? concat(this.blocks) : null;
        this.blocks = [];
        this.speaking = false;
        return phrase;
    }
}

/** 16 kHz mono 16-bit WAV, base64 encoded. */
export function encodeWav(samples: Float32Array, sampleRate: number): string {
    const step = sampleRate / CLIP_RATE;
    const length = Math.floor(samples.length / step);
    const view = new DataView(new ArrayBuffer(44 + length * 2));
    const text = (at: number, s: string) => [...s].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
    text(0, 'RIFF'); view.setUint32(4, 36 + length * 2, true); text(8, 'WAVEfmt ');
    view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
    view.setUint32(24, CLIP_RATE, true); view.setUint32(28, CLIP_RATE * 2, true);
    view.setUint16(32, 2, true); view.setUint16(34, 16, true);
    text(36, 'data'); view.setUint32(40, length * 2, true);
    for (let i = 0; i < length; i++) {
        // Averaging the source samples keeps high frequencies from folding into the speech.
        const from = Math.floor(i * step);
        const to = Math.max(from + 1, Math.floor((i + 1) * step));
        let sum = 0;
        for (let j = from; j < to; j++) sum += samples[j];
        view.setInt16(44 + i * 2, Math.max(-1, Math.min(1, sum / (to - from))) * 0x7fff, true);
    }
    const bytes = new Uint8Array(view.buffer);
    let binary = '';
    for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(binary);
}

export interface Recorder {
    /** Stops the microphone; a phrase in progress is still delivered. */
    stop: () => void;
    /** Stops the microphone and drops the phrase in progress. */
    cancel: () => void;
}

export const canRecord = (): boolean =>
    typeof AudioContext !== 'undefined' && Boolean(navigator.mediaDevices?.getUserMedia);

/** Rejects like `getUserMedia` does when the microphone is blocked or missing. */
export async function openRecorder(handlers: {
    onClip: (wavBase64: string) => void;
    onSpeaking: (speaking: boolean) => void;
    /** The system took the microphone away (phone call, another app). */
    onLost: () => void;
}): Promise<Recorder> {
    // Created before the first await: iOS only lets a tap start audio.
    const context = new AudioContext();
    let stream: MediaStream;
    try {
        stream = await navigator.mediaDevices.getUserMedia({
            audio: { channelCount: 1, noiseSuppression: true, echoCancellation: true, autoGainControl: true },
        });
        await context.resume();
    } catch (err) {
        void context.close();
        throw err;
    }

    const detector = new PhraseDetector(context.sampleRate);
    const source = context.createMediaStreamSource(stream);
    // Deprecated, but the only capture node that needs no separate worklet file and works in every browser here.
    const node = context.createScriptProcessor(BLOCK_SIZE, 1, 1);
    let speaking = false;
    const deliver = (phrase: Float32Array | null) => {
        if (phrase) handlers.onClip(encodeWav(phrase, context.sampleRate));
        if (speaking !== detector.speaking) handlers.onSpeaking(speaking = detector.speaking);
    };
    node.onaudioprocess = event => deliver(detector.push(new Float32Array(event.inputBuffer.getChannelData(0))));
    source.connect(node);
    node.connect(context.destination);

    const onVisible = () => { if (!document.hidden) void context.resume(); };
    document.addEventListener('visibilitychange', onVisible);

    let open = true;
    const close = (keepPhrase: boolean) => {
        if (!open) return;
        open = false;
        node.onaudioprocess = null;
        const phrase = detector.flush();
        deliver(keepPhrase ? phrase : null);
        document.removeEventListener('visibilitychange', onVisible);
        stream.getTracks().forEach(track => track.stop());
        void context.close();
    };
    stream.getAudioTracks()[0].onended = () => {
        close(true);
        handlers.onLost();
    };
    return { stop: () => close(true), cancel: () => close(false) };
}
