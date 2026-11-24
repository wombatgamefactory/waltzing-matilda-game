// rules.js - constants and the VARIANTS table. Data only, plus resolveVariants(), rulesCode()
// and deriveParams().
//
// Rule numbers (R1.1 ... R20, RV1 ... RV7) cited throughout the engine and its tests refer to
// the numbered rule list this engine was written from; the printed rule book in rules/ states
// the same standard rules.
//
// Every playtest switch (a rule that is still open) is a row of VARIANTS. A game stores its
// resolved switch values at `state.rules` (plain JSON) and the numbers they imply at
// `state.params` (hand size, jumbucks in play, drinking count ...), both fixed at createGame.
// Logic reads `state.rules` / `state.params`, never these tables.
//
// CONSTANTS and DEFAULT_RULES are exported OBJECTS (not bare numbers) so a simulator probe
// can change a value at runtime (`--const.X=Y`) and every NEW game picks it up.
//
// A value that is declared but not in `implemented` makes resolveVariants throw, so nothing
// silently plays the default. (All declared values are implemented today.)

/** The four camp suits in code order (R1.3): Python suit indices 0..3. */
export const SUITS = ['yellow', 'green', 'red', 'blue'];

/** The trump suit (R1.3). */
export const JUMBUCK = 'jumbuck';
/**
 * 'trooper' is NOT a card suit any more (spec v2, R1.8): the Troopers are the 1s of the four camp suits.
 * The word remains only as the name of the line's icon / kind in the UI (SUIT_NAMES, SUIT_ICONS); no card id
 * has it as a prefix and it is not in SUIT_ORDER.
 */
export const TROOPER = 'trooper';

/** Every card suit in display / sort order (R1.3): the four camp suits, then the Jumbucks. */
export const SUIT_ORDER = [...SUITS, JUMBUCK];

export const SUIT_NAMES = { yellow: 'Yellow', green: 'Green', red: 'Red', blue: 'Blue', jumbuck: 'Jumbuck', trooper: 'Trooper' };

/** The icon of each suit (R1.2), for colour-blind play and flavour text. */
export const SUIT_ICONS = { yellow: 'billy', green: 'windmill', red: 'bush hat', blue: 'black swan', jumbuck: 'jumbuck', trooper: 'handcuffs' };

/** Tunable numbers (spec section 20). Mutable on purpose: see header. */
export const CONSTANTS = {
  CAMP_MIN: 1,
  CAMP_MAX: 10, // R1.1
  JUMBUCK_MAX: 12, // R1.1: Jumbucks 1..12
  TROOPER_VALUE: 1, // R1.8: a Trooper is a camp card of this value (the 1 of each suit)
  TROOPERS_TO_END: 3, // R5.3, R7.1: a line of this many or more ends the hand (it can reach 4, R5.6). NOT a count of Troopers in the game.
  MIN_PLAYERS: 2, // R1.6
  MAX_PLAYERS: 5,
  HAND_SIZE_BY_COUNT: { 2: 12, 3: 12, 4: 10, 5: 8 }, // R3.3
  PENALTY_MIN: 1, // R8.4: per-trooper, minimum 1 (no cap: a line of 4 costs 4)
  FLAT_PENALTY: 2, // RV1.2
  THIRD_FOUR_PENALTY: 4, // RV1.3
  BANK_VALUE: 1, // R8.2 (V2 '2' doubles it)
  DRINKING_COUNT: 1, // R3.1 (V4 '2')
};

/**
 * @typedef {object} VariantDef
 * @property {string} id            V1 ... V7
 * @property {string} name          constant name, used as the key in a rules object
 * @property {string} code          short code for rules_code
 * @property {string[]} values      every allowed value (strings)
 * @property {string[]} implemented values this engine plays; others throw
 * @property {string} default       the standard-rules value
 * @property {string} rule          rule numbers
 * @property {string} label         short label for a settings panel
 * @property {object} valueLabels   value -> short label for a settings panel
 * @property {string} description   one-sentence rule text
 * @property {number[]} [onlyFor]   player counts at which the switch has any effect
 */

/** @type {VariantDef[]} */
export const VARIANTS = [
  { id: 'V1', name: 'PENALTY', code: 'pen', values: ['per-trooper', 'flat-2', 'third-4'], implemented: ['per-trooper', 'flat-2', 'third-4'],
    default: 'per-trooper', rule: 'R8.4, RV1', label: 'Caught-sheep penalty',
    valueLabels: { 'per-trooper': '1 per Trooper on the line (min 1)', 'flat-2': 'Always 2', 'third-4': 'Per Trooper, but 4 if the Troopers end the hand' },
    description: 'What each Jumbuck still in your hand costs at the end of a hand.' },
  { id: 'V2', name: 'BANK', code: 'bank', values: ['1', '2'], implemented: ['1', '2'],
    default: '1', rule: 'R8.2, RV2', label: 'Banked sheep',
    valueLabels: { 1: '+1 each', 2: '+2 each' },
    description: 'Points for each Jumbuck in the tricks you won (the trick itself is always +1).' },
  { id: 'V3', name: 'JUMBUCKS', code: 'jumb', values: ['12', '9', '6'], implemented: ['12', '9', '6'],
    default: '12', rule: 'R3.1, RV3', label: 'Jumbucks (2 players)', onlyFor: [2],
    valueLabels: { 12: 'All 12', 9: 'Jumbucks 1-9', 6: 'Jumbucks 1-6' },
    description: 'At two players only, fewer Jumbucks go on the Billabong (the lowest ones are kept).' },
  { id: 'V4', name: 'DRINKING', code: 'drink', values: ['1', '2'], implemented: ['1', '2'],
    default: '1', rule: 'R3.1, R6.3, RV4', label: 'Sheep drinking',
    valueLabels: { 1: 'One face up', 2: 'Two face up, grab either' },
    description: 'How many Jumbucks are face up on the Billabong for a trick winner to grab.' },
  { id: 'V6', name: 'HAND_END', code: 'end', values: ['first-out', 'all-clear'], implemented: ['first-out', 'all-clear'],
    default: 'first-out', rule: 'R7.1, RV6', label: 'Hand end',
    valueLabels: { 'first-out': 'First player out of cards', 'all-clear': 'Everyone without sheep is out' },
    description: 'first-out: the hand ends when any player has no cards; all-clear: players with no cards sit out until only sheep holders have cards.' },
  { id: 'V7', name: 'THIRD_TWIST', code: 'twist', values: ['none', 'hidden'], implemented: ['none', 'hidden'],
    default: 'none', rule: 'RV7', label: 'Third twist',
    valueLabels: { none: 'None', hidden: 'Hidden tucker bag (playtest only)' },
    description: 'hidden: Jumbucks wait face down; a trick winner looks at the top one and secretly keeps it or slides it under the pile.' },
];

/** Standard-rules values by name. Mutable on purpose (runtime probes); see header. */
export const DEFAULT_RULES = Object.fromEntries(VARIANTS.map((v) => [v.name, v.default]));

/**
 * Merges overrides onto DEFAULT_RULES and validates the result.
 * Numbers are accepted (BANK 2 -> '2'). Throws on an unknown name, a value that is not
 * allowed, or a value that is not implemented.
 * @param {object} [overrides]  e.g. { PENALTY: 'flat-2', BANK: '2' }
 * @param {VariantDef[]} [table] for tests only
 * @returns {object} plain JSON rules object, every name present
 */
export function resolveVariants(overrides = {}, table = VARIANTS) {
  const byName = new Map(table.map((v) => [v.name, v]));
  for (const key of Object.keys(overrides || {})) {
    if (!byName.has(key)) {
      throw new Error(`Unknown rule "${key}". Known rules: ${table.map((v) => v.name).join(', ')}`);
    }
  }
  const defaults = table === VARIANTS ? DEFAULT_RULES : Object.fromEntries(table.map((v) => [v.name, v.default]));
  const rules = {};
  for (const def of table) {
    let value = overrides && Object.prototype.hasOwnProperty.call(overrides, def.name) ? overrides[def.name] : defaults[def.name];
    if (typeof value === 'number') value = String(value);
    if (!def.values.includes(value)) {
      throw new Error(`${def.name} must be one of ${def.values.join(', ')}, got ${JSON.stringify(value)}`);
    }
    if (!def.implemented.includes(value)) {
      throw new Error(`${def.name} = ${JSON.stringify(value)} is not implemented in the web engine`);
    }
    rules[def.name] = value;
  }
  return rules;
}

/**
 * The short rules code for stats and analytics (spec section 15): 'std' when every switch that
 * has an effect at this player count is at its default; otherwise the non-default values as
 * `code-value` joined with '+', in V1..V7 order, e.g. 'pen-flat-2+bank-2'.
 * JUMBUCKS is omitted unless n is 2; DRINKING is omitted under THIRD_TWIST hidden (R13.1).
 * Without n, every switch is considered.
 * @param {object} rules  a resolved rules object
 * @param {number} [n]    player count
 */
export function rulesCode(rules, n) {
  const parts = [];
  for (const def of VARIANTS) {
    if (n !== undefined && def.onlyFor && !def.onlyFor.includes(n)) continue;
    if (def.name === 'DRINKING' && rules.THIRD_TWIST === 'hidden') continue;
    if (rules[def.name] !== def.default) parts.push(`${def.code}-${rules[def.name]}`);
  }
  return parts.length ? parts.join('+') : 'std';
}

/**
 * The numbers a rules object implies at player count n, read from CONSTANTS now
 * (stored at state.params by createGame).
 * @returns {{ n:number, handSize:number, handsPerGame:number, jumbucks:number, drinking:number,
 *   bankValue:number, troopersToEnd:number, campDealt:number, campOut:number, hidden:boolean }}
 *   jumbucks: Jumbucks on the Billabong (1..jumbucks, RV3.2); drinking: face-up count (0 under hidden).
 */
export function deriveParams(rules, n) {
  if (!Number.isInteger(n) || n < CONSTANTS.MIN_PLAYERS || n > CONSTANTS.MAX_PLAYERS) {
    throw new Error(`Waltzing Matilda needs ${CONSTANTS.MIN_PLAYERS} to ${CONSTANTS.MAX_PLAYERS} players, got ${n}`);
  }
  const handSize = CONSTANTS.HAND_SIZE_BY_COUNT[n];
  const campTotal = SUITS.length * (CONSTANTS.CAMP_MAX - CONSTANTS.CAMP_MIN + 1);
  const campDealt = n * handSize; // R3.3: every dealt card is a camp card (the 1s are Troopers among them)
  if (campDealt > campTotal || campDealt < 0) throw new Error(`Hand size ${handSize} x ${n} players does not fit the deck`);
  const hidden = rules.THIRD_TWIST === 'hidden';
  return {
    n,
    handSize,
    handsPerGame: n, // R2.1
    jumbucks: n === 2 ? Number(rules.JUMBUCKS) : CONSTANTS.JUMBUCK_MAX, // RV3.1
    drinking: hidden ? 0 : (rules.DRINKING === '2' ? 2 : CONSTANTS.DRINKING_COUNT), // R3.1, RV4, RV7.2
    bankValue: rules.BANK === '2' ? 2 : CONSTANTS.BANK_VALUE, // R8.2, RV2
    troopersToEnd: CONSTANTS.TROOPERS_TO_END, // R5.3: a line of this many or more ends the hand
    campDealt,
    campOut: campTotal - campDealt,
    hidden,
  };
}

/**
 * The price of each caught sheep (R8.4, RV1) for a trooper line count and, at hand end, the
 * end reason ('troopers' | 'out'). Before the end, pass reason null: the price "now".
 */
export function penaltyPerSheep(rules, line, reason = null) {
  if (rules.PENALTY === 'flat-2') return CONSTANTS.FLAT_PENALTY; // RV1.2
  if (rules.PENALTY === 'third-4' && reason === 'troopers') return CONSTANTS.THIRD_FOUR_PENALTY; // RV1.3
  return Math.max(CONSTANTS.PENALTY_MIN, line); // R8.4, RV1.1
}
