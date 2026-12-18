import type { VercelRequest, VercelResponse } from '@vercel/node';
import { createClient } from '@supabase/supabase-js';
import { Client, credentials, Metadata } from '@grpc/grpc-js';
import protobuf from 'protobufjs';

/**
 * AI proxy: authenticated users -> NVIDIA NIM (OpenAI-compatible chat completions).
 * The key stays server-side (NVIDIA_API_KEY). The request helpers below are also used by the
 * Vite dev-server middleware in vite.config.ts.
 */

// ============ NIM REQUEST HELPERS ============

export const NIM_URL = 'https://integrate.api.nvidia.com/v1/chat/completions';
/**
 * Text + vision. Benchmarked 2026-11-27: recipes ~3.7s (5/5 valid JSON), menu photo ~1.5–2.5s;
 * super-vl-120b took ~45s and lightning-30b ~12s (text only) for the same recipe prompt.
 */
export const DEFAULT_NIM_MODEL = 'nvidia/nemotron-3.5-bolt-e4b';
/**
 * Speech to text fallback, used when Whisper (below) fails. 0.5-3s per sentence with reasoning off; its
 * word errors doubled in loud kitchen noise and it misheard most uncommon product names (2026-12-18 test).
 */
export const NIM_AUDIO_MODEL = 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning';
/**
 * For `smart` requests (voice stock updates, where "no, two boxes" and "put it in fridge 2" must be tied to the
 * right card), thinking off. Benchmark 2026-12-18 (18 spoken conversations x2; 38/40 after prompt fixes): super-vl-120b 34/36, median
 * 0.9s, max 3.3s; minimax-m3.1-flash 36/36 but median 3.4s, max 24s; ultra-550b 32/36; bolt-e4b 29/36;
 * lightning-30b 23/36; glm-5.3-flash times out; gemma-3-12b 404s. After `SMART_TIMEOUT_MS` the default answers.
 */
export const NIM_SMART_MODEL = 'nvidia/nemotron-3.5-super-vl-120b-a12b';
const SMART_TIMEOUT_MS = 5000;
/** ~45s of 16 kHz mono WAV. */
export const MAX_AUDIO_BASE64_CHARS = 2_000_000;
export const MAX_IMAGES = 4;
/** Upper bound on answer length a client can request (cost control). */
export const MAX_OUTPUT_TOKENS = 8192;
/** Upper bound on prompt size (cost control); the app's largest prompt, recipes over a big inventory, stays well under it. */
export const MAX_PROMPT_CHARS = 50_000;

/** `NVIDIA_MODEL` overrides everything; `NVIDIA_TEXT_MODEL` overrides it for text-only requests. */
export const pickNimModel = (req: AiRequest, env: Record<string, string | undefined>): string =>
    req.audio ? NIM_AUDIO_MODEL : (req.images.length ? undefined : env.NVIDIA_TEXT_MODEL) || env.NVIDIA_MODEL || DEFAULT_NIM_MODEL;

const ALLOWED_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
const MAX_IMAGE_SIZE_BYTES = 5 * 1024 * 1024;

export interface AiImage { base64: string; mimeType: string }
export interface AiRequest {
    prompt: string;
    images: AiImage[];
    /** Base64 WAV clip to listen to. */
    audio?: string;
    /** Use `NIM_SMART_MODEL`, falling back to the default model. */
    smart: boolean;
    temperature: number;
    topP: number;
    maxTokens: number;
    /** Set when the caller wants JSON back; the schema (Gemini- or JSON-Schema-style) is optional. */
    json: { schema: unknown } | null;
}

type Body = Record<string, unknown>;

const isRecord = (v: unknown): v is Body => typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (v: unknown, fallback: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);

function parseImage(v: unknown, index: number): AiImage | string {
    if (!isRecord(v) || typeof v.base64 !== 'string' || typeof v.mimeType !== 'string') {
        return `Image ${index + 1} is malformed`;
    }
    if (!ALLOWED_MIME_TYPES.includes(v.mimeType)) {
        return `Image ${index + 1}: invalid file type. Allowed: ${ALLOWED_MIME_TYPES.join(', ')}`;
    }
    // base64 length * 3/4 ≈ decoded bytes
    if (v.base64.length * 0.75 > MAX_IMAGE_SIZE_BYTES) {
        return `Image ${index + 1}: file too large. Maximum size: ${MAX_IMAGE_SIZE_BYTES / 1024 / 1024}MB`;
    }
    return { base64: v.base64, mimeType: v.mimeType };
}

/** Validates the client payload (`{ prompt, images | imageBase64+mimeType, config }`). Returns an error string when invalid. */
export function parseAiRequest(body: unknown): AiRequest | string {
    if (!isRecord(body)) return 'Invalid JSON body';
    const prompt = typeof body.prompt === 'string' ? body.prompt : '';
    if (prompt.length > MAX_PROMPT_CHARS) return `Prompt is too long (max ${MAX_PROMPT_CHARS} characters)`;

    const rawImages: unknown[] = Array.isArray(body.images)
        ? body.images.slice(0, MAX_IMAGES)
        : typeof body.imageBase64 === 'string'
            ? [{ base64: body.imageBase64, mimeType: body.mimeType }]
            : [];
    const images: AiImage[] = [];
    for (const [i, raw] of rawImages.entries()) {
        const parsed = parseImage(raw, i);
        if (typeof parsed === 'string') return parsed;
        images.push(parsed);
    }
    const audio = typeof body.audioBase64 === 'string' ? body.audioBase64 : undefined;
    if (body.audioBase64 !== undefined && !audio?.startsWith('UklGR')) return 'Audio must be a WAV clip'; // "RIFF"
    if (audio && audio.length > MAX_AUDIO_BASE64_CHARS) return 'Audio clip is too long';
    if (!prompt && images.length === 0) return 'Prompt is required';

    const config = isRecord(body.config) ? body.config : {};
    const schema = config.responseSchema ?? config.responseJsonSchema;
    const wantsJson = config.responseMimeType === 'application/json' || schema !== undefined;

    return {
        prompt,
        images,
        audio,
        smart: body.smart === true,
        temperature: num(config.temperature, 0.2),
        topP: num(config.topP, 0.95),
        maxTokens: Math.min(num(config.maxOutputTokens, 4096), MAX_OUTPUT_TOKENS),
        json: wantsJson ? { schema: schema === undefined ? null : toJsonSchema(schema) } : null,
    };
}

/** Gemini schemas use upper-case type names ("OBJECT"); JSON Schema wants lower-case. */
export function toJsonSchema(schema: unknown): unknown {
    if (Array.isArray(schema)) return schema.map(toJsonSchema);
    if (!isRecord(schema)) return schema;
    const out: Body = {};
    for (const [key, value] of Object.entries(schema)) {
        out[key] = key === 'type' && typeof value === 'string' ? value.toLowerCase() : toJsonSchema(value);
    }
    return out;
}

export function buildNimPayload(req: AiRequest, model: string) {
    const instructions = req.json
        ? req.json.schema
            ? `\n\nRespond with JSON only, no markdown, matching this JSON Schema:\n${JSON.stringify(req.json.schema)}`
            : '\n\nRespond with JSON only, no markdown.'
        : '';
    const text = { type: 'text' as const, text: req.prompt + instructions };
    const content = req.audio
        ? [{ type: 'input_audio' as const, input_audio: { data: req.audio, format: 'wav' } }, text]
        : req.images.length
        ? [
            ...req.images.map(img => ({
                type: 'image_url' as const,
                image_url: { url: `data:${img.mimeType};base64,${img.base64}` },
            })),
            text,
        ]
        : text.text;

    return {
        model,
        messages: [{ role: 'user', content }],
        temperature: req.temperature,
        top_p: req.topP,
        max_tokens: req.maxTokens,
        stream: false,
        ...(req.audio || model === NIM_SMART_MODEL ? { chat_template_kwargs: { enable_thinking: false } } : {}),
    };
}

/** Pulls the answer out of a chat-completions response, dropping reasoning blocks and ```json fences. */
export function extractText(data: unknown, json: boolean): string {
    const choices = isRecord(data) && Array.isArray(data.choices) ? data.choices : [];
    const first: unknown = choices[0];
    const message = isRecord(first) && isRecord(first.message) ? first.message : null;
    let text = message && typeof message.content === 'string' ? message.content : '';
    text = text.replace(/<think>[\s\S]*?<\/think>/g, '').trim();
    if (json) {
        const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
        if (fenced) text = fenced[1].trim();
    }
    return text;
}

/** `ok` false → `status`/`error` describe the upstream failure and `text` is empty. */
export interface NimResult { ok: boolean; text: string; status: number; error: string }

export async function callNim(req: AiRequest, apiKey: string, model: string, signal?: AbortSignal): Promise<NimResult> {
    const res = await fetch(NIM_URL, {
        method: 'POST',
        signal,
        headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
            Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify(buildNimPayload(req, model)),
    });
    if (!res.ok) {
        return { ok: false, text: '', status: res.status, error: (await res.text()).slice(0, 500) };
    }
    const data: unknown = await res.json();
    return { ok: true, text: extractText(data, req.json !== null), status: res.status, error: '' };
}

// ============ SPEECH TO TEXT (Whisper on NVIDIA Riva) ============

/**
 * OpenAI Whisper large v3 hosted by NVIDIA, reached over gRPC (the hosted speech models have no HTTP API).
 * Chosen 2026-12-18 over parakeet-ctc-1.1b, nemotron-asr-streaming and the omni model: fewest word errors
 * (2.6%, unchanged by loud fan noise; best on uncommon product names), ~0.3s per sentence. It can't be
 * given a vocabulary, and on noise or silence it invents "Okay." (see `cleanTranscript`).
 * Override with `NVIDIA_ASR_FUNCTION_ID` (ids: GET https://api.nvcf.nvidia.com/v2/nvcf/functions).
 */
export const RIVA_WHISPER_FUNCTION_ID = 'b702f636-f60c-4a3d-a6f4-f3568c13bd7d';
const RIVA_HOST = 'grpc.nvcf.nvidia.com:443';
const RIVA_TIMEOUT_MS = 15_000;
/** The part of NVIDIA's riva_asr.proto that offline recognition needs (github.com/nvidia-riva/common). */
const RIVA_SCHEMA = {"nested":{"nvidia":{"nested":{"riva":{"nested":{"asr":{"nested":{"RecognizeRequest":{"fields":{"config":{"type":"RecognitionConfig","id":1},"audio":{"type":"bytes","id":2}}},"RecognizeResponse":{"fields":{"results":{"rule":"repeated","type":"SpeechRecognitionResult","id":1}}},"RecognitionConfig":{"fields":{"encoding":{"type":"nvidia.riva.AudioEncoding","id":1},"sampleRateHertz":{"type":"int32","id":2},"languageCode":{"type":"string","id":3},"maxAlternatives":{"type":"int32","id":4},"profanityFilter":{"type":"bool","id":5},"speechContexts":{"rule":"repeated","type":"SpeechContext","id":6},"audioChannelCount":{"type":"int32","id":7},"enableWordTimeOffsets":{"type":"bool","id":8},"enableAutomaticPunctuation":{"type":"bool","id":11},"enableSeparateRecognitionPerChannel":{"type":"bool","id":12},"model":{"type":"string","id":13},"verbatimTranscripts":{"type":"bool","id":14}}},"SpeechContext":{"fields":{"phrases":{"rule":"repeated","type":"string","id":1},"boost":{"type":"float","id":4}}},"SpeechRecognitionResult":{"fields":{"alternatives":{"rule":"repeated","type":"SpeechRecognitionAlternative","id":1},"channelTag":{"type":"int32","id":2},"audioProcessed":{"type":"float","id":3}}},"SpeechRecognitionAlternative":{"fields":{"transcript":{"type":"string","id":1},"confidence":{"type":"float","id":2},"languageCode":{"rule":"repeated","type":"string","id":4}}},"RivaSpeechRecognition":{"methods":{"Recognize":{"requestType":"RecognizeRequest","responseType":"RecognizeResponse"}}}}},"AudioEncoding":{"values":{"ENCODING_UNSPECIFIED":0,"LINEAR_PCM":1}}}}}}}};

const rivaTypes = protobuf.Root.fromJSON(RIVA_SCHEMA);
const RecognizeRequest = rivaTypes.lookupType('nvidia.riva.asr.RecognizeRequest');
const RecognizeResponse = rivaTypes.lookupType('nvidia.riva.asr.RecognizeResponse');
let rivaClient: Client | null = null;

/** 16-bit PCM samples and their rate from a mono WAV clip; null for anything else. */
export function readWav(wav: Buffer): { pcm: Buffer; sampleRate: number } | null {
    if (wav.length < 12 || wav.toString('latin1', 0, 4) !== 'RIFF' || wav.toString('latin1', 8, 12) !== 'WAVE') return null;
    let sampleRate = 0;
    for (let at = 12; at + 8 <= wav.length;) {
        const id = wav.toString('latin1', at, at + 4);
        const size = wav.readUInt32LE(at + 4);
        if (id === 'fmt ' && at + 24 <= wav.length) {
            const pcm16Mono = wav.readUInt16LE(at + 8) === 1 && wav.readUInt16LE(at + 10) === 1 && wav.readUInt16LE(at + 22) === 16;
            if (!pcm16Mono) return null;
            sampleRate = wav.readUInt32LE(at + 12);
        }
        if (id === 'data') return sampleRate ? { pcm: wav.subarray(at + 8, Math.min(wav.length, at + 8 + size)), sampleRate } : null;
        at += 8 + size + (size % 2);
    }
    return null;
}

/** Whisper's answers to noise and silence ("Okay.", "Thank you.", ".") are dropped; "2. Bags of" -> "2 bags of". */
export function cleanTranscript(text: string): string {
    const t = text.trim().replace(/\b(\d+)\.\s+([A-Z])(?=[a-z]+ of\b)/g, (_, n: string, c: string) => `${n} ${c.toLowerCase()}`);
    return /^(okay|ok|thank you( very much)?|thanks( for watching)?|you|bye)?[\s.,!?]*$/i.test(t) ? '' : t;
}

const transcriptsOf = (response: unknown): string[] => {
    const results = isRecord(response) && Array.isArray(response.results) ? response.results : [];
    return results.map((result: unknown) => {
        const alternatives = isRecord(result) && Array.isArray(result.alternatives) ? result.alternatives : [];
        const best: unknown = alternatives[0];
        return isRecord(best) && typeof best.transcript === 'string' ? best.transcript : '';
    });
};

/** English speech in a base64 WAV clip -> text ('' when nobody spoke). Rejects on any failure. */
export function transcribeWithRiva(wavBase64: string, apiKey: string, functionId = RIVA_WHISPER_FUNCTION_ID): Promise<string> {
    const audio = readWav(Buffer.from(wavBase64, 'base64'));
    if (!audio) return Promise.reject(new Error('Audio is not 16-bit mono PCM WAV'));
    const client = (rivaClient ??= new Client(RIVA_HOST, credentials.createSsl()));
    const metadata = new Metadata();
    metadata.set('function-id', functionId);
    metadata.set('authorization', `Bearer ${apiKey}`);
    const request = {
        config: { encoding: 'LINEAR_PCM', sampleRateHertz: audio.sampleRate, languageCode: 'en-US', maxAlternatives: 1, audioChannelCount: 1, enableAutomaticPunctuation: true },
        audio: audio.pcm,
    };
    return new Promise((resolve, reject) => {
        client.makeUnaryRequest(
            '/nvidia.riva.asr.RivaSpeechRecognition/Recognize',
            (value: typeof request) => Buffer.from(RecognizeRequest.encode(RecognizeRequest.fromObject(value)).finish()),
            (bytes: Buffer): unknown => RecognizeResponse.toObject(RecognizeResponse.decode(bytes), { defaults: true }),
            request,
            metadata,
            { deadline: Date.now() + RIVA_TIMEOUT_MS },
            (err, response) => (err ? reject(err) : resolve(cleanTranscript(transcriptsOf(response).join(' ')))),
        );
    });
}

export interface AiAnswer extends NimResult {
    /** Which model answered; for recorded speech this tells whether Whisper or the fallback was used. */
    engine: string;
}

/**
 * Answers a validated request: speech goes to Whisper (falling back to the omni model), `smart` text to
 * `NIM_SMART_MODEL` (falling back to the default), the rest to NIM.
 */
export async function answerAiRequest(
    req: AiRequest, apiKey: string, env: Record<string, string | undefined>, transcribe = transcribeWithRiva,
): Promise<AiAnswer> {
    if (req.audio) {
        try {
            const text = await transcribe(req.audio, apiKey, env.NVIDIA_ASR_FUNCTION_ID || RIVA_WHISPER_FUNCTION_ID);
            return { ok: true, text, status: 200, error: '', engine: 'whisper' };
        } catch (err) {
            console.error('[AI] Whisper failed, using the omni model instead:', err instanceof Error ? err.message.slice(0, 200) : err);
        }
    }
    if (req.smart && !req.audio && !req.images.length) {
        try {
            const result = await callNim(req, apiKey, NIM_SMART_MODEL, AbortSignal.timeout(SMART_TIMEOUT_MS));
            if (result.ok && result.text) return { ...result, engine: NIM_SMART_MODEL };
            console.error('[AI] Smart model failed, using the default model:', result.status, result.error.slice(0, 200));
        } catch (err) {
            console.error('[AI] Smart model failed, using the default model:', err instanceof Error ? err.message.slice(0, 200) : err);
        }
    }
    const model = pickNimModel(req, env);
    return { ...(await callNim(req, apiKey, model)), engine: model };
}

// ============ HTTP HANDLER ============

const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
const supabaseAnonKey = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

const getAllowedOrigin = (origin: string | undefined): string | null => {
    const allowedOrigins = [
        'https://guka.co.uk',
        'https://www.guka.co.uk',
        'https://smart-kitchen-ai.vercel.app',
    ];
    if (origin && allowedOrigins.includes(origin)) return origin;
    if (origin && (origin.includes('smart-kitchen') || origin.includes('guka')) && origin.endsWith('.vercel.app')) {
        return origin;
    }
    return null;
};

// Simple in-memory rate limiting (per serverless instance)
const rateLimitStore = new Map<string, { count: number; resetTime: number }>();
const RATE_LIMIT_WINDOW_MS = 60 * 1000;
/** Voice stock updates on phones without speech recognition use two requests per sentence. */
const RATE_LIMIT_MAX_REQUESTS = 40;

const checkRateLimit = (userId: string): { allowed: boolean; remaining: number } => {
    const now = Date.now();
    const record = rateLimitStore.get(userId);
    if (!record || now > record.resetTime) {
        rateLimitStore.set(userId, { count: 1, resetTime: now + RATE_LIMIT_WINDOW_MS });
        return { allowed: true, remaining: RATE_LIMIT_MAX_REQUESTS - 1 };
    }
    if (record.count >= RATE_LIMIT_MAX_REQUESTS) return { allowed: false, remaining: 0 };
    record.count++;
    return { allowed: true, remaining: RATE_LIMIT_MAX_REQUESTS - record.count };
};

export default async function handler(req: VercelRequest, res: VercelResponse) {
    const allowedOrigin = getAllowedOrigin(req.headers.origin);
    if (allowedOrigin) {
        res.setHeader('Access-Control-Allow-Origin', allowedOrigin);
        res.setHeader('Access-Control-Allow-Credentials', 'true');
    }
    if (req.method === 'OPTIONS') {
        res.setHeader('Access-Control-Allow-Methods', 'POST,OPTIONS');
        res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
        return res.status(200).end();
    }
    if (req.method !== 'POST') return res.status(405).json({ error: 'Method Not Allowed' });

    try {
        const authHeader = req.headers.authorization;
        if (!authHeader) return res.status(401).json({ error: 'Authentication required' });

        if (!supabaseUrl || !supabaseAnonKey) {
            console.error('[AI] Supabase env vars missing');
            return res.status(500).json({ error: 'Service configuration error' });
        }

        const supabase = createClient(supabaseUrl, supabaseAnonKey);
        const { data: { user }, error: authError } = await supabase.auth.getUser(authHeader.replace('Bearer ', ''));
        if (authError || !user) return res.status(401).json({ error: 'Invalid or expired session' });

        // AI spends our NVIDIA quota: only people who own or work in a store may use it.
        const asUser = createClient(supabaseUrl, supabaseAnonKey, { global: { headers: { Authorization: authHeader } } });
        const [owned, memberOf] = await Promise.all([
            asUser.from('businesses').select('id').eq('owner_id', user.id).limit(1),
            asUser.from('business_members').select('id').eq('user_id', user.id).eq('status', 'active').limit(1),
        ]);
        if (owned.error || memberOf.error) {
            console.error('[AI] Store access check failed', owned.error ?? memberOf.error);
            return res.status(500).json({ error: 'Could not verify store access' });
        }
        if (!owned.data?.length && !memberOf.data?.length) {
            return res.status(403).json({ error: 'Join a store to use AI features.' });
        }

        const { allowed, remaining } = checkRateLimit(user.id);
        res.setHeader('X-RateLimit-Remaining', remaining.toString());
        if (!allowed) return res.status(429).json({ error: 'Too many requests. Please wait a moment.' });

        const apiKey = process.env.NVIDIA_API_KEY;
        if (!apiKey) {
            console.error('[AI] NVIDIA_API_KEY is not set');
            return res.status(500).json({ error: 'AI service not configured' });
        }

        const parsed = parseAiRequest(req.body);
        if (typeof parsed === 'string') return res.status(400).json({ error: parsed });

        const result = await answerAiRequest(parsed, apiKey, process.env);
        if (!result.ok) {
            console.error('[AI] NIM error', { status: result.status, model: result.engine, images: parsed.images.length, error: result.error });
            return res.status(502).json({ error: 'AI service temporarily unavailable. Please try again.' });
        }
        return res.status(200).json({ text: result.text, engine: result.engine });
    } catch (error) {
        console.error('[AI] Handler error:', error);
        return res.status(500).json({ error: 'An unexpected error occurred' });
    }
}
