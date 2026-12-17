import type { VercelRequest, VercelResponse } from '@vercel/node';
import { createClient } from '@supabase/supabase-js';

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
 * Speech to text (English). The only audio model open to this key; 0.5-1s per sentence with reasoning off,
 * and it answers with empty content when nobody speaks (2026-12-17). Its Chinese is unusable.
 */
export const NIM_AUDIO_MODEL = 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning';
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
        ...(req.audio ? { chat_template_kwargs: { enable_thinking: false } } : {}),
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

export async function callNim(req: AiRequest, apiKey: string, model: string): Promise<NimResult> {
    const res = await fetch(NIM_URL, {
        method: 'POST',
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

        const model = pickNimModel(parsed, process.env);
        const result = await callNim(parsed, apiKey, model);
        if (!result.ok) {
            console.error('[AI] NIM error', { status: result.status, model, images: parsed.images.length, error: result.error });
            return res.status(502).json({ error: 'AI service temporarily unavailable. Please try again.' });
        }
        return res.status(200).json({ text: result.text });
    } catch (error) {
        console.error('[AI] Handler error:', error);
        return res.status(500).json({ error: 'An unexpected error occurred' });
    }
}
