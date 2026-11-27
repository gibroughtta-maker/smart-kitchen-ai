import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import type { VercelRequest, VercelResponse } from '@vercel/node';

type Row = Record<string, unknown> | null;
const state: { business: Row; membership: Row; inserted: Row[]; updated: number } = {
    business: null, membership: null, inserted: [], updated: 0,
};

vi.mock('@supabase/supabase-js', () => ({
    createClient: () => ({
        auth: { getUser: async () => ({ data: { user: { id: 'u1' } }, error: null }) },
        from: (table: string) => {
            const chain = {
                select: () => chain,
                eq: () => chain,
                maybeSingle: async () => ({ data: table === 'businesses' ? state.business : state.membership, error: null }),
                insert: async (row: Record<string, unknown>) => { state.inserted.push(row); return { error: null }; },
                update: () => { state.updated++; return chain; },
            };
            return chain;
        },
    }),
}));

let handler: (req: VercelRequest, res: VercelResponse) => Promise<unknown>;

beforeAll(async () => {
    vi.stubEnv('SUPABASE_URL', 'http://db.test');
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'service');
    handler = (await import('../api/join-store')).default;
});

beforeEach(() => {
    state.business = { id: 'b1', name: 'Cafe', owner_id: 'owner' };
    state.membership = null;
    state.inserted = [];
    state.updated = 0;
});

async function join() {
    const res = { statusCode: 0, body: {} as Record<string, unknown> };
    const resObj = {
        status(code: number) { res.statusCode = code; return resObj; },
        json(body: Record<string, unknown>) { res.body = body; return resObj; },
    };
    const req = { method: 'POST', headers: { authorization: 'Bearer t' }, body: { code: 'abc123' } };
    // Only the members the handler uses are provided.
    await handler(req as unknown as VercelRequest, resObj as unknown as VercelResponse);
    return res;
}

describe('POST /api/join-store', () => {
    it('adds a new member as active staff', async () => {
        const res = await join();
        expect(res.statusCode).toBe(200);
        expect(state.inserted).toEqual([{ business_id: 'b1', user_id: 'u1', role: 'staff', status: 'active' }]);
    });

    it('leaves an existing active membership (e.g. a co-manager) untouched', async () => {
        state.membership = { id: 'm1', status: 'active' };
        const res = await join();
        expect(res.statusCode).toBe(200);
        expect(state.inserted).toHaveLength(0);
        expect(state.updated).toBe(0);
    });

    it('does not let a pending/suspended member reactivate with the code', async () => {
        state.membership = { id: 'm1', status: 'pending' };
        const res = await join();
        expect(res.statusCode).toBe(403);
        expect(state.updated).toBe(0);
    });
});
