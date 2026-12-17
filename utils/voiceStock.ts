/**
 * Spoken stock updates ("three litres of milk left, two new bags of flour") -> inventory changes.
 * The AI only extracts what was said; matching, unit conversion and arithmetic happen here.
 */
import { InventoryItem } from '../types';

export type SpokenAction = 'set' | 'add' | 'remove';

/** One update as extracted by the AI; `unit` is '' when none was spoken. */
export interface SpokenUpdate {
    item: string;
    action: SpokenAction;
    value: number;
    unit: string;
}

/** A reviewed-before-saving change to one inventory item. */
export interface StockChange {
    /** Item id, or `new:<name>` for an item that isn't in the inventory yet. */
    key: string;
    itemId: string | null;
    name: string;
    location: string;
    unit: string;
    current: number;
    /** 'set' replaces the quantity with `amount`; 'delta' adds `amount` (may be negative). */
    mode: 'set' | 'delta';
    /** null = the spoken unit doesn't convert to the item's unit, so the user has to type the quantity. */
    amount: number | null;
    /** What was said, shown while `amount` is null. */
    said: string;
}

const UNIT_ALIASES: Record<string, string> = {
    kilo: 'kg', kilogram: 'kg', kilogramme: 'kg', kg: 'kg',
    gram: 'g', gramme: 'g', g: 'g', gr: 'g',
    litre: 'L', liter: 'L', l: 'L',
    millilitre: 'ml', milliliter: 'ml', ml: 'ml', mil: 'ml',
    pound: 'lb', lb: 'lb',
    ounce: 'oz', oz: 'oz',
    piece: 'pcs', pc: 'pcs', unit: 'pcs', each: 'pcs',
};

/** Units that convert into each other, as multiples of the smallest one. */
const CONVERTIBLE: Record<string, number>[] = [
    { g: 1, kg: 1000, oz: 28.3495, lb: 453.592 },
    { ml: 1, L: 1000 },
    { pcs: 1, dozen: 12 },
];

const round = (n: number) => Math.round(n * 1000) / 1000;

const singular = (word: string): string => {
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
    return group ? round((value * group[a]) / group[b]) : null;
}

export const nameKey = (name: string) => name.trim().toLowerCase().split(/\s+/).map(singular).join(' ');

/** The item's quantity once the change is applied; null while the user still has to type it. */
export function resultQuantity(change: Pick<StockChange, 'mode' | 'amount' | 'current'>): number | null {
    if (change.amount === null) return null;
    return change.mode === 'set' ? change.amount : Math.max(0, round(change.current + change.amount));
}

function toChange(update: SpokenUpdate, inventory: InventoryItem[]): StockChange {
    const key = nameKey(update.item);
    const match = inventory.find(i => nameKey(i.name) === key);
    const mode = update.action === 'set' ? 'set' as const : 'delta' as const;
    const said = `${update.value} ${update.unit}`.trim();
    const signed = (n: number | null) => (n !== null && update.action === 'remove' ? -n : n);

    if (match) {
        const unit = match.quantityUnit || 'pcs';
        // "None left" is zero in any unit.
        const converted = !update.unit || update.value === 0 ? update.value : convertQuantity(update.value, update.unit, unit);
        return {
            key: match.id, itemId: match.id, name: match.name, location: match.location, unit,
            current: match.quantityValue ?? 0, mode, amount: signed(converted), said,
        };
    }

    const spoken = normalizeUnit(update.unit || 'pcs');
    const unit = spoken === 'dozen' ? 'pcs' : spoken;
    return {
        key: `new:${key}`, itemId: null, name: update.item.trim(), location: '', unit,
        current: 0, mode, amount: signed(convertQuantity(update.value, spoken, unit)), said,
    };
}

/** Combines a new change with an earlier one for the same item: a count replaces it, "+2" adds to it. */
function combine(earlier: StockChange, next: StockChange): StockChange {
    if (next.mode === 'set' || next.amount === null || earlier.amount === null) return next;
    // A new item can be heard in another unit the second time.
    const delta = convertQuantity(next.amount, next.unit, earlier.unit);
    if (delta === null) return { ...next, unit: earlier.unit, amount: null };
    const amount = round(earlier.amount + delta);
    return { ...earlier, amount: earlier.mode === 'set' ? Math.max(0, amount) : amount };
}

/** Adds spoken updates to the list of pending changes, one entry per item, newest first. */
export function mergeUpdates(changes: StockChange[], updates: SpokenUpdate[], inventory: InventoryItem[]): StockChange[] {
    return updates.reduce((list, update) => {
        const next = toChange(update, inventory);
        const earlier = list.find(c => c.key === next.key);
        return [earlier ? combine(earlier, next) : next, ...list.filter(c => c.key !== next.key)];
    }, changes);
}

// ============ AI PROMPT / ANSWER ============

export const SPOKEN_UPDATES_SCHEMA = {
    type: 'ARRAY',
    items: {
        type: 'OBJECT',
        properties: {
            heard: { type: 'STRING' },
            said: { type: 'STRING' },
            match: { type: 'STRING' },
            action: { type: 'STRING', enum: ['set', 'add', 'remove'] },
            value: { type: 'NUMBER' },
            unit: { type: 'STRING' },
        },
        required: ['heard', 'said', 'match', 'action', 'value', 'unit'],
    },
};

/** Units are asked for as "none" rather than "": the model tends to drop the empty value, which breaks the JSON. */
export function buildStockSpeechPrompt(speech: string, itemNames: string[]): string {
    return `You turn a kitchen worker's spoken stock count into a list of updates. The text comes from speech recognition, so words may be misheard.

Step 1: list EVERY product mentioned with a quantity, whether or not it is in the inventory below.
Step 2: for each one, look for the same product in the inventory.

INVENTORY:
${itemNames.map(n => `- ${n}`).join('\n') || '(empty)'}

FIELDS:
- "heard": the exact words about this one product, copied from the speech. Take the product, value and unit from these words only.
- "said": short singular name of the product that was said.
- "match": the inventory name for the same product (synonym, plural or misheard), copied exactly. "" if the inventory does not have it.
- "action": "set" for a count of what is there now ("three left", "we have two", "there are five", or just "five"). "add" for stock coming in ("two new bags", "got ten more", "delivered"). "remove" for stock used or thrown away ("used two", "threw away one"). When a delivery is announced ("delivery came in", "just arrived"), everything listed with it is "add".
- None left ("out of", "no more", "finished", "run out") is "set" with value 0.
- "value": the number spoken ("half" = 0.5, "two and a half" = 2.5, "a" = 1). Do not convert units.
- "unit": the unit spoken, singular (kg, g, L, ml, bottle, box, bag, can, dozen...). "none" if no unit was spoken; never guess one.

If the speaker corrects themselves, return only the corrected update. Talk that is not about stock gives []. Always return an array.

EXAMPLES (for an inventory of "Cheddar", "Olive oil"):
"half a kilo of cheddar and a dozen bread rolls" -> [{"heard":"half a kilo of cheddar","said":"cheddar","match":"Cheddar","action":"set","value":0.5,"unit":"kg"},{"heard":"a dozen bread rolls","said":"bread roll","match":"","action":"set","value":1,"unit":"dozen"}]
"three more onions came in and we finished the olive oil" -> [{"heard":"three more onions came in","said":"onion","match":"","action":"add","value":3,"unit":"none"},{"heard":"we finished the olive oil","said":"olive oil","match":"Olive oil","action":"set","value":0,"unit":"none"}]
"six cucumbers peppers are finished four jars of jam" -> [{"heard":"six cucumbers","said":"cucumber","match":"","action":"set","value":6,"unit":"none"},{"heard":"peppers are finished","said":"pepper","match":"","action":"set","value":0,"unit":"none"},{"heard":"four jars of jam","said":"jam","match":"","action":"set","value":4,"unit":"jar"}]
"can you pass me that" -> []

SPEECH:
${JSON.stringify(speech)}`;
}

const QUANTITY_WORDS = /\d|\b(an?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|\w+teen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|half|quarter|dozen|couple|pair|no|none|zero|nothing|out|empty|finished|gone)\b/i;

/** False for speech that can't hold a stock update ("milk", "hang on"), so it isn't sent to the AI. */
export const mentionsQuantity = (speech: string): boolean => QUANTITY_WORDS.test(speech);

/** Validates the AI's answer; throws when it isn't the expected JSON so the sentence can be retried. */
export function parseSpokenUpdates(text: string): SpokenUpdate[] {
    const data: unknown = JSON.parse(text);
    if (typeof data !== 'object' || data === null) throw new Error('Unexpected AI answer');
    // A single update sometimes comes back without the array around it.
    const list: unknown[] = Array.isArray(data) ? data : [data];
    return list.flatMap((raw: unknown): SpokenUpdate[] => {
        if (typeof raw !== 'object' || raw === null) return [];
        const { said, match, action, value, unit } = raw as Record<string, unknown>;
        const item = typeof match === 'string' && match.trim() ? match : said;
        if (typeof item !== 'string' || !item.trim() || item.length > 100) return [];
        if (action !== 'set' && action !== 'add' && action !== 'remove') return [];
        if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return [];
        return [{ item, action, value, unit: typeof unit === 'string' && unit !== 'none' ? unit.slice(0, 20) : '' }];
    });
}
