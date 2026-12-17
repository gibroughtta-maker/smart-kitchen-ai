import { describe, it, expect } from 'vitest';
import {
    buildNimPayload, DEFAULT_NIM_MODEL, extractText, MAX_AUDIO_BASE64_CHARS, NIM_AUDIO_MODEL, parseAiRequest, pickNimModel, toJsonSchema,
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
