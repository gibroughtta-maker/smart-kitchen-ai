/**
 * Spoken stock updates ("three litres of milk left, two new bags of flour") -> inventory changes.
 * The AI only extracts what was said; matching, unit conversion and arithmetic happen here.
 */
import { InventoryItem } from '../types';
import { convertQuantity, normalizeUnit, roundQuantity, singular, STOCK_UNITS } from './stockUnits';

/** 'cancel' takes back the pending card for the item ("forget the bacon"). */
export type SpokenAction = 'set' | 'add' | 'remove' | 'cancel';

/** One update as extracted by the AI; `unit` is '' when none was spoken. */
export interface SpokenUpdate {
    item: string;
    action: SpokenAction;
    value: number;
    unit: string;
    /** Where it was said to be ("in the freezer"); '' when no place was said. */
    location: string;
    /** Category guessed for a product that isn't in the inventory yet; '' otherwise. */
    category: string;
    /** True when this restates a pending card ("no, two boxes"): it replaces the card instead of adding to it. */
    fix?: boolean;
}

/** The store's places and categories, so "the freezer" becomes its "Freezer". */
export interface StorePlaces {
    locations: string[];
    categories: string[];
}

/** A reviewed-before-saving change to one inventory item. */
export interface StockChange {
    /** Item id, or `new:<name>` for an item that isn't in the inventory yet. */
    key: string;
    itemId: string | null;
    name: string;
    /** Where the item will be; a different place than `currentLocation` moves it. */
    location: string;
    currentLocation: string;
    /** Only used when a new item is added. */
    category: string;
    /** The unit that was spoken, or the item's own. Saving switches the item to it. */
    unit: string;
    current: number;
    currentUnit: string;
    /** 'set' replaces the quantity with `amount`; 'delta' adds `amount` (may be negative). */
    mode: 'set' | 'delta';
    /** null = "two more boxes" of something stocked in g: the total is unknown, so the user has to type it. */
    amount: number | null;
    /** What was said, shown while `amount` is null. */
    said: string;
}

export const nameKey = (name: string) => name.trim().toLowerCase().split(/\s+/).map(singular).join(' ');

/** Numbers after a place as speech recognition writes them: "fridge too" is Fridge 2. */
const PLACE_NUMBERS: Record<string, string> = { one: '1', won: '1', two: '2', too: '2', to: '2', three: '3', four: '4', for: '4', five: '5', six: '6' };

/** "Walk-in", "walk in" and "the walk ins" are the same place, and so are "fridge too" and "Fridge 2". */
const placeKey = (name: string) => nameKey(name.replace(/[^\p{L}\p{N}]+/gu, ' ').replace(/\b(one|won|two|too|to|three|four|for|five|six)\b/gi, w => PLACE_NUMBERS[w.toLowerCase()]))
    .replace(/\s/g, '');

/**
 * The store's own spelling of a spoken place or category, or the spoken one tidied up.
 * Matching is done here, not by the AI: it turned an unknown "freezer" into the store's "Fridge".
 */
export function knownName(spoken: string, known: string[]): string {
    const text = spoken.trim().replace(/^(in|on|into|to|at)\s+/i, '').replace(/^(the|a|an)\s+/i, '');
    if (!text) return '';
    return known.find(k => placeKey(k) === placeKey(text)) ?? text.charAt(0).toUpperCase() + text.slice(1);
}

/** The item's quantity once the change is applied; null while the user still has to type it. */
export function resultQuantity(change: Pick<StockChange, 'mode' | 'amount' | 'current'>): number | null {
    if (change.amount === null) return null;
    return change.mode === 'set' ? change.amount : Math.max(0, roundQuantity(change.current + change.amount));
}

/** `earlier` is the pending change for the same item: after "two boxes", "one more" means boxes too. */
function toChange(update: SpokenUpdate, inventory: InventoryItem[], places: StorePlaces, earlier?: StockChange): StockChange {
    const key = nameKey(update.item);
    const match = inventory.find(i => nameKey(i.name) === key);
    const mode = update.action === 'set' ? 'set' as const : 'delta' as const;
    const said = `${update.value} ${update.unit}`.trim();
    const signed = (n: number | null) => (n !== null && update.action === 'remove' ? -n : n);
    const spokenPlace = knownName(update.location, places.locations);

    if (match) {
        const currentUnit = match.quantityUnit || 'pcs';
        const stockUnit = earlier?.unit ?? currentUnit;
        const current = match.quantityValue ?? 0;
        const base = {
            key: match.id, itemId: match.id, name: match.name, current, currentUnit, said, category: match.category,
            location: spokenPlace || earlier?.location || match.location || '', currentLocation: match.location || '',
        };
        const sameUnit = !update.unit || normalizeUnit(update.unit) === normalizeUnit(stockUnit);
        // "None left" is zero in any unit.
        if (sameUnit || update.value === 0) return { ...base, unit: stockUnit, mode, amount: signed(update.value) };

        // A count is kept in the unit it was spoken in ("two kilos" -> 2 kg even if the item was in g).
        const spokenUnit = normalizeUnit(update.unit);
        if (spokenUnit !== 'dozen' && (mode === 'set' || (update.action === 'add' && current === 0 && !earlier))) {
            return { ...base, unit: spokenUnit, mode: 'set', amount: update.value };
        }
        return { ...base, unit: stockUnit, mode, amount: signed(convertQuantity(update.value, spokenUnit, stockUnit)) };
    }

    const spoken = normalizeUnit(update.unit || earlier?.unit || 'pcs');
    const unit = spoken === 'dozen' ? 'pcs' : spoken;
    return {
        key: `new:${key}`, itemId: null, name: update.item.trim(), unit,
        location: spokenPlace || earlier?.location || '', currentLocation: '',
        category: knownName(update.category, places.categories) || earlier?.category || '',
        current: 0, currentUnit: unit, mode, amount: signed(convertQuantity(update.value, spoken, unit)), said,
    };
}

/** Combines a new change with an earlier one for the same item: a count replaces it, "+2" adds to it. */
function combine(earlier: StockChange, next: StockChange): StockChange {
    if (next.mode === 'set') return next;
    // `next` already carries the place and category, spoken now or earlier.
    const where = { location: next.location, category: next.category };
    // Adding to an unknown total leaves it unknown; show everything that was said.
    if (earlier.amount === null) return { ...earlier, ...where, said: `${earlier.said}, ${next.said}` };
    if (next.amount === null) return next;
    // A new item can be heard in another unit the second time.
    const delta = convertQuantity(next.amount, next.unit, earlier.unit);
    if (delta === null) return { ...next, unit: earlier.unit, amount: null };
    const amount = roundQuantity(earlier.amount + delta);
    return { ...earlier, ...where, amount: earlier.mode === 'set' ? Math.max(0, amount) : amount };
}

/** Words the AI sometimes gives instead of a product ("put it in fridge 2" -> "it"): they mean the newest card. */
const NOT_A_PRODUCT = /^(it|that|this|them|those|these|(the )?last one|same|unknown|none|item|product|[\d.]+|one|two|three|four|five|six|seven|eight|nine|ten)$/i;

/** A unit heard as the product ("2 boxes" said on its own after "no, not one box") also means the newest card. */
const notAProduct = (item: string) => NOT_A_PRODUCT.test(item.trim()) || STOCK_UNITS.includes(normalizeUnit(item));

const cardAction = (c: StockChange): SpokenAction => (c.mode === 'set' ? 'set' : (c.amount ?? 0) < 0 ? 'remove' : 'add');

/** Adds spoken updates to the list of pending changes, one entry per item, newest first. */
export function mergeUpdates(
    changes: StockChange[], updates: SpokenUpdate[], inventory: InventoryItem[], places: StorePlaces = { locations: [], categories: [] },
): StockChange[] {
    return updates.reduce((list, spoken) => {
        let update = spoken;
        let earlier = list.find(c => nameKey(c.name) === nameKey(update.item));
        // "it", "make that three", and "not bacon, ham" (a correction naming another product) are about the newest card.
        if (!earlier && list.length && (notAProduct(update.item) || update.fix)) {
            earlier = list[0];
            update = { ...update, fix: true, item: notAProduct(update.item) ? earlier.name : update.item };
        }
        const rest = list.filter(c => c !== earlier);
        if (update.action === 'cancel') return earlier ? rest : list;
        if (update.fix && earlier) {
            // A correction restates the card: what it doesn't say (how it was said, number, unit, place) stays as it was.
            const restated = {
                ...update, action: cardAction(earlier),
                value: update.value || (earlier.amount === null ? 0 : Math.abs(earlier.amount)),
                unit: update.unit || earlier.unit, location: update.location || earlier.location, category: update.category || earlier.category,
            };
            return [toChange(restated, inventory, places), ...rest];
        }
        const next = toChange(update, inventory, places, earlier);
        return [earlier ? combine(earlier, next) : next, ...rest];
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
            fix: { type: 'STRING', enum: ['yes', 'no'] },
            action: { type: 'STRING', enum: ['set', 'add', 'remove', 'cancel'] },
            value: { type: 'NUMBER' },
            unit: { type: 'STRING' },
            location: { type: 'STRING' },
            category: { type: 'STRING' },
        },
        required: ['heard', 'said', 'match', 'fix', 'action', 'value', 'unit', 'location', 'category'],
    },
};

/** A pending card as the AI is shown it: "Bacon: add 1 box, place Fridge1". */
export function describeChange(c: StockChange): string {
    const what = c.amount === null ? `add ${c.said}`
        : c.mode === 'set' ? `count ${c.amount} ${c.unit}`
        : c.amount < 0 ? `remove ${-c.amount} ${c.unit}` : `add ${c.amount} ${c.unit}`;
    return `${c.name}: ${what}${c.location ? `, place ${c.location}` : ''}`;
}

/**
 * Units are asked for as "none" rather than "": the model tends to drop the empty value, which breaks the JSON.
 * `cards` are the pending changes, newest first, so "no, two boxes" or "forget that" can refer to them.
 */
export function buildStockSpeechPrompt(
    speech: string, itemNames: string[], places: StorePlaces = { locations: [], categories: [] }, cards: StockChange[] = [],
): string {
    return `You turn a kitchen worker's spoken stock count into a list of updates. The text comes from speech recognition, so words may be misheard.

Step 1: list EVERY product mentioned with a quantity, whether or not it is in the inventory below.
Step 2: for each one, look for the same product in the inventory.

INVENTORY:
${itemNames.map(n => `- ${n}`).join('\n') || '(empty)'}

PLACES IN THIS KITCHEN: ${places.locations.join(', ') || '(none yet)'}
CATEGORIES: ${places.categories.join(', ') || '(none yet)'}

CARDS ON SCREEN (said earlier, not saved yet; the first is the newest):
${cards.map(c => `- ${describeChange(c)}`).join('\n') || '(none)'}

FIELDS:
- "heard": the exact words about this one product, copied from the speech. Take the product, value and unit from these words only.
- "said": short singular name of the product that was said.
- "match": the inventory name for the same product (synonym, plural or misheard), copied exactly. "" if the inventory does not have it.
- "fix": "yes" when the speaker corrects or changes a card ("no, not one box, two", "make that three", "sorry, bags not boxes", "put it in the freezer instead"). "it", "that" and "the last one" mean the first card, and so does an amount said with no product ("two boxes", "three") while there are cards: a sentence may arrive in pieces. Then "said" is the card's product and the update is the WHOLE corrected card: copy the card's action, value, unit and place for what was not changed. A count is "set". "no" for anything else, including more of a product ("two more boxes").
- "action": "set" for a count of what is there now ("three left", "we have two", "there are five", or just "five"). "add" for stock coming in ("two new bags", "got ten more", "delivered"). "remove" for stock used or thrown away ("used two", "threw away one"). When a delivery is announced ("delivery came in", "just arrived"), everything listed with it is "add".
- None left ("out of", "no more", "finished", "run out") is "set" with value 0.
- "cancel" when the speaker takes a card back ("forget the bacon", "scratch that", "delete the last one"), with value 0. If they named the wrong product ("not bacon, ham"), cancel the card and add the right product with the card's value, unit and place.
- "value": the number spoken ("half" = 0.5, "two and a half" = 2.5, "a" = 1). Do not convert units.
- "unit": the unit spoken, singular (kg, g, L, ml, bottle, box, bag, can, dozen...). "none" if no unit was spoken; never guess one.
- "location": the words naming the place the speaker says this product is in or is going to, copied as spoken without "in the"/"on the" ("freezer", "top shelf", "walk in"), keeping a number after it even when it is written as a word ("fridge too" = fridge 2, "freezer one"). Never replace it with a different PLACES entry: a freezer is not a fridge. "none" if no place was said for it; never guess one.
- "category": only when "match" is "": the CATEGORIES entry this product belongs to, or a short new category if none fits. "none" when "match" is not "".

If the speaker corrects themselves, return only the corrected update. Talk that is not about stock gives []. Always return an array.

EXAMPLES (for an inventory of "Cheddar", "Olive oil", places Fridge, Dry store, categories Dairy, Produce, Bakery):
"half a kilo of cheddar and a dozen bread rolls in the dry store" -> [{"heard":"half a kilo of cheddar","said":"cheddar","match":"Cheddar","action":"set","value":0.5,"unit":"kg","location":"none","category":"none"},{"heard":"a dozen bread rolls in the dry store","said":"bread roll","match":"","action":"set","value":1,"unit":"dozen","location":"dry store","category":"Bakery"}]
"three more onions came in and we finished the olive oil" -> [{"heard":"three more onions came in","said":"onion","match":"","action":"add","value":3,"unit":"none","location":"none","category":"Produce"},{"heard":"we finished the olive oil","said":"olive oil","match":"Olive oil","action":"set","value":0,"unit":"none","location":"none","category":"none"}]
"put six cucumbers in the freezer peppers are finished four jars of jam on the top shelf" -> [{"heard":"put six cucumbers in the freezer","said":"cucumber","match":"","action":"set","value":6,"unit":"none","location":"freezer","category":"Produce"},{"heard":"peppers are finished","said":"pepper","match":"","action":"set","value":0,"unit":"none","location":"none","category":"Produce"},{"heard":"four jars of jam on the top shelf","said":"jam","match":"","action":"set","value":4,"unit":"jar","location":"top shelf","category":"Dry goods"}]
"can you pass me that" -> []
With the card "Ham: add 1 box, place Fridge1":
"no not one box two boxes" -> [{"heard":"no not one box two boxes","said":"Ham","match":"","fix":"yes","action":"add","value":2,"unit":"box","location":"Fridge1","category":"none"}]
"actually put it in the freezer" -> [{"heard":"actually put it in the freezer","said":"Ham","match":"","fix":"yes","action":"add","value":1,"unit":"box","location":"freezer","category":"none"}]
"forget the ham" -> [{"heard":"forget the ham","said":"Ham","match":"","fix":"no","action":"cancel","value":0,"unit":"none","location":"none","category":"none"}]
"three" -> [{"heard":"three","said":"Ham","match":"","fix":"yes","action":"add","value":3,"unit":"box","location":"Fridge1","category":"none"}]
"not ham, bacon" -> [{"heard":"not ham","said":"Ham","match":"","fix":"no","action":"cancel","value":0,"unit":"none","location":"none","category":"none"},{"heard":"bacon","said":"bacon","match":"","fix":"no","action":"add","value":1,"unit":"box","location":"Fridge1","category":"Meat"}]

SPEECH:
${JSON.stringify(speech)}`;
}

const CHANGE_WORDS = /\b(no|not|actually|instead|sorry|forget|scratch|cancel|delete|remove|wrong|change|make (it|that)|move|put|meant?|undo)\b/i;

/** Corrections ("forget the bacon", "put it in the freezer") are sent even without a quantity, while there are cards. */
export const mentionsChange = (speech: string): boolean => CHANGE_WORDS.test(speech);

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
        const { said, match, fix, action, value, unit, location, category } = raw as Record<string, unknown>;
        const text = (v: unknown) => (typeof v === 'string' && v.trim().toLowerCase() !== 'none' ? v.trim().slice(0, 40) : '');
        const item = typeof match === 'string' && match.trim() ? match : said;
        if (typeof item !== 'string' || !item.trim() || item.length > 100) return [];
        if (action !== 'set' && action !== 'add' && action !== 'remove' && action !== 'cancel') return [];
        if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return [];
        return [{ item, action, value, unit: text(unit).slice(0, 20), location: text(location), category: text(category), fix: fix === 'yes' }];
    });
}
