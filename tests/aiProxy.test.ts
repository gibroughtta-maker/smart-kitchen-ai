import { describe, it, expect, vi } from 'vitest';
import {
    answerAiRequest, NIM_SMART_MODEL, buildNimPayload, cleanTranscript, DEFAULT_NIM_MODEL, readWav, extractText, MAX_AUDIO_BASE64_CHARS, NIM_AUDIO_MODEL, parseAiRequest, pickNimModel, toJsonSchema,
} from '../api/ai';

describe('AI proxy (NVIDIA NIM)', () => {
    it('turns a Gemini-style image + schema request into a chat-completions payload', () => {
        const parsed = parseAiRequest({
            prompt: 'Read this menu',
            imageBase64: 'aGVsbG8=',
            mimeType: 'image/png',
            config: { responseMimeType: 'application/json', responseSchema: { type: 'ARRAY', items: { type: 'OBJECT' } }, temperature: 0 },
        });
        if (typeof parsed === 'string') throw new Error(parsed);

        const payload = buildNimPayload(parsed, 'some/model');
        expect(payload.model).toBe('some/model');
        expect(payload.temperature).toBe(0);
        const content = payload.messages[0].content;
        if (typeof content === 'string') throw new Error('expected multimodal content');
        expect(content[0]).toEqual({ type: 'image_url', image_url: { url: 'data:image/png;base64,aGVsbG8=' } });
        expect(content[1]).toMatchObject({ type: 'text' });
        expect(JSON.stringify(content[1])).toContain('{\\"type\\":\\"array\\",\\"items\\":{\\"type\\":\\"object\\"}}');
    });

    it('sends WAV clips to the audio model with reasoning off, and rejects other audio', () => {
        const parsed = parseAiRequest({ prompt: 'Transcribe', audioBase64: 'UklGRabc' });
        if (typeof parsed === 'string') throw new Error(parsed);
        expect(pickNimModel(parsed, { NVIDIA_MODEL: 'x' })).toBe(NIM_AUDIO_MODEL);
        const payload = buildNimPayload(parsed, NIM_AUDIO_MODEL);
        expect(payload).toMatchObject({ chat_template_kwargs: { enable_thinking: false } });
        expect(payload.messages[0].content).toEqual([
            { type: 'input_audio', input_audio: { data: 'UklGRabc', format: 'wav' } },
            { type: 'text', text: 'Transcribe' },
        ]);
        expect(parseAiRequest({ prompt: 'x', audioBase64: 'SUQz' })).toMatch(/WAV/);
        expect(parseAiRequest({ prompt: 'x', audioBase64: 5 })).toMatch(/WAV/);
        expect(parseAiRequest({ prompt: 'x', audioBase64: 'UklGR'.padEnd(MAX_AUDIO_BASE64_CHARS + 1, 'A') })).toMatch(/too long/);
    });

    it('reads 16-bit mono WAV and refuses other audio', () => {
        const wav = (format: number, channels: number, bits: number) => {
            const b = Buffer.alloc(48);
            b.write('RIFF', 0); b.writeUInt32LE(40, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16);
            b.writeUInt16LE(format, 20); b.writeUInt16LE(channels, 22); b.writeUInt32LE(16000, 24); b.writeUInt16LE(bits, 34);
            b.write('data', 36); b.writeUInt32LE(4, 40); b.writeInt16LE(7, 44); b.writeInt16LE(-7, 46);
            return b;
        };
        expect(readWav(wav(1, 1, 16))).toEqual({ pcm: Buffer.from([7, 0, 0xf9, 0xff]), sampleRate: 16000 });
        expect(readWav(wav(1, 2, 16))).toBeNull();
        expect(readWav(wav(3, 1, 32))).toBeNull();
        expect(readWav(Buffer.from('not a wav file'))).toBeNull();
    });

    it("drops Whisper's answers to noise and silence", () => {
        expect(['Okay.', ' . ', 'Thank you.', 'you', '']).toEqual(['Okay.', ' . ', 'Thank you.', 'you', ''].filter(t => cleanTranscript(t) === ''));
        expect(cleanTranscript(' Okay, two bags of flour. ')).toBe('Okay, two bags of flour.');
        expect(cleanTranscript('2. Bags of pork in the freezer. 3. Boxes of salt.')).toBe('2 bags of pork in the freezer. 3 boxes of salt.');
        expect(cleanTranscript('We have 3. Mayo is out.')).toBe('We have 3. Mayo is out.');
    });

    it('transcribes speech with Whisper and falls back to the omni model when it fails', async () => {
        const parsed = parseAiRequest({ prompt: 'Transcribe', audioBase64: 'UklGRabc' });
        if (typeof parsed === 'string') throw new Error(parsed);
        await expect(answerAiRequest(parsed, 'k', {}, async () => 'two eggs')).resolves.toMatchObject({ ok: true, text: 'two eggs', engine: 'whisper' });

        const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
        const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ choices: [{ message: { content: 'two eggs' } }] })));
        const answer = await answerAiRequest(parsed, 'k', {}, () => Promise.reject(new Error('NOT_FOUND')));
        expect(answer).toMatchObject({ ok: true, text: 'two eggs', engine: NIM_AUDIO_MODEL });
        expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body)).model).toBe(NIM_AUDIO_MODEL);
        fetchMock.mockRestore();
        error.mockRestore();
    });

    it('sends smart requests to the stronger model with thinking off, falling back to the default', async () => {
        const parsed = parseAiRequest({ prompt: 'no two boxes', smart: true });
        if (typeof parsed === 'string') throw new Error(parsed);
        expect(buildNimPayload(parsed, NIM_SMART_MODEL).chat_template_kwargs).toEqual({ enable_thinking: false });
        const answer = (text: string, status = 200) => new Response(status === 200 ? JSON.stringify({ choices: [{ message: { content: text } }] }) : 'busy', { status });
        const models = (mock: { mock: { calls: unknown[][] } }) => mock.mock.calls.map(c => JSON.parse(String((c[1] as RequestInit).body)).model);

        let fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(answer('[]'));
        await expect(answerAiRequest(parsed, 'k', {})).resolves.toMatchObject({ text: '[]', engine: NIM_SMART_MODEL });
        fetchMock.mockRestore();

        const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
        fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(answer('', 429)).mockResolvedValueOnce(answer('[1]'));
        await expect(answerAiRequest(parsed, 'k', {})).resolves.toMatchObject({ text: '[1]', engine: DEFAULT_NIM_MODEL });
        expect(models(fetchMock)).toEqual([NIM_SMART_MODEL, DEFAULT_NIM_MODEL]);
        fetchMock.mockRestore();
        error.mockRestore();

        const plain = parseAiRequest({ prompt: 'recipe' });
        expect(typeof plain !== 'string' && plain.smart).toBe(false);
    });

    it('sends plain-text prompts as a string and asks for no JSON', () => {
        const parsed = parseAiRequest({ prompt: 'Kitchen hack for onions' });
        if (typeof parsed === 'string') throw new Error(parsed);
        expect(parsed.json).toBeNull();
        expect(buildNimPayload(parsed, 'm').messages[0].content).toBe('Kitchen hack for onions');
    });

    it('rejects bad input', () => {
        expect(parseAiRequest(null)).toBe('Invalid JSON body');
        expect(parseAiRequest({})).toBe('Prompt is required');
        expect(parseAiRequest({ prompt: 'x'.repeat(50_001) })).toMatch(/too long/);
        expect(typeof parseAiRequest({ prompt: 'x'.repeat(50_000) })).not.toBe('string');
        const huge = parseAiRequest({ prompt: 'x', config: { maxOutputTokens: 1_000_000 } });
        expect(typeof huge !== 'string' && huge.maxTokens).toBe(8192);
        expect(parseAiRequest({ prompt: 'x', images: [{ base64: 'a', mimeType: 'application/pdf' }] })).toMatch(/invalid file type/);
    });

    it('extracts JSON from fenced, reasoning-prefixed answers', () => {
        const data = { choices: [{ message: { content: '<think>hmm</think>\n```json\n[{"name":"Rice"}]\n```' } }] };
        expect(extractText(data, true)).toBe('[{"name":"Rice"}]');
        expect(extractText({ choices: [] }, true)).toBe('');
    });

    it('picks the model from env overrides, text override only for text requests', () => {
        const text = parseAiRequest({ prompt: 'hi' });
        const image = parseAiRequest({ prompt: 'hi', images: [{ base64: 'aGk=', mimeType: 'image/jpeg' }] });
        if (typeof text === 'string' || typeof image === 'string') throw new Error('parse failed');
        expect(pickNimModel(text, {})).toBe(DEFAULT_NIM_MODEL);
        expect(pickNimModel(image, {})).toBe(DEFAULT_NIM_MODEL);
        const env = { NVIDIA_MODEL: 'x/vl', NVIDIA_TEXT_MODEL: 'x/text' };
        expect(pickNimModel(text, env)).toBe('x/text');
        expect(pickNimModel(image, env)).toBe('x/vl');
    });

    it('lower-cases nested schema types only', () => {
        expect(toJsonSchema({ type: 'OBJECT', properties: { type: { type: 'STRING', enum: ['A'] } } }))
            .toEqual({ type: 'object', properties: { type: { type: 'string', enum: ['A'] } } });
    });
});
