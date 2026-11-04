// state.js - createGame / startGame and dealing a hand.
//
// SERIALISABILITY IS LOAD-BEARING: every state survives JSON.parse(JSON.stringify(state))
// unchanged. Plain JSON only, null never undefined, no functions or class instances.
//
// Seats are 0..n-1 clockwise; "left of X" is (X + 1) mod n. Who is human or bot is a UI
// concern and is NOT in the engine state. Everything "per player" is an array indexed by seat.
//
// The state shape, in brief (each field is described where it is created, below):
//   kind 'game', schema, seed, n, rules, params, rulesCode, rng, deals, manualSeats,
//   firstDealer, dealer, handNo, handSize,
//   phase 'play' | 'grab' | 'over', toAct, leader,
//   hands, out, removed, pile, drinking, line, won, tricksWon, banked, grabs, run,
//   trickNo, trick, tricks, handLog, totals, caught, measures, result.

import { CONSTANTS, resolveVariants, rulesCode, deriveParams } from './rules.js';
import { makeRng, rngInt, shuffle } from './rng.js';
import { campDeck, jumbuckDeck, trooperDeck, sortCards, isCard, isCamp, isTrooper } from './cards.js';

const filled = (n, f) => Array.from({ length: n }, f);

export function emptyMeasures(n) {
  return {
    hands: 0, // completed hands
    tricks: 0, // completed tricks with a winner (R8.6 tricksPlayed, Python stats["tricks"])
    noWinnerTricks: 0, // tricks of Troopers only (R4.14)
    jumbuckTricks: 0, // tricks won by a Jumbuck
    leaderWins: 0, // tricks won by their leader
    trooperEnds: 0, // hands ended by the third Trooper (R7.2 reason 'troopers')
    outEnds: 0, // hands ended by a player running out (reason 'out')
    sheepGrabbed: 0, // Jumbucks grabbed (counted at hand end, so V7 hidden leaks nothing mid-hand)
    sheepCaught: 0, // Jumbucks caught at reckonings
    handsWithCaught: 0, // hands in which anyone was caught holding a sheep
    pileEmptied: 0, // hands in which the Billabong ran dry (counted at hand end)
    longestRun: 0, // longest run of consecutive tricks won by one player in any hand
    tricksWon: filled(n, () => 0),
    jumbuckTricksWon: filled(n, () => 0),
    banked: filled(n, () => 0), // sheep banked over the game
    caught: filled(n, () => 0), // sheep caught over the game (also state.caught)
    grabs: filled(n, () => 0), // grabs over the game (counted at hand end)
    troopersPlayed: filled(n, () => 0),
  };
}

function checkDeal(deal, state) {
  const { n, params } = state;
  const k = params.handSize;
  if (!deal || !Array.isArray(deal.hands) || deal.hands.length !== n || deal.hands.some((h) => !Array.isArray(h) || h.length !== k)) {
    throw new Error(`A fixed deal needs ${n} hands of ${k} cards`);
  }
  const all = deal.hands.flat();
  if (all.some((c) => !isCard(c))) throw new Error('A fixed deal holds a card that is not in the deck');
  if (new Set(all).size !== all.length) throw new Error('A fixed deal contains a card twice');
  if (all.filter(isTrooper).length !== params.troopers) throw new Error('A fixed deal must deal all three Troopers (R3.3)');
  if (all.filter(isCamp).length !== params.campDealt) throw new Error(`A fixed deal must deal ${params.campDealt} camp cards (R3.3)`);
  if (all.length !== all.filter(isCamp).length + params.troopers) throw new Error('No Jumbuck is ever dealt (R3.1)');
  const pile = deal.pile || null;
  if (pile) {
    const want = jumbuckDeck(params.jumbucks);
    if (pile.length !== want.length || [...pile].sort().join() !== [...want].sort().join()) {
      throw new Error(`A fixed deal's pile must hold Jumbucks 1..${params.jumbucks} once each`);
    }
  }
}

/**
 * Deals hand `state.handNo` (R2.3, R3): sets the dealer and first leader, shuffles and deals,
 * builds the Billabong and turns up the drinking jumbuck(s). Pushes events when `events` is an array.
 */
export function dealHand(state, events) {
  const { n, params } = state;
  const h = state.handNo;
  const k = params.handSize;
  state.dealer = (state.firstDealer + h) % n; // R2.3
  state.leader = (state.dealer + 1) % n;

  const fixed = state.deals && state.deals[h] ? state.deals[h] : null;
  let packets;
  let pile;
  if (fixed) {
    checkDeal(fixed, state);
    packets = fixed.hands.map((x) => [...x]);
    const dealt = new Set(packets.flat());
    state.out = campDeck().filter((c) => !dealt.has(c));
    pile = fixed.pile ? [...fixed.pile] : shuffle(state.rng, jumbuckDeck(params.jumbucks));
  } else {
    // R3.3, R3.5: set aside n*k - 3 random camp cards, shuffle the Troopers in, deal k each
    // from the seat left of the dealer; the rest of the camp cards are out unseen (R3.6).
    const camp = shuffle(state.rng, campDeck());
    const deck = shuffle(state.rng, [...camp.slice(0, params.campDealt), ...trooperDeck()]);
    packets = filled(n, () => []);
    for (let i = 0; i < n; i++) packets[(state.dealer + 1 + i) % n] = deck.slice(i * k, (i + 1) * k);
    state.out = camp.slice(params.campDealt);
    pile = shuffle(state.rng, jumbuckDeck(params.jumbucks)); // R3.1, R3.2: afresh every hand
  }
  state.out = sortCards(state.out);
  state.removed = jumbuckDeck(CONSTANTS.JUMBUCK_MAX).slice(params.jumbucks); // RV3.2: out of play, public
  state.hands = packets.map((p) => sortCards(p));
  state.drinking = pile.splice(0, params.drinking); // R3.1 (V4: two; V7 hidden: none)
  state.pile = pile; // face down, index 0 = top
  state.line = []; // R3.7
  state.won = filled(n, () => []);
  state.tricksWon = filled(n, () => 0);
  state.banked = filled(n, () => 0);
  state.grabs = filled(n, () => 0);
  state.run = { seat: null, length: 0, best: 0 };
  state.trick = null;
  state.tricks = [];
  state.trickNo = 0;
  state.handSize = k;
  state.phase = 'play';
  state.toAct = state.leader;
  if (events) {
    events.push({ type: 'hand-started', handNo: h, dealer: state.dealer, leader: state.leader, handSize: k, handsPerGame: params.handsPerGame,
      outCount: state.out.length, drinking: [...state.drinking], pileCount: params.hidden ? null : state.pile.length });
  }
}

/**
 * A new game, dealt and ready for the first decision, plus the events of the start.
 * @param {object} opts
 * @param {number|string} opts.seed       drives the first dealer (if random) and every shuffle
 * @param {number} opts.players           2 to 5 (R1.6)
 * @param {object} [opts.rules]           variant overrides (rules.js VARIANTS)
 * @param {number|null} [opts.firstDealer] seat of the first dealer; default drawn from the seed (R2.2)
 * @param {Array<{hands: string[][], pile?: string[]}>|null} [opts.deals]
 *        fixed deals by hand index (replays, tests): hands by seat; pile = the Billabong's
 *        Jumbucks top first, BEFORE the drinking jumbuck is turned up (pile[0] drinks).
 *        Hands without an entry are shuffled from the seed.
 * @param {number[]} [opts.manualSeats] seats whose single-option card plays are NOT auto-applied
 *        (learners click even a forced card). Not a rule: never in `rules` or the rules code.
 * @returns {{ state: object, events: object[] }}
 */
export function startGame(opts = {}) {
  const { seed, players: n, firstDealer = null, deals = null } = opts;
  if (seed === undefined || seed === null) throw new Error('startGame needs a seed');
  const rules = resolveVariants(opts.rules || {});
  const params = deriveParams(rules, n);
  const rng = makeRng(seed);
  let dealer0;
  if (firstDealer === null || firstDealer === undefined) dealer0 = rngInt(rng, n); // R2.2
  else if (Number.isInteger(firstDealer) && firstDealer >= 0 && firstDealer < n) dealer0 = firstDealer;
  else throw new Error(`firstDealer must be a seat 0..${n - 1} or null, got ${firstDealer}`);
  const manualSeats = Array.isArray(opts.manualSeats) ? [...new Set(opts.manualSeats)].sort((a, b) => a - b) : [];
  if (manualSeats.some((s) => !Number.isInteger(s) || s < 0 || s >= n)) throw new Error(`manualSeats must be seats 0..${n - 1}`);

  const state = {
    kind: 'game',
    schema: 1,
    seed: String(seed),
    n,
    rules,
    params,
    rulesCode: rulesCode(rules, n),
    rng,
    deals: deals ? JSON.parse(JSON.stringify(deals)) : null,
    manualSeats,
    firstDealer: dealer0,
    dealer: dealer0,
    handNo: 0,
    handSize: 0,
    phase: 'play',
    toAct: null,
    leader: null,
    hands: filled(n, () => []),
    out: [],
    removed: [],
    pile: [],
    drinking: [],
    line: [],
    won: filled(n, () => []),
    tricksWon: filled(n, () => 0),
    banked: filled(n, () => 0),
    grabs: filled(n, () => 0),
    run: { seat: null, length: 0, best: 0 },
    trickNo: 0,
    trick: null,
    tricks: [],
    handLog: [],
    totals: filled(n, () => 0),
    caught: filled(n, () => 0),
    measures: emptyMeasures(n),
    result: null,
  };
  const events = [{ type: 'game-started', players: n, firstDealer: dealer0, rules: { ...rules }, rulesCode: state.rulesCode, handsPerGame: params.handsPerGame }];
  dealHand(state, events);
  return { state, events };
}

/** startGame without the events. */
export function createGame(opts = {}) {
  return startGame(opts).state;
}
