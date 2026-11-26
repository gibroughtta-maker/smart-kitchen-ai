/** Local calendar-day helpers for grouping list items by date. */

const pad = (n: number) => String(n).padStart(2, '0');

/** Local YYYY-MM-DD for a Date. */
export const toLocalDayKey = (d: Date): string =>
    `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** Day key for a DB value: plain DATE strings are used as-is, timestamps are converted to local time. */
export const dayKeyOf = (value: string): string =>
    /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : toLocalDayKey(new Date(value));

const keyToDate = (key: string): Date => {
    const [y, m, d] = key.split('-').map(Number);
    return new Date(y, m - 1, d);
};

/** "Today", "Yesterday", or e.g. "Wed 25 Nov" (year added when not the current year). */
export function dayLabel(key: string, now: Date = new Date()): string {
    const today = toLocalDayKey(now);
    const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
    if (key === today) return 'Today';
    if (key === toLocalDayKey(yesterday)) return 'Yesterday';
    const date = keyToDate(key);
    const label = `${WEEKDAYS[date.getDay()]} ${date.getDate()} ${MONTHS[date.getMonth()]}`;
    return date.getFullYear() === now.getFullYear() ? label : `${label} ${date.getFullYear()}`;
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** Local HH:MM for a timestamp. */
export const timeOf = (value: string): string => {
    const d = new Date(value);
    return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

export interface DayGroup<T> {
    key: string;
    label: string;
    items: T[];
}

/** Groups items by local day, newest day first. Items without a date go last under "No date". */
export function groupByDay<T>(items: T[], getDate: (item: T) => string | null | undefined, now: Date = new Date()): DayGroup<T>[] {
    const groups = new Map<string, T[]>();
    for (const item of items) {
        const value = getDate(item);
        const key = value ? dayKeyOf(value) : '';
        const list = groups.get(key);
        if (list) list.push(item);
        else groups.set(key, [item]);
    }
    return Array.from(groups.entries())
        .sort(([a], [b]) => (a === '' ? 1 : b === '' ? -1 : b.localeCompare(a)))
        .map(([key, list]) => ({ key, label: key ? dayLabel(key, now) : 'No date', items: list }));
}
