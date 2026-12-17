/** Units stock can be counted in, and conversion between the ones that measure the same thing. */

export const STOCK_UNITS = ['kg', 'g', 'L', 'ml', 'pcs', 'lb', 'oz', 'jar', 'tub', 'container', 'bottle', 'box', 'bag', 'can', 'pack', 'tray'];

const UNIT_ALIASES: Record<string, string> = {
    kilo: 'kg', kilogram: 'kg', kilogramme: 'kg', kg: 'kg',
    gram: 'g', gramme: 'g', g: 'g', gr: 'g',
    litre: 'L', liter: 'L', l: 'L',
    millilitre: 'ml', milliliter: 'ml', ml: 'ml', mil: 'ml',
    pound: 'lb', lb: 'lb',
    ounce: 'oz', oz: 'oz',
    piece: 'pcs', pc: 'pcs', unit: 'pcs', each: 'pcs',
    tin: 'can', packet: 'pack',
};

/** Units that convert into each other, as multiples of the smallest one. */
const CONVERTIBLE: Record<string, number>[] = [
    { g: 1, kg: 1000, oz: 28.3495, lb: 453.592 },
    { ml: 1, L: 1000 },
    { pcs: 1, dozen: 12 },
];

/** Keeps float noise (0.1 + 0.2) out of stored quantities. */
export const roundQuantity = (n: number) => Math.round(n * 1000) / 1000;

export const singular = (word: string): string => {
    if (/(ches|shes|xes|sses|oes)$/.test(word)) return word.slice(0, -2);
    if (/ies$/.test(word)) return `${word.slice(0, -3)}y`;
    return /[^s]s$/.test(word) ? word.slice(0, -1) : word;
};

export function normalizeUnit(unit: string): string {
    const u = singular(unit.trim().toLowerCase());
    return UNIT_ALIASES[u] ?? u;
}

/** Converts between units, or returns null when they can't be converted (e.g. boxes -> g). */
export function convertQuantity(value: number, from: string, to: string): number | null {
    const a = normalizeUnit(from);
    const b = normalizeUnit(to);
    if (a === b) return value;
    const group = CONVERTIBLE.find(g => a in g && b in g);
    return group ? roundQuantity((value * group[a]) / group[b]) : null;
}

/** How much one tap on +/- changes a quantity. */
export function quantityStep(unit: string): number {
    const u = normalizeUnit(unit);
    if (u === 'g' || u === 'ml') return 100;
    return u === 'kg' || u === 'L' || u === 'lb' ? 0.5 : 1;
}
