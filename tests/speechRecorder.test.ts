import { describe, expect, it } from 'vitest';
import { encodeWav, PhraseDetector } from '../services/speechRecorder';

const RATE = 48_000;
const BLOCK = 4096;
const tone = (seconds: number, amplitude: number): Float32Array[] =>
    Array.from({ length: Math.round((seconds * RATE) / BLOCK) }, (_, b) =>
        Float32Array.from({ length: BLOCK }, (_, i) => amplitude * Math.sin((b * BLOCK + i) * 0.03)));
const run = (blocks: Float32Array[], detector = new PhraseDetector(RATE)) =>
    blocks.flatMap(b => { const phrase = detector.push(b); return phrase ? [phrase.length / RATE] : []; });

describe('PhraseDetector', () => {
    it('cuts one clip per phrase at the pauses', () => {
        const clips = run([...tone(1, 0), ...tone(2, 0.2), ...tone(1.2, 0), ...tone(1, 0.2), ...tone(1.2, 0)]);
        expect(clips).toHaveLength(2);
        expect(clips[0]).toBeGreaterThan(2);
        expect(clips[0]).toBeLessThan(3.5);
    });
    it('ignores silence, clicks and steady background noise', () => {
        expect(run(tone(10, 0.001))).toEqual([]);
        expect(run([...tone(1, 0), ...tone(0.1, 0.3), ...tone(2, 0)])).toEqual([]);
        // A fan that is on from the start may be sent once, then counts as background.
        expect(run(tone(60, 0.03)).length).toBeLessThanOrEqual(3);
    });
    it('still hears speech over a fan, and caps very long clips', () => {
        const detector = new PhraseDetector(RATE);
        run(tone(60, 0.03), detector);
        expect(run([...tone(2, 0.2), ...tone(1.5, 0.03)], detector)).toHaveLength(1);
        expect(Math.max(...run([...tone(1, 0), ...tone(30, 0.2)]))).toBeLessThan(12.2);
    });
    it('delivers the phrase in progress on flush', () => {
        const detector = new PhraseDetector(RATE);
        run([...tone(0.5, 0), ...tone(1, 0.2)], detector);
        expect(detector.flush()?.length).toBeGreaterThan(RATE);
        expect(detector.flush()).toBeNull();
    });
});

describe('encodeWav', () => {
    it('writes a 16 kHz mono WAV of the same duration', () => {
        const bytes = Uint8Array.from(atob(encodeWav(new Float32Array(44_100).fill(0.5), 44_100)), c => c.charCodeAt(0));
        const view = new DataView(bytes.buffer);
        expect(String.fromCharCode(...bytes.slice(0, 4))).toBe('RIFF');
        expect(view.getUint32(24, true)).toBe(16_000);
        expect(view.getUint32(40, true)).toBe(32_000);
        expect(bytes.length).toBe(44 + 32_000);
        expect(view.getInt16(44, true)).toBe(16_383);
    });
});
