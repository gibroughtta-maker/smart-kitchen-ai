import { describe, it, expect } from 'vitest';
import { dayKeyOf, dayLabel, groupByDay, toLocalDayKey } from '../utils/dateGroups';

const NOW = new Date(2026, 10, 26, 15, 0); // 26 Nov 2026, local time

describe('dateGroups', () => {
    it('uses plain DATE strings as-is (no UTC shift)', () => {
        expect(dayKeyOf('2026-11-25')).toBe('2026-11-25');
    });

    it('converts timestamps to the local day', () => {
        const local = new Date(2026, 10, 26, 0, 30);
        expect(dayKeyOf(local.toISOString())).toBe(toLocalDayKey(local));
    });

    it('labels today, yesterday, older days and other years', () => {
        expect(dayLabel('2026-11-26', NOW)).toBe('Today');
        expect(dayLabel('2026-11-25', NOW)).toBe('Yesterday');
        expect(dayLabel('2026-11-23', NOW)).toBe('Mon 23 Nov');
        expect(dayLabel('2025-12-31', NOW)).toBe('Wed 31 Dec 2025');
    });

    it('groups newest day first, keeps item order, puts undated last', () => {
        const items = [
            { id: 'a', d: '2026-11-25' },
            { id: 'b', d: null },
            { id: 'c', d: '2026-11-26' },
            { id: 'd', d: '2026-11-25' },
        ];
        const groups = groupByDay(items, i => i.d, NOW);
        expect(groups.map(g => g.label)).toEqual(['Today', 'Yesterday', 'No date']);
        expect(groups[1].items.map(i => i.id)).toEqual(['a', 'd']);
        expect(groups[2].items.map(i => i.id)).toEqual(['b']);
    });
});
