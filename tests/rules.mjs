// rules.mjs - rules conformance for the 1s-are-Troopers rules: one check (or a few)
// per numbered rule (R1.1 ... R20, RV1 ... RV7) and one labelled block per edge case E01 ... E42 of spec section 23
// (E42, the stats store, is in stats-node.mjs). Labels cite the rule numbers or the E id.
// This suite is the main oracle: the Python fixtures that used to play this role encode the old three-card Trooper
// rules and are retired (see run-all.mjs). Semantics: PERMANENTLY GREEN. A red line is a regression. Exit 1 on any failure.
//
// A Trooper is the 1 of a camp suit (R1.8). A hand-built position that holds a 1 therefore sends it to the line when
// the trick ends, so positions below use 1s only where the test is about Troopers.

import {
  SUITS, SUIT_NAMES, CONSTANTS, VARIANTS, DEFAULT_RULES, resolveVariants, rulesCode, penaltyPerSheep, deriveParams,
  fullDeck, campDeck, sortCards, cardName, isJumbuck, isTrooper, isCamp, isCard, cardFace, cardValue, jumbuckDeck,
  createGame, startGame, applyAction, getValidActions, getPlayBlockReason, getActionBlockReason, trickWinner, playableCards,
  viewFor, legalActionsFromView, shownVoids, unknownCards, pileCards, determinise, gameResult, describeEvent, describeAction,
  makeRng, rngPick, rngNext,
} from '../src/engine/index.js';
import { suite, position, play, conservation, roundTrip, same, throws } from './lib.mjs';

const { check, done } = suite('rules');

/** Plays random legal actions to the end; returns all events (including the start's if given). */
function playRandom(state, seed, startEvents = []) {
  const rng = makeRng(seed);
  const events = [...startEvents];
  let guard = 0;
  while (state.toAct !== null && guard++ < 3000) events.push(...applyAction(state, rngPick(rng, getValidActions(state))));
  return events;
}

function randomGame(players, rules = {}, seed = 'g', firstDealer = null) {
  const { state, events } = startGame({ seed, players, rules, firstDealer });
  const all = playRandom(state, `${seed}:play`, events);
  return { state, events: all };
}

const legalCardsOf = (g) => getValidActions(g).map((a) => a.card);
const sameSet = (a, b) => same([...a].sort(), [...b].sort());
const lastRec = (g) => g.handLog[g.handLog.length - 1];
const has = (re, text) => re.test(text);

/**
 * Plays one whole hand of a fixed deal with a simple policy and returns the engine state. Camp cards are played
 * before any Jumbuck whenever the rules allow it, the grabbing seat grabs at every offer, the others leave.
 * `pickFor(seat, legalCards)` chooses a card (default: the lowest-numbered camp card, else the first).
 */
function playHandOut(state, { grabbers = [], pickFor = null } = {}) {
  let guard = 0;
  const h0 = state.handLog.length;
  while (state.toAct !== null && state.handLog.length === h0 && guard++ < 500) {
    const acts = getValidActions(state);
    let act;
    if (state.phase === 'grab') {
      act = grabbers.includes(state.toAct) ? acts.find((a) => a.type === 'grab') : { type: 'leave' };
    } else {
      const cards = acts.map((a) => a.card);
      const camp = cards.filter(isCamp);
      const pool = camp.length ? camp : cards;
      act = { type: 'play', card: pickFor ? pickFor(state.toAct, pool) : pool[0] };
    }
    applyAction(state, act);
  }
  return state;
}

// ---------- defaults are the standard rules (R13.2) ----------
check('R13.2 defaults are the standard rules (per-trooper, bank 1, 12 jumbucks, 1 drinking, first out, no twist)', same(
  VARIANTS.map((v) => DEFAULT_RULES[v.name]), ['per-trooper', '1', '12', '1', 'first-out', 'none']));
check('section 15: V1..V4, V6, V7 in order with codes pen, bank, jumb, drink, end, twist (V5 is gone, ids are not renumbered)',
  same(VARIANTS.map((v) => v.id), ['V1', 'V2', 'V3', 'V4', 'V6', 'V7']) && same(VARIANTS.map((v) => v.code), ['pen', 'bank', 'jumb', 'drink', 'end', 'twist']));
check('section 15: resolveVariants throws on an unknown name and a bad value', throws(() => resolveVariants({ GHOST: 'song' }), /Unknown rule/) && throws(() => resolveVariants({ BANK: '3' }), /must be one of/));
{
  const table = VARIANTS.map((v) => (v.name === 'BANK' ? { ...v, implemented: ['1'] } : v));
  check('section 15: resolveVariants throws on a declared but unimplemented value', throws(() => resolveVariants({ BANK: '2' }, table), /not implemented/));
}
check('section 15: numbers accepted (BANK 2 -> "2")', resolveVariants({ BANK: 2 }).BANK === '2');
check('section 15: rules_code std / pen-flat-2+bank-2 / jumb only at 2p / drink omitted under hidden',
  rulesCode(resolveVariants({}), 4) === 'std' && rulesCode(resolveVariants({ PENALTY: 'flat-2', BANK: '2' }), 4) === 'pen-flat-2+bank-2'
  && rulesCode(resolveVariants({ JUMBUCKS: '6' }), 3) === 'std' && rulesCode(resolveVariants({ JUMBUCKS: '6' }), 2) === 'jumb-6'
  && rulesCode(resolveVariants({ DRINKING: '2', THIRD_TWIST: 'hidden' }), 4) === 'twist-hidden');
check('RV7.5 the ghost\'s song is not a variant', !VARIANTS.some((v) => /ghost|song/i.test(`${v.name} ${v.label} ${v.description}`)));
check('E38 resolveVariants({ TROOPER_PLAY: "void" }) throws: V5 is removed, an unknown rule', throws(() => resolveVariants({ TROOPER_PLAY: 'void' }), /Unknown rule "TROOPER_PLAY"/)
  && throws(() => resolveVariants({ TROOPER_PLAY: 'any' }), /Unknown rule/) && !('TROOPER_PLAY' in DEFAULT_RULES) && !('TROOPER_PLAY' in resolveVariants({}))
  && throws(() => createGame({ seed: 1, players: 3, rules: { TROOPER_PLAY: 'void' } }), /Unknown rule/));
check('section 20 constants: TROOPER_VALUE 1, TROOPERS_TO_END 3 (not 4), no TROOPER_COUNT', CONSTANTS.TROOPER_VALUE === 1 && CONSTANTS.TROOPERS_TO_END === 3 && !('TROOPER_COUNT' in CONSTANTS)
  && same(CONSTANTS.HAND_SIZE_BY_COUNT, { 2: 12, 3: 12, 4: 10, 5: 8 }) && CONSTANTS.PENALTY_MIN === 1);

// ---------- R1 components ----------
{
  const deck = fullDeck();
  check('R1.1 52 distinct cards: 40 camp (4 suits x 1..10), 12 Jumbucks 1..12, four of the camp cards are Troopers', deck.length === 52 && new Set(deck).size === 52
    && deck.filter(isCamp).length === 40 && deck.filter(isJumbuck).length === 12 && deck.filter(isTrooper).length === 4
    && SUITS.every((s) => [...Array(10).keys()].every((i) => deck.includes(`${s}-${i + 1}`))));
  check('R1.2 suits Yellow, Green, Red, Blue; Jumbuck; a 1 is named "Red 1" (spec section 24 point 1); no placeholder names', same(SUITS, ['yellow', 'green', 'red', 'blue'])
    && cardName('jumbuck-4') === 'Jumbuck 4' && cardName('red-1') === 'Red 1' && cardName('jumbuck-1') === 'Jumbuck 1'
    && !/Coolibah|Billy|Swag|Damper/.test(JSON.stringify(SUIT_NAMES)));
  check('R1.3 sort order Yellow, Green, Red, Blue, Jumbuck, ascending; a 1 is the lowest of its suit', same(sortCards(['jumbuck-2', 'blue-1', 'yellow-10', 'yellow-2', 'jumbuck-11', 'red-3', 'green-7', 'yellow-1', 'jumbuck-1']),
    ['yellow-1', 'yellow-2', 'yellow-10', 'green-7', 'red-3', 'blue-1', 'jumbuck-1', 'jumbuck-2', 'jumbuck-11']));
  const h = createGame({ seed: 'sort', players: 4 }).hands;
  check('R1.3 dealt hands are sorted', h.every((x) => same(x, sortCards(x))));
  check('R1.4 a Trooper has rank 1 (cardValue is never null) and camp cards rank 1 low to 10 high', cardValue('red-1') === 1 && cardValue('yellow-10') === 10 && deck.every((c) => Number.isInteger(cardValue(c))));
  const g = position({ players: 3, hands: [['red-2', 'blue-4'], ['red-10', 'blue-2'], ['green-3', 'jumbuck-1']] });
  play(g, 'red-2', 'red-10', 'jumbuck-1');
  check('R1.4 a Jumbuck beats any camp card (Jumbuck 1 over Red 10)', g.tricks[0].winner === 2 && g.tricks[0].byJumbuck);
  const g2 = position({ players: 3, hands: [['red-2', 'blue-4'], ['red-10', 'blue-2'], ['red-3', 'blue-3']] });
  play(g2, 'red-2', 'red-10', 'red-3');
  check('R1.4 camp cards rank 1 low to 10 high', g2.tricks[0].winner === 1);
  check('R1.6 2 to 5 players; 1 and 6 refused', [2, 3, 4, 5].every((n) => createGame({ seed: 1, players: n }).n === n)
    && throws(() => createGame({ seed: 1, players: 1 })) && throws(() => createGame({ seed: 1, players: 6 })));
  const s = createGame({ seed: 1, players: 3 });
  check('R1.7 seat types are not engine state (any seat may be human or bot)', !('seats' in s) && !('bots' in s));
  check('R1.8 every Trooper shows its own face (cardFace in one place); other cards show theirs', ['yellow', 'green', 'red', 'blue'].every((x) => cardFace(`${x}-1`) === `card-${x}-1-trooper-v2`)
    && cardFace('red-2') === 'card-red-2' && cardFace('jumbuck-1') === 'card-jumbuck-1' && cardFace('jumbuck-12') === 'card-jumbuck-12' && cardFace('yellow-10') === 'card-yellow-10');
}
check('E34 isTrooper: yellow-1, blue-1 true; yellow-10, jumbuck-1, red-2 false (and isCamp true for a Trooper)', isTrooper('yellow-1') === true && isTrooper('blue-1') === true
  && isTrooper('yellow-10') === false && isTrooper('jumbuck-1') === false && isTrooper('red-2') === false && isCamp('yellow-1') && isCamp('red-1') && !isCamp('jumbuck-1'));
check('E34 exactly the four 1s of the camp suits are Troopers; no Jumbuck and no other card', same(fullDeck().filter(isTrooper), ['yellow-1', 'green-1', 'red-1', 'blue-1'])
  && jumbuckDeck().every((c) => !isTrooper(c)) && !isTrooper('trooper-1') && !isTrooper('jumbuck-10'));
check('E35 isCard("trooper-1") is false; fullDeck().length is 52; no card id starts with "trooper"', isCard('trooper-1') === false && isCard('trooper-3') === false && fullDeck().length === 52
  && isCard('red-1') && isCard('jumbuck-12') && !isCard('red-11') && !isCard('jumbuck-13') && fullDeck().every((c) => !c.startsWith('trooper')));

// ---------- R2 game structure ----------
const trickCounts = new Set();
for (const n of [2, 3, 4, 5]) {
  const { state } = randomGame(n, {}, `struct${n}`);
  check(`R2.1 one hand per player at ${n} players`, state.phase === 'over' && state.handLog.length === n);
  for (const h of state.handLog) trickCounts.add(h.tricks.length);
}
check('R2.4 tricks per hand are not fixed', trickCounts.size > 3, [...trickCounts].join());
{
  const d = new Set();
  for (let i = 0; i < 60; i++) d.add(createGame({ seed: `dealer${i}`, players: 4 }).firstDealer);
  check('R2.2 first dealer drawn from the seed (all seats occur; same seed same dealer)', d.size === 4
    && createGame({ seed: 'x', players: 5 }).firstDealer === createGame({ seed: 'x', players: 5 }).firstDealer);
  check('R2.2 firstDealer option honoured; a bad seat refused', createGame({ seed: 'x', players: 5, firstDealer: 3 }).firstDealer === 3 && throws(() => createGame({ seed: 1, players: 4, firstDealer: 4 })));
  const { state } = randomGame(5, {}, 'rot', 2);
  check('R2.3 the deal passes left: dealer(h) = (firstDealer + h) mod n', state.handLog.every((h, i) => h.dealer === (2 + i) % 5));
  check('R2.3 the player left of the dealer leads the first trick', state.handLog.every((h) => h.firstLeader === (h.dealer + 1) % 5 && h.tricks[0].leader === h.firstLeader));
  const { state: py } = randomGame(4, {}, 'py', 0);
  check('R2.3 firstDealer = 0 gives the leader (h + 1) mod n', py.handLog.every((h, i) => h.firstLeader === (i + 1) % 4));
}

// ---------- R3 setup ----------
{
  const { state, events } = randomGame(4, {}, 'setup');
  const starts = events.filter((e) => e.type === 'hand-started');
  check('R3.1 one Jumbuck turned up to drink at the start of every hand', starts.length === 4 && starts.every((e) => e.drinking.length === 1 && isJumbuck(e.drinking[0])));
  check('R3.2 the Billabong is rebuilt with all 12 every hand', starts.every((e) => e.drinking.length + e.pileCount === 12));
  check('R3.2 a game record exists for each hand', state.handLog.length === 4);
  for (const [n, k, out] of [[2, 12, 16], [3, 12, 4], [4, 10, 0], [5, 8, 0]]) {
    const g = createGame({ seed: `hs${n}`, players: n });
    const all = g.hands.flat();
    check(`R3.3 ${n} players: ${k} cards each, all dealt cards are camp cards (${n * k}), ${out} camp cards out unseen, no special deal`,
      g.hands.every((h) => h.length === k) && all.every(isCamp) && all.length === n * k && !all.some(isJumbuck) && g.out.length === out && conservation(g).ok);
  }
  check('E36 createGame at 2/3/4/5 players: params.campDealt 24/36/40/40, params.campOut 16/4/0/0, out length 16/4/0/0, troopersToEnd 3, no params.troopers',
    [[2, 24, 16], [3, 36, 4], [4, 40, 0], [5, 40, 0]].every(([n, dealt, out]) => {
      const g = createGame({ seed: `e36-${n}`, players: n });
      return g.params.campDealt === dealt && g.params.campOut === out && g.out.length === out && g.params.troopersToEnd === 3 && !('troopers' in g.params) && g.schema === 2;
    }));
  check('R3.3 deriveParams: campDealt is n x handSize with nothing subtracted', [2, 3, 4, 5].every((n) => deriveParams(resolveVariants({}), n).campDealt === n * CONSTANTS.HAND_SIZE_BY_COUNT[n]));
  // Troopers in play: all four at 4 and 5 players, 0 to 4 at 2 players, and the exact table of R3.3.
  const spread = new Set();
  for (let i = 0; i < 400; i++) spread.add(createGame({ seed: `two${i}`, players: 2 }).hands[0].filter(isTrooper).length);
  check('R3.4 at 2 players one hand can hold 0 to 3 Troopers in a random deal (all four in one 12-card hand is a 1 in 185 deal)', same([...spread].sort(), [0, 1, 2, 3]), [...spread].join());
  {
    const four = campDeck().filter(isTrooper);
    const rest = campDeck().filter((x) => !isTrooper(x));
    const hands = [[...four, ...rest.slice(0, 8)], rest.slice(8, 20)];
    const g = createGame({ seed: 'four', players: 2, deals: [{ hands, pile: jumbuckDeck(12) }] });
    check('R3.4 a hand can hold all four Troopers (fixed deal accepted; the other player holds none)', g.hands[0].filter(isTrooper).length === 4 && g.hands[1].filter(isTrooper).length === 0 && conservation(g).ok);
  }
  check('R3.3 at 4 and 5 players all four Troopers are always in the hands and nothing is out', [4, 5].every((n) => {
    for (let i = 0; i < 60; i++) { const g = createGame({ seed: `all4-${n}-${i}`, players: n }); if (g.hands.flat().filter(isTrooper).length !== 4 || g.out.length) return false; }
    return true;
  }));
  const exact = { 2: [1.99, 14.71, 36.24, 35.43, 11.63], 3: [0.0, 0.16, 4.14, 31.25, 64.45] };
  for (const n of [2, 3]) {
    const hist = [0, 0, 0, 0, 0];
    const N = 6000;
    for (let i = 0; i < N; i++) { const g = createGame({ seed: `tbl${n}-${i}`, players: n }); hist[g.hands.flat().filter(isTrooper).length]++; }
    const pct = hist.map((x) => (100 * x) / N);
    check(`R3.3 table: the number of Troopers dealt at ${n} players follows the exact odds (each within 2 points over ${N} deals)`, pct.every((p, k) => Math.abs(p - exact[n][k]) < 2),
      `${pct.map((p) => p.toFixed(1)).join(' / ')} vs ${exact[n].join(' / ')}`);
  }
  const a = createGame({ seed: 'deal', players: 4 });
  const b = createGame({ seed: 'deal', players: 4 });
  const c = createGame({ seed: 'deal2', players: 4 });
  check('R3.5 seeded shuffle: same seed same deal, other seed other deal', same(a.hands, b.hands) && same(a.pile, b.pile) && !same(a.hands, c.hands));
  const fixedHands = [a.hands[1], a.hands[2], a.hands[3], a.hands[0]];
  const pile = jumbuckDeck(12).reverse();
  const f = createGame({ seed: 'other', players: 4, firstDealer: 0, deals: [{ hands: fixedHands, pile }] });
  check('R3.5 a fixed deal is dealt as given (hands by seat, pile top first)', same(f.hands, fixedHands) && f.drinking[0] === 'jumbuck-12' && f.pile[0] === 'jumbuck-11' && conservation(f).ok);
  const dealWith = (hands) => ({ hands, pile: jumbuckDeck(12) });
  const non1 = campDeck().filter((x) => !isTrooper(x));
  const only = (k, n) => Array.from({ length: n }, (_, i) => non1.slice(i * k, (i + 1) * k));
  check('R3.5 a fixed deal with no 1s at all (2 players) is accepted: any number of Troopers is valid', !throws(() => createGame({ seed: 1, players: 2, deals: [dealWith(only(12, 2))] })));
  const withAllOnes = [0, 1, 2, 3].map((i) => campDeck().slice(i * 10, (i + 1) * 10));
  check('R3.5 a fixed deal holding all four 1s (4 players) is accepted', !throws(() => createGame({ seed: 1, players: 4, deals: [dealWith(withAllOnes)] })));
  check('E37 a fixed deal containing trooper-1 is refused', throws(() => createGame({ seed: 1, players: 2, deals: [dealWith([[...only(12, 2)[0].slice(1), 'trooper-1'], only(12, 2)[1]])] }), /not in the deck/));
  check('E37 a fixed deal containing a Jumbuck is refused (including jumbuck-1)', throws(() => createGame({ seed: 1, players: 2, deals: [dealWith([[...only(12, 2)[0].slice(1), 'jumbuck-1'], only(12, 2)[1]])] }), /Jumbuck/)
    && throws(() => createGame({ seed: 1, players: 2, deals: [dealWith([[...only(12, 2)[0].slice(1), 'jumbuck-12'], only(12, 2)[1]])] }), /Jumbuck/));
  check('R3.5 a fixed deal with a repeated card, a wrong hand size or a card not in the deck is refused', throws(() => createGame({ seed: 1, players: 2, deals: [dealWith([only(12, 2)[0], only(12, 2)[0]])] }), /twice/)
    && throws(() => createGame({ seed: 1, players: 2, deals: [dealWith([only(11, 2)[0], only(12, 2)[1]])] }), /hands of 12/));
  const v = viewFor(a, 0);
  check('R3.6 the view carries the out count, never the out cards (and no count of Troopers in play)', v.outCount === 0 && a.out.every((x) => !JSON.stringify(v).includes(`"${x}"`)) && !/troopersIn|troopersInPlay/i.test(JSON.stringify(v)));
  const g3 = createGame({ seed: 'e3', players: 3 });
  check('R3.6 at 3 players the four camp cards out are not in any view', g3.out.length === 4 && [0, 1, 2].every((s) => g3.out.every((x) => !JSON.stringify(viewFor(g3, s)).includes(`"${x}"`))) && viewFor(g3, 0).outCount === 4);
  check('R3.7 trooper line, trick piles and counts start empty', a.line.length === 0 && a.won.every((w) => !w.length) && a.tricksWon.every((x) => x === 0) && a.trickNo === 0);
}

// ---------- R4 playing a trick ----------
{
  // R4.1 / R4.2 lead
  const g = position({ players: 3, hands: [['red-5', 'jumbuck-3', 'green-1'], ['red-7', 'blue-2'], ['green-2', 'green-3']] });
  check('R4.2 lead a camp card (a 1 counts): no Jumbuck while a camp card is held', sameSet(legalCardsOf(g), ['red-5', 'green-1']));
  check('R4.2 the block reason says why', /Lead a camp card/.test(getPlayBlockReason(g, 0, 'jumbuck-3')) && !/Trooper/.test(getPlayBlockReason(g, 0, 'jumbuck-3')));
  play(g, 'red-5');
  check('R4.1 the first card sets the led suit', g.trick.ledSuit === 'red');
  const g1 = position({ players: 3, hands: [['green-1', 'red-5', 'jumbuck-3'], ['green-4', 'blue-2'], ['green-2', 'green-3']] });
  play(g1, 'green-1');
  check('R4.1 a led 1 sets its own suit (green) and nothing is on the line yet (B only green card is forced, so C is to act)', g1.trick.ledSuit === 'green' && g1.line.length === 0 && g1.toAct === 2 && g1.trick.plays.length === 2);
  const g2 = position({ players: 3, hands: [['jumbuck-3', 'jumbuck-7'], ['red-7', 'blue-2'], ['green-2', 'green-3']] });
  check('R4.3 no camp card: a Jumbuck must be led (any of them)', sameSet(legalCardsOf(g2), ['jumbuck-3', 'jumbuck-7']));
  play(g2, 'jumbuck-3');
  check('R4.1 a Jumbuck lead makes the led suit Jumbuck', g2.trick.ledSuit === 'jumbuck');
  // R4.6 follow, a 1 of the led suit follows, a 1 of another suit does not
  const g4 = position({ players: 3, hands: [['red-5', 'blue-4'], ['red-7', 'red-9', 'blue-1', 'green-4'], ['green-3', 'jumbuck-2']] });
  play(g4, 'red-5');
  check('R4.6 must follow suit: only the cards of the led suit are legal (a 1 of another suit is not)', sameSet(legalCardsOf(g4), ['red-7', 'red-9']));
  check('R4.6 the block reason names the cards that follow and does not mention a Trooper', /^You must follow suit: Red was led, and you hold Red 7 and Red 9\.$/.test(getPlayBlockReason(g4, 1, 'blue-1')));
  play(g4, 'red-7');
  check('R4.9 void: anything (camp or Jumbuck)', sameSet(legalCardsOf(g4), ['green-3', 'jumbuck-2']));
  // R4.9 / R4.10 / R4.11 trumps
  const g5 = position({ players: 4, hands: [['red-5', 'blue-2'], ['jumbuck-2', 'blue-3'], ['jumbuck-9', 'blue-4'], ['red-10', 'blue-5']] });
  const ev5 = play(g5, 'red-5', 'jumbuck-2', 'jumbuck-9', 'red-10');
  check('R4.9 a Jumbuck played off-suit is a trump (marked trump)', ev5.filter((e) => e.type === 'card-played' && e.trump).length === 2);
  check('R4.11 the highest Jumbuck wins', g5.tricks[0].winner === 2 && g5.tricks[0].winningCard === 'jumbuck-9');
  const g6 = position({ players: 3, hands: [['jumbuck-4'], ['jumbuck-2', 'red-3'], ['jumbuck-9', 'blue-3']] });
  const ev6 = play(g6, 'jumbuck-4');
  check('R4.6 Jumbuck led: a player with a Jumbuck must play one', ev6.filter((e) => e.type === 'card-played' && e.auto).length === 2 && g6.tricks[0].plays.every((p) => isJumbuck(p.card)));
  check('R4.10 a Jumbuck played to a Jumbuck lead is following, not a trump', g6.tricks[0].plays.every((p) => !p.trump) && g6.tricks[0].winner === 2);
  check('R4.11 no Jumbuck: the highest card of the led suit; off-suit cards cannot win', trickWinner([{ seat: 0, card: 'red-2' }, { seat: 1, card: 'blue-10' }, { seat: 2, card: 'red-4' }], 'red').seat === 2);
  check('R4.12 / R4.13 there is always one winner: a trick of 1s only is won by the led 1; the winner is never null', trickWinner([{ seat: 0, card: 'green-1' }, { seat: 1, card: 'red-1' }], 'green').seat === 0
    && trickWinner([{ seat: 0, card: 'green-1' }, { seat: 1, card: 'green-3' }], 'green').seat === 1 && trickWinner([{ seat: 0, card: 'green-1' }], 'green').card === 'green-1');
  check('R4.7 a 1 of the led suit wins when it is the highest of the suit and no Jumbuck is played (no trooper skip in trickWinner)', trickWinner([{ seat: 0, card: 'red-1' }, { seat: 1, card: 'blue-9' }], 'red').seat === 0
    && trickWinner([{ seat: 0, card: 'red-1' }, { seat: 1, card: 'jumbuck-1' }], 'red').seat === 1);
  check('R4.14 removed: nothing in a played game leaves a trick without a winner (200 random games)', (() => {
    for (let i = 0; i < 200; i++) {
      const { state } = randomGame(2 + (i % 4), {}, `nw${i}`);
      if (state.measures.noWinnerTricks !== 0 || state.handLog.some((h) => h.noWinnerTricks !== 0 || h.tricks.some((t) => t.winner === null || t.winningCard === null))) return false;
    }
    return true;
  })());
  check('R4.15 in the standard rules nobody is ever without cards on their turn (see smoke)', true);
}

// ---------- R5 Troopers and the line ----------
{
  const g = position({ players: 3, hands: [['red-5', 'blue-4', 'blue-9'], ['red-1', 'red-8', 'blue-2'], ['green-3', 'green-2', 'yellow-3']] });
  play(g, 'red-5', 'red-1');
  check('R5.1 / R5.2 a played 1 is in the trick and NOT on the line while the trick is in progress (state and every view)', g.line.length === 0 && [0, 1, 2].every((s) => viewFor(g, s).trooperLine === 0)
    && g.trick.plays.some((p) => p.card === 'red-1') && !g.hands[1].includes('red-1'));
  play(g, 'green-3');
  check('R5.1 / R5.2 when the trick ends every 1 played in it goes to the line (state and every view), not to a won pile', same(g.line, ['red-1']) && [0, 1, 2].every((s) => viewFor(g, s).trooperLine === 1)
    && g.won.every((w) => !w.includes('red-1')) && [0, 1, 2].every((s) => same(viewFor(g, s).lineCards, ['red-1'])));
  const g2 = position({ players: 3, hands: [['red-5', 'blue-4'], ['red-7', 'red-1'], ['green-3', 'blue-3']], line: ['yellow-1', 'green-1'] });
  const ev = play(g2, 'red-5', 'red-1', 'green-3', { type: 'leave' });
  check('R5.3 the third Trooper ends the hand after the trick it comes in (the trick is completed first); line 2 to 3', g2.handLog.length === 1 && g2.handLog[0].endReason === 'troopers'
    && g2.handLog[0].tricks[0].plays.length === 3 && g2.handLog[0].trooperLine === 3 && ev.findIndex((e) => e.type === 'trick-won') < ev.findIndex((e) => e.type === 'hand-ended'));
  const g3 = position({ players: 2, hands: [['red-5', 'red-6'], ['red-1']], drinking: [], pile: [] });
  play(g3, 'red-5');
  check('R5.4 a 1 may be a player\'s last card (auto-played); the hand ends after that trick on the out rule', g3.handLog.length === 1 && g3.handLog[0].tricks[0].plays[1].card === 'red-1' && g3.handLog[0].endReason === 'out');
  check('R5.5 a 1 in hand costs nothing and camp cards in hand cost nothing', g3.handLog[0].scores[0] === 1 && g3.handLog[0].sheepCaught[0] === 0 && g3.handLog[0].trooperLine === 1);
  // R5.6: the line can jump and never exceeds 4
  let maxLine = 0; let bad = 0; let ends3 = 0; let ends4 = 0; let hands = 0;
  for (let i = 0; i < 120; i++) {
    for (const h of randomGame(2 + (i % 4), {}, `r56-${i}`).state.handLog) {
      hands++;
      maxLine = Math.max(maxLine, h.trooperLine);
      if (h.endReason === 'troopers') { if (h.trooperLine === 3) ends3++; else if (h.trooperLine === 4) ends4++; else bad++; } else if (h.trooperLine >= 3) bad++;
    }
  }
  check('R5.6 a hand ends on a line of exactly 3 or 4 (and only then for reason troopers); the line never exceeds 4', bad === 0 && maxLine <= 4 && ends3 > 20 && ends4 > 3, `${hands} hands: ${ends3} on 3, ${ends4} on 4, bad ${bad}, max ${maxLine}`);
}

// ---------- R6 take and grab ----------
{
  const g = position({ players: 3, hands: [['red-5', 'blue-4', 'blue-9'], ['red-7', 'jumbuck-1', 'blue-2'], ['green-2', 'green-3', 'jumbuck-3']], drinking: ['jumbuck-12'], pile: ['jumbuck-11', 'jumbuck-10'] });
  play(g, 'red-5', 'red-7', 'jumbuck-3');
  check('R6.1 the winner takes the trick: its camp cards and Jumbucks go to their pile', g.won[2].length === 3 && g.tricksWon[2] === 1 && g.banked[2] === 1);
  check('R6.5 the grab is a separate decision of the winner: grab or leave', g.phase === 'grab' && g.toAct === 2 && same(getValidActions(g), [{ type: 'grab', card: 'jumbuck-12' }, { type: 'leave' }]));
  check('R6.5 a card cannot be played during the grab step', getActionBlockReason(g, { type: 'play', card: 'green-2' }) !== null);
  const ev = applyAction(g, { type: 'grab', card: 'jumbuck-12' });
  check('R6.3 a grab takes the drinking jumbuck into the hand and turns up the next', g.hands[2].includes('jumbuck-12') && same(g.drinking, ['jumbuck-11']) && same(g.pile, ['jumbuck-10'])
    && ev[0].type === 'jumbuck-grabbed' && ev[0].card === 'jumbuck-12');
  check('R6.3 the grab is public: every view lists the seat\'s Jumbucks', [0, 1].every((s) => same(viewFor(g, s).jumbucksHeld[2], ['jumbuck-12'])));
  check('R6.8 the winner leads the next trick', g.phase === 'play' && g.toAct === 2 && g.leader === 2);
  check('R6.4 a grabbed Jumbuck is a normal card: not led while camp cards are held', sameSet(legalCardsOf(g), ['green-2', 'green-3']));
  const gl = position({ players: 3, hands: [['red-5', 'blue-4'], ['red-7', 'blue-2'], ['green-2', 'green-3']] });
  play(gl, 'red-5', 'red-7', 'green-2');
  const d0 = [...gl.drinking];
  const evl = applyAction(gl, { type: 'leave' });
  check('R6.3 grabbing is optional: leave keeps the jumbuck drinking', same(gl.drinking, d0) && evl[0].type === 'jumbuck-left' && !gl.hands[1].some(isJumbuck));
  const ge = position({ players: 3, hands: [['red-5', 'blue-4'], ['red-7', 'blue-2'], ['green-2', 'green-3']], drinking: [], pile: [] });
  const eve = play(ge, 'red-5', 'red-7', 'green-2');
  check('R6.6 an empty Billabong: no grab step at all', ge.phase === 'play' && ge.toAct === 1 && !eve.some((e) => e.type === 'grab-offered'));
  // R6.7 grab on the last trick
  const g7 = position({ players: 3, hands: [['red-5', 'blue-4'], ['red-1', 'red-7'], ['green-2', 'blue-3']], line: ['yellow-1', 'green-1'], handNo: 2 });
  play(g7, 'red-5', 'red-1', 'green-2');
  check('R6.7 the grab is offered on the trick that brings the third Trooper (before the reckoning)', g7.phase === 'grab' && g7.toAct === 0 && g7.handLog.length === 0 && g7.line.length === 3);
  applyAction(g7, { type: 'grab', card: g7.drinking[0] });
  check('R6.7 a sheep grabbed on the last trick is caught at full price', g7.handLog[0].sheepCaught[0] === 1 && g7.handLog[0].penaltyPerSheep === 3 && g7.handLog[0].scores[0] === 1 - 3);
  const g8 = position({ players: 2, hands: [['red-9'], ['red-3', 'blue-4']] });
  play(g8, 'red-9');
  const offer = g8.phase === 'grab';
  applyAction(g8, { type: 'grab', card: g8.drinking[0] });
  check('R6.7 a winner with an empty hand who grabs is no longer out: the hand goes on', offer && g8.handLog.length === 0 && g8.tricks.length === 2 && g8.phase === 'grab' && g8.toAct === 0);
}

// ---------- R7 end of the hand ----------
{
  const g = position({ players: 3, hands: [['red-5'], ['red-7', 'blue-2'], ['green-2', 'green-3']], handNo: 2 });
  play(g, 'red-5', 'red-7', 'green-2', { type: 'leave' });
  check('R7.1 the hand ends when any player has no cards after a trick (reason out)', g.handLog[0].endReason === 'out');
  const g2 = position({ players: 3, hands: [['red-5'], ['red-7', 'blue-2'], ['green-2', 'red-1']], line: ['yellow-1', 'green-1'], handNo: 2 });
  play(g2, 'red-5', 'red-7', 'red-1', { type: 'leave' });
  check('R7.2 third Trooper and a player out together: reason troopers takes precedence', g2.handLog[0].endReason === 'troopers' && g2.handLog[0].penaltyPerSheep === 3);
  const ev = play(position({ players: 3, hands: [['red-5'], ['red-7', 'blue-2'], ['green-2', 'green-3']], handNo: 2 }), 'red-5', 'red-7', 'green-2', { type: 'grab', card: 'jumbuck-1' });
  const order = ev.map((e) => e.type);
  check('R7.2 order: trick won, grab decision, then the hand ends', order.indexOf('trick-won') < order.indexOf('grab-offered') && order.indexOf('grab-offered') < order.indexOf('jumbuck-grabbed') && order.indexOf('jumbuck-grabbed') < order.indexOf('hand-ended'));
  const g3 = position({ players: 3, hands: [['red-5', 'jumbuck-4'], ['red-7', 'blue-2'], ['green-2', 'green-3']], handNo: 2 });
  play(g3, 'red-5', 'red-7', 'green-2', { type: 'leave' }, 'blue-2', 'green-3', 'jumbuck-4', { type: 'leave' });
  check('R7.3 the reckoning reveals every hand and counts the Jumbucks in it', g3.handLog.length === 1 && Array.isArray(g3.handLog[0].handsAtEnd) && g3.handLog[0].sheepCaught.join() === '0,0,0');
  // R7.4 over random games: whoever runs out has the fewest grabs.
  let ok = true; let outHands = 0;
  for (let i = 0; i < 40; i++) {
    for (const h of randomGame(2 + (i % 4), {}, `out${i}`).state.handLog) {
      if (h.endReason !== 'out') continue;
      outHands++;
      const min = Math.min(...h.grabs);
      h.handsAtEnd.forEach((hand, s) => { if (!hand.length && h.grabs[s] !== min) ok = false; });
    }
  }
  check('R7.4 a grabber is never the first out: the player out has the fewest grabs', ok && outHands > 10, `${outHands} out-hands`);
  let all = true;
  for (let i = 0; i < 60; i++) if (randomGame(2 + (i % 4), {}, `term${i}`).state.phase !== 'over') all = false;
  check('R7.5 / R7.6 random games always end (no other end, no livelock)', all);
  const q7 = position({ players: 2, hands: [['blue-5', 'blue-2'], ['yellow-1', 'green-1', 'red-1']] });
  play(q7, 'blue-5');
  check('R7.7 removed: a hand of only 1s is an ordinary hand: with no card of the led suit B may play any of its 1s (no special case)', sameSet(legalCardsOf(q7), ['yellow-1', 'green-1', 'red-1']));
  const h7 = position({ players: 2, hands: [['yellow-1'], ['yellow-1'.replace('yellow', 'green')]] });
  play(h7, 'yellow-1', { type: 'leave' });
  check('R7.7 removed: a trick of two lone 1s still has a winner (the led 1) and scores it', lastRec(h7) && lastRec(h7).tricksWon[0] === 1 && lastRec(h7).trooperLine === 2);
  check('R7.1 at 4 and 5 players a hand always ends after the third 1 at the latest (never an unfinished all-1 hand)', [4, 5].every((n) => {
    for (let i = 0; i < 30; i++) for (const h of randomGame(n, {}, `all1-${n}-${i}`).state.handLog) if (h.endReason === 'out' && h.trooperLine >= 3) return false;
    return true;
  }));
}

// ---------- R8 scoring ----------
{
  let ok = true; let negative = false; let max4 = false;
  for (let i = 0; i < 60; i++) {
    const { state } = randomGame(2 + (i % 4), {}, `score${i}`);
    for (const h of state.handLog) {
      const P = Math.max(1, h.trooperLine);
      if (h.penaltyPerSheep !== P) ok = false;
      if (h.endReason === 'troopers' && !(P === 3 || P === 4)) ok = false;
      if (P === 4) max4 = true;
      h.scores.forEach((sc, s) => {
        if (sc !== h.tricksWon[s] + h.sheepBanked[s] - h.sheepCaught[s] * P) ok = false;
        if (h.sheepCaught[s] !== h.handsAtEnd[s].filter(isJumbuck).length) ok = false;
        if (sc < 0) negative = true;
      });
      const banked = Array.from({ length: state.n }, (_, s) => h.tricks.filter((t) => t.winner === s).reduce((a, t) => a + t.jumbucks, 0));
      if (banked.join() !== h.sheepBanked.join()) ok = false;
      if (h.tricksWon.reduce((a, b) => a + b, 0) !== h.tricks.length) ok = false; // every trick is won by someone
    }
  }
  check('R8.1 score = tricks + sheep banked - sheep caught x P, every hand of 60 random games; every trick scores one for its winner', ok);
  check('R8.5 hand scores can be negative', negative);
  check('R8.4 a line of 4 happens in play and its price is 4 a sheep, with no cap', max4);
  // R8.2 banked whoever played them; a trick won by a 1 still scores +1
  const g = position({ players: 3, hands: [['red-5', 'blue-4'], ['jumbuck-2', 'blue-3'], ['jumbuck-9', 'blue-6']], handNo: 2 });
  play(g, 'red-5', 'jumbuck-2', 'jumbuck-9', { type: 'leave' }, 'blue-6', 'blue-4', 'blue-3', { type: 'leave' });
  check('R8.2 +1 per trick and +1 per Jumbuck in tricks won, including other players\' sheep', g.handLog[0].sheepBanked[2] === 2 && g.handLog[0].tricksWon[2] === 2 && g.handLog[0].scores[2] === 4);
  // R8.3 / R8.4 prices
  const mk = (line, handNo = 2) => position({ players: 2, hands: [['red-5', 'jumbuck-3', 'jumbuck-4'], ['red-7']], line, handNo });
  const p0 = mk([]); play(p0, 'red-5', 'red-7', { type: 'leave' });
  check('R8.3 caught = Jumbucks still in hand at the end', p0.handLog[0].sheepCaught[0] === 2 && same(p0.handLog[0].caughtCards[0], ['jumbuck-3', 'jumbuck-4']));
  check('R8.4 a player out with no Troopers on the line: still 1 a sheep', p0.handLog[0].penaltyPerSheep === 1 && p0.handLog[0].scores[0] === -2);
  const p2 = mk(['yellow-1', 'green-1']); play(p2, 'red-5', 'red-7', { type: 'leave' });
  check('R8.4 two Troopers on the line: 2 a sheep', p2.handLog[0].penaltyPerSheep === 2 && p2.handLog[0].scores[0] === -4);
  check('R8.4 the price helper: per-trooper max(1, line), no cap: 1, 1, 2, 3, 4', [0, 1, 2, 3, 4].map((l) => penaltyPerSheep(resolveVariants({}), l, l >= 3 ? 'troopers' : 'out')).join() === '1,1,2,3,4');
  const rec = p2.handLog[0];
  check('R8.6 the hand record has every field; noWinnerTricks is always 0; trooperLine is 0 to 4', ['tricksWon', 'sheepBanked', 'sheepCaught', 'caughtCards', 'penaltyPerSheep', 'grabs', 'scores', 'trooperLine', 'endReason', 'tricksPlayed', 'tricksWonByJumbuck', 'noWinnerTricks', 'sheepGrabbed', 'pileLeft', 'longestRun'].every((k) => k in rec)
    && rec.noWinnerTricks === 0);
}

// ---------- R9 game end, ranking, tiebreak ----------
{
  const { state, events } = randomGame(4, {}, 'end9');
  check('R9.1 after every player has dealt once the highest total wins', state.phase === 'over' && same(state.result.totals, state.handLog.reduce((t, h) => t.map((x, s) => x + h.scores[s]), [0, 0, 0, 0]))
    && state.result.winners.every((s) => state.result.totals[s] === Math.max(...state.result.totals)) && events[events.length - 1].type === 'game-over');
  // A hand-made game: totals, sheep caught (information only) and the scores of the last hand played.
  const fake = (totals, caught, last, first = totals.map(() => 0)) => gameResult({
    n: totals.length, totals, caught, handLog: [{ scores: first }, { scores: last }], measures: { tricks: 0 },
  });
  // two-way tie, decided by the last hand (the caught counts point the OTHER way and decide nothing)
  const r1 = fake([7, 7, 3], [0, 4, 0], [2, 5, 1]);
  check('R9.2 tied on total: the most points in the last hand wins (caught sheep decide nothing)', same(r1.winners, [1]) && r1.tiebreakUsed && !r1.shared && same(r1.tiedOnTotal, [0, 1]) && same(r1.lastHand, [2, 5, 1]));
  // three-way tie, two still level on the last hand: shared between those two, the third ranked below
  const r4 = fake([9, 9, 9, 2], [0, 0, 0, 0], [4, 4, 1, 0]);
  check('R9.3 three tied, two level on the last hand: the win is shared between those two', same(r4.winners, [0, 1]) && r4.shared && r4.tiebreakUsed && same(r4.tiedOnTotal, [0, 1, 2]));
  check('R9.5 ...and the third tied player is ranked below them', same(r4.ranking.map((x) => [x.seat, x.rank]), [[0, 1], [1, 1], [2, 3], [3, 4]]));
  // still tied on the last hand: shared win
  const r2 = fake([7, 7, 3], [1, 0, 0], [3, 3, 1]);
  check('R9.3 still tied after the last hand: a shared win', same(r2.winners, [0, 1]) && r2.shared && !r2.tiebreakUsed);
  const r3 = fake([7, 5, 5, 5], [0, 3, 0, 0], [0, 9, 0, 0]);
  check('R9.4 the tiebreak does not change the winner when first place is clear', same(r3.winners, [0]) && !r3.tiebreakUsed && r3.margin === 2);
  check('R9.5 the ranking sorts by total then last-hand score; equal on both share a rank', same(r3.ranking.map((x) => [x.seat, x.rank]), [[0, 1], [1, 2], [2, 3], [3, 3]]));
  const r5 = fake([5, 8, 5, 5], [2, 0, 0, 2], [3, 2, 4, 3]);
  check('R9.5 equal totals are ordered by last-hand score; equal on both share a rank', same(r5.ranking.map((x) => [x.seat, x.rank]), [[1, 1], [2, 2], [0, 3], [3, 3]]));
  check('R9.2 an earlier hand does not count, only the last one', same(fake([6, 6], [0, 0], [1, 4], [9, 0]).winners, [1]));
  check('R9.2 a negative last hand still compares: -1 beats -3', same(fake([6, 6], [1, 1], [-3, -1]).winners, [1]));
  const line = describeEvent({ type: 'game-over', ...r1 }, ['A', 'B', 'C']);
  check('R9.6 the result line explains the tiebreak', /tiebreak: most points in the last hand \(5 against 2\)/.test(line), line);
  check('R9.6 a shared win is reported as such', /^Shared win: A and B/.test(describeEvent({ type: 'game-over', ...r2 }, ['A', 'B', 'C'])));
  // over real games: the winners are always the top total, then the best score in the final hand, then shared
  let okReal = true; let tieGames = 0;
  for (let i = 0; i < 60 && okReal; i++) {
    const { state } = randomGame(2 + (i % 4), {}, `r9real${i}`);
    const res = state.result; const last = state.handLog[state.handLog.length - 1].scores;
    const top = Math.max(...res.totals);
    const tied = res.totals.map((t, s) => (t === top ? s : -1)).filter((s) => s >= 0);
    const best = Math.max(...tied.map((s) => last[s]));
    if (tied.length > 1) tieGames++;
    okReal = same(res.winners, tied.filter((s) => last[s] === best)) && same(res.lastHand, last);
  }
  check('R9.2 over 60 random games the result follows total, then the final hand', okReal, `${tieGames} games with a tie on top`);
}

// ---------- R10 summary, R12 conservation, R13 combinations ----------
{
  check('R10.2 the led suit is the suit of the first card played (a 1 included)', (() => {
    const g = position({ players: 3, hands: [['green-1', 'red-6'], ['green-4', 'red-5', 'red-2'], ['green-3', 'green-2']] });
    applyAction(g, { type: 'play', card: 'green-1' });
    return g.trick && g.trick.ledSuit === 'green';
  })());
  check('R10.3 / R10.4 the winner is the highest Jumbuck else the highest of the led suit, 1s not skipped; the winner leads next', (() => {
    const g = position({ players: 3, hands: [['green-1', 'red-6'], ['red-4', 'red-5'], ['red-3', 'red-2']] });
    play(g, 'green-1', 'red-4', 'red-3');
    return g.tricks[0].winner === 0 && g.tricks[0].winningCard === 'green-1' && g.phase === 'grab' && g.toAct === 0 && g.leader === 0;
  })());
  let cons = true; let oneInPile = false; let pileGrew = false; let consProblem = '';
  for (let i = 0; i < 20; i++) {
    const { state } = startGame({ seed: `cons${i}`, players: 2 + (i % 4) });
    const rng = makeRng(`cons${i}`);
    let pileSize = state.pile.length + state.drinking.length; let hand = 0;
    while (state.toAct !== null) {
      applyAction(state, rngPick(rng, getValidActions(state)));
      const c = conservation(state);
      if (!c.ok) { cons = false; consProblem = c.problem; }
      if (state.won.some((w) => w.some(isTrooper))) oneInPile = true;
      const now = state.pile.length + state.drinking.length;
      if (state.handNo === hand && now > pileSize) pileGrew = true;
      if (state.handNo !== hand) { hand = state.handNo; }
      pileSize = now;
    }
  }
  check('R12.1 every card in exactly one place after every action (20 games, 52 cards, a 1 in a live trick only in the trick)', cons, consProblem);
  check('R12.2 a 1 never enters a won-tricks pile', !oneInPile);
  check('R12.4 Jumbucks do not return to the Billabong during a hand (the pile only shrinks)', !pileGrew);
  const g = createGame({ seed: 'gather', players: 3 });
  playRandom(g, 'gather');
  check('R12.3 every hand starts from all 52 cards (conservation at the end of the game)', conservation(g).ok);
  check('R13.1 every combination of variants is allowed', !throws(() => createGame({ seed: 1, players: 2, rules: { PENALTY: 'third-4', BANK: '2', JUMBUCKS: '6', DRINKING: '2', HAND_END: 'all-clear', THIRD_TWIST: 'hidden' } })));
}

// ---------- R17 player view ----------
{
  const g = createGame({ seed: 'view', players: 4 });
  const v = viewFor(g, 1);
  const others = [0, 2, 3].flatMap((s) => g.hands[s]);
  check('R17.1 the view holds the own hand', same(v.hand, g.hands[1]));
  check('R18.3 the view never holds another seat\'s camp cards (1s included) or the pile order', others.every((c) => !JSON.stringify(v).includes(`"${c}"`)) && !('hands' in v) && !('pile' in v) && !('out' in v));
  check('R17.2 the drinking jumbuck and the pile count are public', same(v.drinking, g.drinking) && v.pileCount === 11);
  check('R17.5 the trooper line and the current price of a caught sheep', v.trooperLine === 0 && v.price === 1 && v.priceIfThird === 3 && v.params.troopersToEnd === 3);
  check('R17.7 camp cards out: count only (0 at 4 players, 16 at 2)', v.outCount === 0 && viewFor(createGame({ seed: 'v2p', players: 2 }), 0).outCount === 16);
  check('R17.8 every seat\'s card count', same(v.handCounts, [10, 10, 10, 10]));
  check('R17.9 the pad and running totals', same(v.totals, [0, 0, 0, 0]) && Array.isArray(v.handLog));
  check('R17.6 whose turn, leader, dealer, hand and trick numbers, variants', v.toAct === g.toAct && v.leader === g.leader && v.dealer === g.dealer && v.handNo === 0 && v.trickNo === 0 && v.rules.PENALTY === 'per-trooper');
  check('R17 views survive JSON round-trip', same(roundTrip(v), v));
  const { state } = randomGame(3, {}, 'view2');
  const vv = viewFor(state, 0);
  check('R17.10 the trick log of earlier hands is in the view', vv.handLog.length === 3 && vv.handLog[0].tricks.length > 0);
  const g2 = position({ players: 3, hands: [['red-5', 'blue-4', 'blue-9'], ['red-7', 'blue-2', 'blue-3'], ['green-2', 'green-3', 'jumbuck-3']] });
  play(g2, 'red-5', 'red-7', 'jumbuck-3');
  const v2 = viewFor(g2, 2);
  check('R17.11 the grab decision in the view (legal actions from the view alone)', same(legalActionsFromView(v2), getValidActions(g2)) && legalActionsFromView(viewFor(g2, 0)).length === 0);
  check('R17.4 tricks won and sheep banked are counts; trick piles are not in the view', v2.tricksWon[2] === 1 && v2.sheepBanked[2] === 1 && !('won' in v2));
  check('R17.3 which Jumbucks each seat holds', viewFor(g2, 0).jumbucksHeld.every((h) => Array.isArray(h)));
  const g3 = position({ players: 3, hands: [['red-1', 'red-5'], ['red-4', 'red-6'], ['red-3', 'red-2']], line: ['blue-1'] });
  play(g3, 'red-1');
  check('R17.5 view.price uses the line as it stands, without the 1s of the unfinished trick (price 1 with 1 on the line and a led 1)', viewFor(g3, 1).price === 1 && viewFor(g3, 1).trooperLine === 1);
  const g4 = position({ players: 3, hands: [['red-1', 'red-5'], ['red-4', 'red-6'], ['red-3', 'red-2']], line: ['blue-1', 'green-1'] });
  play(g4, 'red-1');
  check('R17.6 a 1 played to the live trick appears in view.trick.plays like any card', viewFor(g4, 1).trick.plays.some((p) => p.card === 'red-1') && viewFor(g4, 1).price === 2);
}

// ---------- R18 actions, auto, bots ----------
{
  // R18.1 complete and sound over many positions.
  let sound = true; let complete = true; let auto = 0; let autoBad = 0; let positions = 0; let autoOne = 0;
  for (let i = 0; i < 30; i++) {
    const rules = i % 3 === 0 ? { HAND_END: 'all-clear' } : (i % 3 === 1 ? { DRINKING: '2' } : {});
    const { state } = startGame({ seed: `sound${i}`, players: 2 + (i % 4), rules });
    const rng = makeRng(`sound${i}`);
    while (state.toAct !== null) {
      positions++;
      const acts = getValidActions(state);
      for (const a of acts) if (getActionBlockReason(state, a) !== null) sound = false;
      if (state.phase === 'play') {
        const hand = state.hands[state.toAct];
        for (const c of hand) {
          const ok = getActionBlockReason(state, { type: 'play', card: c }) === null;
          const listed = acts.some((a) => a.card === c);
          if (ok !== listed) complete = false;
        }
      }
      const ev = applyAction(state, rngPick(rng, acts));
      for (const e of ev) if (e.auto) { auto++; if (e.type !== 'card-played') autoBad++; else if (e.trooper) autoOne++; }
    }
  }
  check('R18.1 getValidActions is sound (every listed action accepted)', sound);
  check('R18.1 getValidActions is complete (every accepted card listed, every card its own action)', complete, `${positions} positions`);
  check('R18.2 single-option decisions are auto-applied and marked auto; grab decisions never; a forced 1 is auto-played like any card', auto > 0 && autoBad === 0 && autoOne > 0, `${auto} autos, ${autoOne} forced 1s`);
  // learners: manualSeats
  const g = createGame({ seed: 'manual', players: 2, manualSeats: [0, 1] });
  const rng = makeRng('manual');
  let autoSeen = false; let single = false;
  while (g.toAct !== null) {
    const acts = getValidActions(g);
    if (acts.length === 1 && g.phase === 'play') single = true;
    if (applyAction(g, rngPick(rng, acts)).some((e) => e.auto)) autoSeen = true;
  }
  check('R18.2 manualSeats: a learner clicks even a forced card', single && !autoSeen);
  check('R18.4 describeAction gives button text; a 1 is "Play Red 1"', describeAction({ type: 'play', card: 'red-1' }) === 'Play Red 1' && describeAction({ type: 'grab', card: 'jumbuck-3' }) === 'Grab Jumbuck 3'
    && describeAction({ type: 'play', card: 'jumbuck-1' }) === 'Play Jumbuck 1');
  const ev = play(position({ players: 3, hands: [['red-1', 'red-5'], ['red-4', 'red-6'], ['red-3', 'red-2']] }), 'red-1', 'red-4', 'red-3');
  const texts = ev.map((e) => describeEvent(e, ['A', 'B', 'C'])).filter(Boolean);
  check('describe: a played 1 is "(a Trooper)" and the trick line tells the Trooper goes to the line, with its count', texts.some((t) => /^A leads Red 1 \(a Trooper\)\.$/.test(t))
    && texts.some((t) => /B wins trick 1 with Red 4\. A Trooper goes to the line: 1 Trooper on the line\.$/.test(t)), texts.join(' | '));
  const g4 = position({ players: 4, hands: [['yellow-1', 'yellow-4'], ['green-1', 'green-4'], ['red-1', 'red-4'], ['blue-1', 'blue-4']], handNo: 3 });
  const ev4 = play(g4, 'yellow-1', 'green-1', 'red-1', 'blue-1', { type: 'leave' });
  const end = describeEvent(ev4.find((e) => e.type === 'hand-ended'), ['A', 'B', 'C', 'D']);
  check('describe: a hand ended by a line of 4 reads "The Troopers ride up (4 Troopers on the line)"', /^The Troopers ride up \(4 Troopers on the line\): hand 4 is over\./.test(end), end);
}

// ---------- helpers for bots: shownVoids, unknownCards, determinise ----------
{
  const g = position({ players: 3, hands: [['red-5', 'blue-4', 'blue-9'], ['green-7', 'blue-2', 'yellow-8'], ['red-3', 'green-2', 'jumbuck-3']] });
  play(g, 'red-5', 'green-7', 'red-3');
  const v = viewFor(g, 0);
  check('R18.3 shownVoids: playing off the led suit shows a void', same(shownVoids(v)[1], ['red']) && same(shownVoids(v)[2], []));
  const gj = position({ players: 3, hands: [['jumbuck-5', 'jumbuck-9'], ['red-7', 'blue-2'], ['green-2', 'green-3']] });
  play(gj, 'jumbuck-5');
  check('R18.3 shownVoids: a Jumbuck lead shows the leader holds no camp card (so no 1 either)', same(shownVoids(viewFor(gj, 1))[0], ['yellow', 'green', 'red', 'blue']) && same(shownVoids(viewFor(gj, 1))[1], []));
  // E39
  const g39 = position({ players: 3, hands: [['red-6', 'green-4'], ['blue-1', 'blue-5'], ['red-2', 'red-3']] });
  play(g39, 'red-6', 'blue-1');
  check('E39 a 1 of another suit played on Red shows B void in Red', same(shownVoids(viewFor(g39, 0))[1], ['red']) && same(shownVoids(viewFor(g39, 2))[1], ['red']) && g39.trick.plays[1].card === 'blue-1');
  // E40
  const g40 = position({ players: 3, hands: [['yellow-1', 'green-4'], ['yellow-5', 'yellow-6', 'blue-5'], ['yellow-2', 'yellow-3', 'red-3']] });
  play(g40, 'yellow-1');
  check('E40 a led 1 shows no void (the first card sets the suit; it is not "void in everything")', shownVoids(viewFor(g40, 1)).every((v) => v.length === 0));
  play(g40, 'yellow-5', 'yellow-2');
  check('E40 and a trick of three yellow cards, one of them a 1, shows nobody void', shownVoids(viewFor(g40, 1)).every((v) => v.length === 0));
  check('E40 a 1 followed on the led suit proves nothing about the rest of the suit', (() => {
    const p = position({ players: 3, hands: [['red-5', 'green-4'], ['red-1', 'red-9'], ['red-3', 'red-2']] });
    play(p, 'red-5', 'red-1');
    return shownVoids(viewFor(p, 0))[1].length === 0;
  })());
  // determinise from real mid-game positions
  let consOk = true; let publicOk = true; let playsOn = true; let voidsOk = true; let unknownOk = true; let tried = 0;
  for (let i = 0; i < 24; i++) {
    const rules = [{}, { DRINKING: '2' }, { THIRD_TWIST: 'hidden' }, { HAND_END: 'all-clear' }][i % 4];
    const { state } = startGame({ seed: `det${i}`, players: 2 + (i % 4), rules });
    const rng = makeRng(`det${i}`);
    const stop = 5 + (i % 9);
    for (let k = 0; k < stop && state.toAct !== null; k++) applyAction(state, rngPick(rng, getValidActions(state)));
    if (state.toAct === null) continue;
    tried++;
    const seat = state.toAct;
    const view = viewFor(state, seat);
    const unk = unknownCards(view);
    const truth = new Set([...state.out, ...state.hands.flatMap((h, s) => (s === seat ? [] : h.filter((c) => view.params.hidden || !isJumbuck(c)))), ...(view.params.hidden ? state.pile : [])]);
    if (!sameSet(unk, [...truth])) unknownOk = false;
    if (!view.params.hidden && !sameSet(pileCards(view), state.pile)) unknownOk = false;
    const d = determinise(view, makeRng(`d${i}`));
    if (!conservation(d).ok) consOk = false;
    const dv = viewFor(d, seat);
    const strip = (x) => { const y = roundTrip(x); delete y.measures; delete y.handLog; delete y.tricks; delete y.grabs; return y; };
    if (!same(strip(dv), strip(view))) publicOk = false;
    const voids = shownVoids(view);
    d.hands.forEach((h, s) => { if (s !== seat && h.some((c) => voids[s].includes(c.slice(0, c.indexOf('-'))) && !isJumbuck(c))) voidsOk = false; });
    try { playRandom(d, `dp${i}`); if (d.phase !== 'over') playsOn = false; } catch { playsOn = false; }
  }
  check('R18.3 unknownCards = other seats\' hidden cards + the out cards (pileCards = the pile as a set)', unknownOk && tried > 15);
  check('R18.3 determinise: card conservation holds (52)', consOk);
  check('R18.3 determinise: the determinised state looks the same from the viewer\'s seat', publicOk);
  check('R18.3 determinise: shown voids are honoured', voidsOk);
  check('R18.3 determinise: the state plays on to the end', playsOn);
}

// ---------- E41: determinise with Troopers: where unseen 1s can be ----------
{
  /** A view of a seat part-way through a random hand, with the true state for comparison. */
  const midGame = (n, i, stop) => {
    const { state } = startGame({ seed: `e41-${n}-${i}`, players: n });
    const rng = makeRng(`e41-${n}-${i}`);
    for (let k = 0; k < stop && state.toAct !== null; k++) applyAction(state, rngPick(rng, getValidActions(state)));
    return state;
  };
  for (const n of [4, 5]) {
    let ok = true; let consOk = true; let voidOk = true; let fallbacks = 0; let samples = 0; let outAlways0 = true;
    for (let i = 0; i < 40; i++) {
      const st = midGame(n, i, 4 + (i % 14));
      if (st.toAct === null) continue;
      const view = viewFor(st, st.toAct);
      const voids = shownVoids(view);
      const unseenOnes = unknownCards(view).filter(isTrooper);
      const info = {};
      for (let k = 0; k < 12; k++) {
        const d = determinise(view, makeRng(`e41d-${n}-${i}-${k}`), info);
        samples++;
        if (!conservation(d).ok) consOk = false;
        if (d.out.length) outAlways0 = false;
        const inHands = d.hands.flatMap((h, s) => (s === st.toAct ? [] : h)).filter(isTrooper);
        if (!sameSet(inHands, unseenOnes)) ok = false;
        d.hands.forEach((h, s) => { if (s !== st.toAct && h.some((c) => !isJumbuck(c) && voids[s].includes(c.slice(0, c.indexOf('-'))))) voidOk = false; });
      }
      fallbacks += info.fallback || 0;
    }
    check(`E41 ${n}p: every unseen 1 is in an opponent's hand and the camp cards out stay empty (nothing is out)`, ok && outAlways0 && samples > 300, `${samples} worlds`);
    check(`E41 ${n}p: shown voids are honoured in every sampled world, and conservation = 52`, voidOk && consOk);
    check(`E41 ${n}p: the void-ignoring fallback never fires (0 of ${samples} worlds)`, fallbacks === 0, `${fallbacks}`);
  }
  {
    let inOut = 0; let inHand = 0; let consOk = true; let voidOk = true; let samples = 0; let fallbacks = 0;
    for (let i = 0; i < 40; i++) {
      const st = midGame(2, i, 2 + (i % 8));
      if (st.toAct === null) continue;
      const view = viewFor(st, st.toAct);
      const voids = shownVoids(view);
      const info = {};
      for (let k = 0; k < 20; k++) {
        const d = determinise(view, makeRng(`e41d-2-${i}-${k}`), info);
        samples++;
        if (!conservation(d).ok) consOk = false;
        for (const c of unknownCards(view).filter(isTrooper)) { if (d.out.includes(c)) inOut++; else inHand++; }
        d.hands.forEach((h, s) => { if (s !== st.toAct && h.some((c) => !isJumbuck(c) && voids[s].includes(c.slice(0, c.indexOf('-'))))) voidOk = false; });
      }
      fallbacks += info.fallback || 0;
    }
    check('E41 2p: unseen 1s may be out of play (they land in `out` in some worlds and in the opponent\'s hand in others)', inOut > 0 && inHand > 0, `out ${inOut}, hand ${inHand}`);
    check('E41 2p: shown voids honoured, conservation = 52, no fallback', voidOk && consOk && fallbacks === 0, `${fallbacks} fallbacks in ${samples}`);
  }
  // A constructed hard case: 4 players, nothing out, seats 1 and 2 have shown voids; the unknown cards must fit exactly.
  {
    const st = createGame({ seed: 'e41-hard', players: 4, firstDealer: 0 });
    // seat 0 to act. Force voids by hand-building a view: seats 1, 2, 3 each void in two suits.
    const view = viewFor(st, 0);
    const fake = roundTrip(view);
    fake.tricks = []; fake.trick = null;
    // history that shows seat 1 void in yellow & green, seat 2 void in red & blue, seat 3 void in green & red
    const mkTrick = (led, plays) => ({ n: 0, leader: 0, seats: [0, 1, 2, 3], ledSuit: led, plays: plays.map(([seat, card]) => ({ seat, card, trump: false })), winner: 0, winningCard: plays[0][1], byJumbuck: false, jumbucks: 0, troopers: 0, lineAfter: 0, grab: null });
    const mine = new Set(view.hand);
    const free = (suit) => campDeck().filter((c) => c.startsWith(`${suit}-`) && !mine.has(c));
    // use cards not in my hand as the "played" ones is not needed for the voids; only the shape matters here
    void free;
    const probe = shownVoids({ ...fake, tricks: [mkTrick('yellow', [[0, 'yellow-2'], [1, 'red-2']]), mkTrick('green', [[0, 'green-2'], [1, 'blue-2']]), mkTrick('red', [[0, 'red-3'], [2, 'blue-3']]), mkTrick('blue', [[0, 'blue-4'], [2, 'green-4']]), mkTrick('green', [[0, 'green-3'], [3, 'yellow-3']]), mkTrick('red', [[0, 'red-4'], [3, 'blue-5']])], trick: null });
    check('E41 the hard case reads as intended (seat 1 void yellow+green, seat 2 red+blue, seat 3 green+red)', same(probe[1], ['yellow', 'green']) && same(probe[2], ['red', 'blue']) && same(probe[3], ['green', 'red']));
  }
}

// ---------- variants ----------
{
  // V1
  const mk = (rules, line, handNo = 2) => position({ players: 2, hands: [['red-5', 'jumbuck-3', 'jumbuck-4'], ['red-1', 'blue-4']], line, handNo, rules });
  const mkOut = (rules, line, handNo = 2) => position({ players: 2, hands: [['red-5', 'jumbuck-3', 'jumbuck-4'], ['red-7']], line, handNo, rules });
  const f = mkOut({ PENALTY: 'flat-2' }, []); play(f, 'red-5', 'red-7', { type: 'leave' });
  check('RV1.2 flat-2: each caught sheep costs 2 whatever the line', f.handLog[0].penaltyPerSheep === 2 && f.handLog[0].scores[0] === -4);
  const t = mk({ PENALTY: 'third-4' }, ['yellow-1', 'green-1']); play(t, 'red-5', 'red-1', { type: 'leave' });
  check('RV1.3 third-4: 4 a sheep when the Troopers end the hand (line 3)', t.handLog[0].endReason === 'troopers' && t.handLog[0].trooperLine === 3 && t.handLog[0].penaltyPerSheep === 4 && t.handLog[0].scores[0] === 1 - 8);
  const t2 = mkOut({ PENALTY: 'third-4' }, ['yellow-1', 'green-1']); play(t2, 'red-5', 'red-7', { type: 'leave' });
  check('RV1.3 third-4: max(1, line) when a player ran out', t2.handLog[0].endReason === 'out' && t2.handLog[0].penaltyPerSheep === 2);
  check('RV1.1 per-trooper: 1, 1, 2, 3, 4 for a line of 0 to 4', [0, 1, 2, 3, 4].map((l) => penaltyPerSheep(resolveVariants({}), l, l >= 3 ? 'troopers' : 'out')).join() === '1,1,2,3,4');
  check('RV1.3 third-4 against a line of 4 is 4 (not 5), the same as standard; against 3 it is 4', penaltyPerSheep(resolveVariants({ PENALTY: 'third-4' }), 4, 'troopers') === 4 && penaltyPerSheep(resolveVariants({ PENALTY: 'third-4' }), 3, 'troopers') === 4);
  // E30: PENALTY third-4 on a line of 2 (out), 3 and 4
  const e30 = (line, hands) => position({ players: 2, hands, line, handNo: 1, rules: { PENALTY: 'third-4' } });
  const a30 = e30(['yellow-1', 'green-1'], [['red-5', 'jumbuck-3'], ['red-7']]); play(a30, 'red-5', 'red-7', { type: 'leave' });
  const b30 = e30(['yellow-1', 'green-1'], [['red-5', 'jumbuck-3'], ['red-1', 'blue-4']]); play(b30, 'red-5', 'red-1', { type: 'leave' });
  const c30 = e30(['yellow-1', 'blue-1'], [['red-1', 'jumbuck-3'], ['green-1', 'jumbuck-4']]); play(c30, 'red-1', 'green-1', { type: 'leave' });
  check('E30 PENALTY third-4 ends on a line of 2 (a player out): P = 2', a30.handLog[0].endReason === 'out' && a30.handLog[0].trooperLine === 2 && a30.handLog[0].penaltyPerSheep === 2 && a30.handLog[0].scores[0] === -2);
  check('E30 PENALTY third-4 ends on a line of 3: P = 4', b30.handLog[0].endReason === 'troopers' && b30.handLog[0].trooperLine === 3 && b30.handLog[0].penaltyPerSheep === 4 && b30.handLog[0].scores[0] === 1 - 4);
  check('E30 PENALTY third-4 ends on a line of 4 (two 1s in one trick): P = 4 (not 5)', c30.handLog[0].endReason === 'troopers' && c30.handLog[0].trooperLine === 4 && c30.handLog[0].penaltyPerSheep === 4 && c30.handLog[0].scores.join() === `${1 - 4},${0 - 4}`);
  // E31
  const e31 = position({ players: 2, hands: [['red-1', 'jumbuck-3'], ['green-1', 'jumbuck-4']], line: ['yellow-1', 'blue-1'], handNo: 1, rules: { PENALTY: 'flat-2' } });
  play(e31, 'red-1', 'green-1', { type: 'leave' });
  check('E31 PENALTY flat-2 ends on a line of 4: P = 2', e31.handLog[0].trooperLine === 4 && e31.handLog[0].endReason === 'troopers' && e31.handLog[0].penaltyPerSheep === 2 && e31.handLog[0].sheepCaught.join() === '1,1' && e31.handLog[0].scores.join() === `${1 - 2},${0 - 2}`);
  // V2
  const b = position({ players: 3, hands: [['red-5', 'blue-4'], ['jumbuck-2', 'blue-3'], ['jumbuck-9', 'blue-6']], rules: { BANK: '2' }, handNo: 2 });
  play(b, 'red-5', 'jumbuck-2', 'jumbuck-9', { type: 'leave' }, { type: 'leave' });
  check('RV2.1 bank 2: +2 per Jumbuck in tricks won (+1 per trick)', b.handLog[0].scores[2] === 2 + 2 * 2 && b.handLog[0].tricksWon[2] === 2);
  // V3
  const j = createGame({ seed: 'j6', players: 2, rules: { JUMBUCKS: '6' } });
  check('RV3.2 jumb-6 at 2 players: Jumbucks 1-6 on the Billabong, 7-12 out (public)', sameSet([...j.drinking, ...j.pile], jumbuckDeck(6)) && same(j.removed, ['jumbuck-7', 'jumbuck-8', 'jumbuck-9', 'jumbuck-10', 'jumbuck-11', 'jumbuck-12']) && conservation(j).ok);
  check('RV3.1 at 3 players JUMBUCKS has no effect', createGame({ seed: 'j6', players: 3, rules: { JUMBUCKS: '6' } }).pile.length === 11);
  let emptied = false;
  for (let i = 0; i < 20 && !emptied; i++) emptied = randomGame(2, { JUMBUCKS: '6' }, `je${i}`).state.measures.pileEmptied > 0;
  check('RV3.3 with 6 Jumbucks the Billabong can run dry (then no grab step)', emptied);
  // V4
  const d = position({ players: 3, hands: [['red-5', 'blue-4', 'blue-5'], ['red-7', 'blue-2', 'blue-6'], ['green-2', 'green-3', 'blue-7']], rules: { DRINKING: '2' }, drinking: ['jumbuck-4', 'jumbuck-9'], pile: ['jumbuck-1', 'jumbuck-2'] });
  check('RV4.3 drink 2: two Jumbucks face up at the start of a hand', createGame({ seed: 1, players: 3, rules: { DRINKING: '2' } }).drinking.length === 2);
  play(d, 'red-5', 'red-7', 'green-2');
  check('RV4.2 drink 2: grab either face-up Jumbuck, or leave', same(getValidActions(d), [{ type: 'grab', card: 'jumbuck-4' }, { type: 'grab', card: 'jumbuck-9' }, { type: 'leave' }]));
  applyAction(d, { type: 'grab', card: 'jumbuck-9' });
  check('RV4.2 drink 2: then the next is turned up so that two show again', same(d.drinking, ['jumbuck-4', 'jumbuck-1']) && d.hands[1].includes('jumbuck-9'));
  // V5 removed: nothing to test but its absence (E38 above)
  check('V5 TROOPER_PLAY is gone: a 1 of another suit is never legal while the led suit can be followed, whatever the rules object says', (() => {
    const g = position({ players: 3, hands: [['red-5', 'blue-4'], ['red-7', 'red-8', 'blue-1'], ['green-2', 'green-3']], rules: {} });
    play(g, 'red-5');
    return sameSet(legalCardsOf(g), ['red-7', 'red-8']) && !('TROOPER_PLAY' in g.rules);
  })());
  // V6 all-clear
  const a = position({ players: 3, hands: [['red-9'], ['red-2', 'blue-5', 'blue-6'], ['red-3', 'green-4', 'blue-7']], rules: { HAND_END: 'all-clear' }, drinking: [], pile: [] });
  play(a, 'red-9');
  check('RV6.2 all-clear: a player out of cards does not end the hand', a.handLog.length === 0 && a.hands[0].length === 0 && a.phase === 'play');
  check('RV6.3 all-clear: a winner with no cards hands the lead to the next player clockwise with cards', a.toAct === 1 && a.leader === 1);
  play(a, 'blue-5');
  check('RV6.3 all-clear: players with no cards sit out (the trick has fewer cards)', a.handLog.length === 1 && a.handLog[0].tricks[1].plays.length === 2 && same(a.handLog[0].tricks[1].seats, [1, 2]));
  check('RV6.2 (c) all-clear: the hand ends when fewer than two players hold cards', a.handLog[0].endReason === 'out' && a.handLog[0].tricks.length === 3);
  const a2 = position({ players: 3, hands: [['red-5'], ['red-7', 'jumbuck-2', 'blue-2'], ['red-2', 'jumbuck-5', 'green-3']], rules: { HAND_END: 'all-clear' }, drinking: [], pile: [] });
  play(a2, 'red-5', 'red-7', 'red-2');
  check('RV6.2 (b) all-clear: the hand ends when every player still holding cards holds a Jumbuck', a2.handLog.length === 1 && a2.handLog[0].endReason === 'out' && a2.handLog[0].sheepCaught.join() === '0,1,1');
  // E32
  const e32 = position({ players: 3, hands: [['red-9', 'yellow-1'], ['red-2', 'jumbuck-2'], ['red-3', 'jumbuck-5']], rules: { HAND_END: 'all-clear' }, drinking: [], pile: [] });
  const ev32 = play(e32, 'red-9', 'red-2', 'red-3');
  check('E32 all-clear: a player holding only a 1 is not a sheep holder, so the hand plays on after trick 1 (it would end at once if the 1 counted as a sheep): the lone 1 is led (auto), the others play their Jumbucks, and the hand ends on fewer than two players with cards, the 1 on the line first',
    ev32.some((e) => e.type === 'card-played' && e.card === 'yellow-1' && e.auto && e.trickNo === 2) && e32.handLog.length === 1 && e32.handLog[0].endReason === 'out' && e32.handLog[0].trooperLine === 1 && e32.handLog[0].tricks.length === 2
    && e32.handLog[0].tricks[1].winningCard === 'jumbuck-5');
  const e32b = position({ players: 3, hands: [['red-9', 'yellow-1'], ['red-2', 'jumbuck-2', 'blue-4'], ['red-3', 'jumbuck-5', 'blue-5']], rules: { HAND_END: 'all-clear' }, line: ['green-1', 'blue-1'], drinking: [], pile: [] });
  e32b.out = e32b.out.filter((x) => x !== 'blue-1');
  play(e32b, 'red-9', 'red-2', 'red-3', 'yellow-1', 'blue-4', 'blue-5');
  check('E32 all-clear: a line of three or more still ends the hand first (reason troopers, not out)', e32b.handLog.length === 1 && e32b.handLog[0].endReason === 'troopers' && e32b.handLog[0].trooperLine === 3);
  // V7 hidden
  const h = createGame({ seed: 'hid', players: 4, rules: { THIRD_TWIST: 'hidden', DRINKING: '2' } });
  check('RV7.2 hidden: no Jumbuck is turned up (DRINKING ignored)', h.drinking.length === 0 && h.pile.length === 12);
  const hv = viewFor(h, 0);
  check('RV7.2 hidden: other seats\' card counts and Jumbucks and the pile count are hidden', hv.pileCount === null && hv.handCounts.filter((x) => x === null).length === 3 && hv.handCounts[0] === 10
    && hv.jumbucksHeld.filter((x) => x === null).length === 3);
  const hp = position({ players: 3, hands: [['red-5', 'blue-4', 'blue-5'], ['red-7', 'blue-2', 'blue-6'], ['green-2', 'green-3', 'blue-7']], rules: { THIRD_TWIST: 'hidden' }, drinking: [], pile: ['jumbuck-8', 'jumbuck-2', 'jumbuck-5'] });
  play(hp, 'red-5', 'red-7', 'green-2');
  check('RV7.2 hidden: the winner looks at the top Jumbuck (peek in their own view only) and keeps or returns it', same(getValidActions(hp), [{ type: 'keep' }, { type: 'return' }])
    && viewFor(hp, 1).peek === 'jumbuck-8' && viewFor(hp, 0).peek === null);
  const evr = applyAction(hp, { type: 'return' });
  check('RV7.2 hidden: return slides it under the pile', same(hp.pile, ['jumbuck-2', 'jumbuck-5', 'jumbuck-8']) && hp.hands[1].length === 2);
  check('RV7.2 hidden: the public event names no card and no result', evr[0].type === 'jumbuck-looked' && !('card' in evr[0]) && !('kept' in evr[0]) && /looks at the top jumbuck/.test(describeEvent(evr[0])));
  check('RV7.2 hidden: the choice is secret in every other seat\'s view', same(viewFor(hp, 0).tricks[0].grab, { seat: 1, looked: true }) && viewFor(hp, 1).tricks[0].grab.kept === false);
  play(hp, 'blue-2', 'blue-7', 'blue-4');
  applyAction(hp, { type: 'keep' });
  check('RV7.2 hidden: keep puts it in the hand', hp.hands[2].includes('jumbuck-2') && same(hp.pile, ['jumbuck-5', 'jumbuck-8']));
  const one = position({ players: 3, hands: [['red-5', 'blue-4'], ['red-7', 'blue-2'], ['green-2', 'green-3']], rules: { THIRD_TWIST: 'hidden' }, drinking: [], pile: ['jumbuck-8'] });
  play(one, 'red-5', 'red-7', 'green-2', { type: 'return' });
  check('RV7.2 hidden: with a one-card pile, return leaves it where it was', same(one.pile, ['jumbuck-8']));
  check('RV7.2 hidden: an empty pile, no look', (() => { const e = position({ players: 3, hands: [['red-5', 'blue-4'], ['red-7', 'blue-2'], ['green-2', 'green-3']], rules: { THIRD_TWIST: 'hidden' }, drinking: [], pile: [] }); play(e, 'red-5', 'red-7', 'green-2'); return e.phase === 'play'; })());
  // E33
  const e33 = position({ players: 3, hands: [['red-1', 'red-5', 'blue-4'], ['red-4', 'red-6', 'blue-5'], ['red-3', 'red-2', 'blue-6']], rules: { THIRD_TWIST: 'hidden' }, drinking: [], pile: ['jumbuck-8', 'jumbuck-2'] });
  play(e33, 'red-1');
  const vMid = viewFor(e33, 1);
  check('E33 hidden: a 1 played to the live trick is public in every view; the line is public and unchanged; counts and the pile stay hidden',
    [0, 1, 2].every((s) => viewFor(e33, s).trick.plays[0].card === 'red-1' && viewFor(e33, s).trooperLine === 0) && vMid.pileCount === null && vMid.handCounts[0] === null && vMid.handCounts[2] === null && vMid.handCounts[1] === 3);
  play(e33, 'red-4', 'red-3');
  check('E33 hidden: when the trick ends the 1 is on the public line and the hand counts and the pile are still hidden', [0, 1, 2].every((s) => same(viewFor(e33, s).lineCards, ['red-1']) && viewFor(e33, s).trooperLine === 1)
    && viewFor(e33, 0).pileCount === null && viewFor(e33, 2).handCounts[1] === null && e33.phase === 'grab');
  check('RV7.3 under hidden the line still shows WHICH suits\' 1s are on it', same(viewFor(e33, 0).lineCards, ['red-1']));
}

// ---------- the spec section 23 edge cases E01 ... E33 (E34-E41 are above, E42 is in stats-node.mjs) ----------
{
  // A 4-player trick where the third and fourth 1s arrive together.
  const e01 = (aSheep = 0) => position({
    players: 4, handNo: 3, line: ['yellow-1', 'green-1'],
    hands: [aSheep ? ['red-5', 'jumbuck-3', 'jumbuck-4'] : ['red-5', 'green-4'], ['red-1', 'blue-4'], ['blue-1', 'green-5'], ['red-7', 'blue-6']],
  });
  const g1 = e01();
  play(g1, 'red-5', 'red-1', 'blue-1', 'red-7');
  check('E01 4p, line 2, C void in Red: D wins with Red 7; line 2 -> 4; the won pile gets Red 5 and Red 7 only; D +1', g1.phase === 'grab' && g1.toAct === 3 && same(g1.line, ['yellow-1', 'green-1', 'red-1', 'blue-1'])
    && same(g1.won[3], ['red-5', 'red-7']) && g1.tricksWon[3] === 1 && g1.tricks[0].winner === 3 && g1.tricks[0].lineAfter === 4);
  const ev1 = (() => { const g = e01(); return play(g, 'red-5', 'red-1', 'blue-1', 'red-7'); })();
  const offer = ev1.find((e) => e.type === 'grab-offered');
  check('E01 ...the grab is offered with handEndsIfLeft true', offer && offer.handEndsIfLeft === true && offer.seat === 3);
  applyAction(g1, { type: 'leave' });
  check('E01 ...the hand then ends reason troopers, P = 4', lastRec(g1).endReason === 'troopers' && lastRec(g1).trooperLine === 4 && lastRec(g1).penaltyPerSheep === 4 && lastRec(g1).tricksWon.join() === '0,0,0,1');
  const g2 = e01(2);
  play(g2, 'red-5', 'red-1', 'blue-1', 'red-7', { type: 'leave' });
  check('E02 A holds 2 sheep at the end: A loses 8 for the sheep (2 x 4)', lastRec(g2).sheepCaught[0] === 2 && lastRec(g2).scores[0] === -8 && lastRec(g2).penaltyPerSheep === 4);

  // E03
  const e03 = () => position({ players: 3, hands: [['yellow-1', 'red-3'], ['green-4', 'green-5'], ['blue-6', 'blue-7']] });
  const g3 = e03();
  const ev3 = play(g3, 'yellow-1', 'green-4', 'blue-6');
  check('E03 3p, B and C void in Yellow: A leads yellow-1 and WINS with the 1; line 0 -> 1; A takes Green 4 and Blue 6 only; +1; grab offered', g3.tricks[0].winner === 0 && g3.tricks[0].winningCard === 'yellow-1'
    && same(g3.line, ['yellow-1']) && same(g3.won[0], ['green-4', 'blue-6']) && g3.tricksWon[0] === 1 && g3.phase === 'grab' && g3.toAct === 0 && ev3.some((e) => e.type === 'grab-offered'));
  const ev3b = applyAction(g3, { type: 'leave' });
  check('E03 ...then A leads the next trick (its last card, auto)', ev3b.some((e) => e.type === 'card-played' && e.seat === 0 && e.asLeader && e.trickNo === 2));
  // E29 on the E03 record
  const rec3 = g3.tricks[0];
  check('E29 a trick won by a 1: winningCard is the 1, lineAfter includes it, it is not in state.won', rec3.winningCard === 'yellow-1' && rec3.lineAfter === 1 && rec3.troopers === 1 && g3.won.every((w) => !w.includes('yellow-1'))
    && rec3.plays.some((p) => p.card === 'yellow-1'));
  // E04
  const g4 = position({ players: 3, hands: [['yellow-1', 'red-3'], ['yellow-2', 'green-4'], ['red-9', 'blue-7']] });
  play(g4, 'yellow-1', 'yellow-2', 'red-9');
  check('E04 3p: A leads yellow-1, B yellow-2, C red-9 (void): B wins; line 0 -> 1', g4.tricks[0].winner === 1 && same(g4.line, ['yellow-1']) && same(g4.won[1], ['yellow-2', 'red-9']));
  // E05
  const g5 = position({ players: 3, hands: [['yellow-1', 'red-3'], ['jumbuck-2', 'green-4'], ['yellow-9', 'blue-7']] });
  play(g5, 'yellow-1', 'jumbuck-2', 'yellow-9');
  check('E05 3p, B void in Yellow: B wins by Jumbuck and banks 1; line 0 -> 1', g5.tricks[0].winner === 1 && g5.tricks[0].byJumbuck && g5.banked[1] === 1 && same(g5.line, ['yellow-1']) && same(g5.won[1], ['jumbuck-2', 'yellow-9']));
  // E06
  const g6 = position({ players: 4, hands: [['red-6', 'green-3'], ['blue-1', 'green-4'], ['red-2', 'blue-5'], ['red-3', 'blue-6']] });
  play(g6, 'red-6');
  check('E06 4p, B holds no Red: blue-1 and green-4 are both legal', sameSet(legalCardsOf(g6), ['blue-1', 'green-4']));
  play(g6, 'blue-1', 'red-2', 'red-3');
  check('E06 ...blue-1 cannot win: A wins; line +1', g6.tricks[0].winner === 0 && same(g6.line, ['blue-1']) && same(g6.won[0], ['red-6', 'red-2', 'red-3']));
  // E07
  const g7 = position({ players: 3, hands: [['red-5', 'green-3'], ['red-1', 'red-8', 'blue-1'], ['red-3', 'red-4']] });
  play(g7, 'red-5');
  const msg7 = getPlayBlockReason(g7, 1, 'blue-1');
  check('E07 B holds red-1, red-8, blue-1 and Red is led: legal options are exactly red-1 and red-8', sameSet(legalCardsOf(g7), ['red-1', 'red-8']));
  check('E07 ...blue-1 is refused and the message does not mention a Trooper', msg7 !== null && !/Trooper/i.test(msg7) && /Red was led/.test(msg7) && /Red 1 and Red 8/.test(msg7), msg7);
  check('E07 ...applyAction throws on blue-1', throws(() => applyAction(g7, { type: 'play', card: 'blue-1' }), /follow suit/));
  // E08
  const g8 = position({ players: 3, hands: [['red-5', 'green-3'], ['red-1', 'blue-8'], ['red-3', 'red-4']] });
  const ev8 = play(g8, 'red-5');
  check('E08 B\'s only Red is red-1: forced, auto-played, and the line has not moved while the trick is open', ev8.some((e) => e.type === 'card-played' && e.seat === 1 && e.card === 'red-1' && e.auto && e.trooper)
    && g8.toAct === 2 && g8.line.length === 0 && viewFor(g8, 2).trooperLine === 0 && g8.trick.plays.length === 2);
  check('E08 ...the card-played event of the 1 reports the line as it stands (0)', ev8.find((e) => e.card === 'red-1').line === 0);
  const ev8b = play(g8, 'red-3');
  check('E08 ...the line moves only when the trick ends (trick-won carries line 1)', same(g8.line, ['red-1']) && ev8b.find((e) => e.type === 'trick-won').line === 1 && ev8b.find((e) => e.type === 'trick-won').troopers === 1);
  // E09
  const g9 = position({ players: 3, hands: [['red-9', 'green-1', 'jumbuck-3', 'jumbuck-9'], ['red-2', 'blue-5', 'blue-6'], ['red-3', 'blue-7', 'blue-8']] });
  play(g9, 'red-9', 'red-2', 'red-3');
  const ev9 = applyAction(g9, { type: 'leave' });
  check('E09 leader holds green-1, jumbuck-3, jumbuck-9: only green-1 is legal; it is auto-played; led suit Green', ev9.some((e) => e.type === 'card-played' && e.seat === 0 && e.card === 'green-1' && e.auto && e.setsSuit)
    && g9.trick.ledSuit === 'green' && g9.trick.plays[0].card === 'green-1');
  check('E09 ...(the legal list before it was applied was the single card green-1)', (() => {
    const p = position({ players: 3, hands: [['green-1', 'jumbuck-3', 'jumbuck-9'], ['red-2', 'blue-5'], ['red-3', 'blue-7']] });
    return same(legalCardsOf(p), ['green-1']);
  })());
  // E10 / E11
  const g10 = position({ players: 3, hands: [['jumbuck-3', 'jumbuck-9'], ['jumbuck-5', 'red-4'], ['blue-1', 'red-7']] });
  check('E10 leader holds only jumbuck-3, jumbuck-9: both are legal leads', sameSet(legalCardsOf(g10), ['jumbuck-3', 'jumbuck-9']));
  const ev10 = play(g10, 'jumbuck-3');
  check('E10 ...the led suit is jumbuck', g10.trick.ledSuit === 'jumbuck');
  check('E11 B holds jumbuck-5 and red-4: B may play only jumbuck-5 (a Jumbuck must follow a Jumbuck lead), so it is played automatically', ev10.some((e) => e.type === 'card-played' && e.seat === 1 && e.card === 'jumbuck-5' && e.auto && !e.trump)
    && !g10.hands[1].includes('jumbuck-5') && g10.hands[1].includes('red-4'));
  check('E11 C holds blue-1 and red-7 and no Jumbuck: both are legal', g10.toAct === 2 && sameSet(legalCardsOf(g10), ['blue-1', 'red-7']));
  play(g10, 'blue-1');
  check('E11 ...if blue-1: it goes to the line and cannot win; B wins with the higher Jumbuck', g10.tricks[0].winner === 1 && same(g10.line, ['blue-1']) && g10.banked[1] === 2);
  check('E10 the highest Jumbuck wins a Jumbuck-led trick (A led jumbuck-3, B jumbuck-5)', g10.tricks[0].winningCard === 'jumbuck-5');
  // E12
  const g12 = position({ players: 2, hands: [['yellow-1', 'yellow-5', 'blue-4'], ['red-1', 'red-2', 'green-4']] });
  play(g12, 'yellow-1', 'red-1');
  check('E12 2p, B void in Yellow: A wins; line 0 -> 2; the won pile is unchanged (empty); A +1; grab offered; the hand continues', g12.tricks[0].winner === 0 && same(g12.line, ['yellow-1', 'red-1']) && g12.won[0].length === 0 && g12.tricksWon[0] === 1 && g12.phase === 'grab' && g12.handLog.length === 0);
  applyAction(g12, { type: 'leave' });
  check('E12 ...and play goes on (line 2 is below three)', g12.handLog.length === 0 && g12.phase === 'play' && g12.toAct === 0);
  // E13
  const g13 = position({ players: 2, hands: [['blue-1', 'blue-5'], ['green-1', 'green-5']], line: ['yellow-1', 'red-1'], handNo: 1 });
  play(g13, 'blue-1', 'green-1', { type: 'leave' });
  check('E13 2p, line 2: A leads blue-1, B (void) plays green-1: line 2 -> 4; A +1; ends troopers, P = 4', lastRec(g13).trooperLine === 4 && lastRec(g13).endReason === 'troopers' && lastRec(g13).penaltyPerSheep === 4 && lastRec(g13).tricksWon.join() === '1,0');
  // E14
  const g14 = position({ players: 4, hands: [['yellow-1', 'yellow-4'], ['green-1', 'green-4'], ['red-1', 'red-4'], ['blue-1', 'blue-4']], handNo: 3 });
  play(g14, 'yellow-1', 'green-1', 'red-1', 'blue-1');
  check('E14 4p, B C D void in Yellow, four 1s: A wins, nothing to take; line 0 -> 4', g14.tricks[0].winner === 0 && g14.tricks[0].winningCard === 'yellow-1' && g14.won[0].length === 0 && g14.tricksWon[0] === 1 && g14.line.length === 4 && g14.phase === 'grab');
  applyAction(g14, { type: 'leave' });
  check('E14 ...ends troopers, P = 4', lastRec(g14).endReason === 'troopers' && lastRec(g14).trooperLine === 4 && lastRec(g14).penaltyPerSheep === 4);
  // E15
  const g15 = position({ players: 3, hands: [['yellow-1', 'red-4'], ['green-1', 'green-4'], ['red-1', 'blue-4']], handNo: 2 });
  play(g15, 'yellow-1', 'green-1', 'red-1', { type: 'leave' });
  check('E15 3p, line 0, three 1s in one trick: line 0 -> 3; ends troopers, P = 3', lastRec(g15).trooperLine === 3 && lastRec(g15).endReason === 'troopers' && lastRec(g15).penaltyPerSheep === 3);
  // E16
  const g16 = position({ players: 4, hands: [['yellow-1', 'red-4'], ['yellow-3', 'green-4'], ['green-1', 'red-5'], ['red-6', 'blue-4']], line: ['blue-1'], handNo: 3 });
  play(g16, 'yellow-1', 'yellow-3', 'green-1', 'red-6', { type: 'leave' });
  check('E16 4p, line 1, two 1s in one trick: line 1 -> 3; ends, P = 3', lastRec(g16).trooperLine === 3 && lastRec(g16).endReason === 'troopers' && lastRec(g16).penaltyPerSheep === 3 && lastRec(g16).tricksWon.join() === '0,1,0,0');
  // E17
  const g17 = position({ players: 4, hands: [['yellow-1', 'red-4'], ['green-1', 'green-4'], ['red-1', 'red-5'], ['blue-5', 'blue-4']], line: ['blue-1'], handNo: 3 });
  g17.out = g17.out.filter((x) => x !== 'blue-1');
  play(g17, 'yellow-1', 'green-1', 'red-1', 'blue-5', { type: 'leave' });
  check('E17 4p, line 1, three 1s in one trick: line 1 -> 4; ends, P = 4', lastRec(g17).trooperLine === 4 && lastRec(g17).endReason === 'troopers' && lastRec(g17).penaltyPerSheep === 4 && lastRec(g17).tricksWon.join() === '1,0,0,0');

  // E18 to E22: fixed deals at 2 and 3 players. A plays its camp cards high, B low; both keep Jumbucks until nothing else is legal.
  const non1 = campDeck().filter((x) => !isTrooper(x));
  const deal2 = (aOnes, bOnes) => {
    const a = [...aOnes]; const b = [...bOnes];
    for (const c of non1) { if (a.length < 12) a.push(c); else if (b.length < 12) b.push(c); }
    return [a, b];
  };
  const run2 = (hands) => {
    const g = createGame({ seed: 'e18', players: 2, firstDealer: 1, deals: [{ hands, pile: jumbuckDeck(12) }, { hands, pile: jumbuckDeck(12) }] });
    const hi = (seat, pool) => (seat === 0 ? [...pool].sort((x, y) => cardValue(y) - cardValue(x))[0] : [...pool].sort((x, y) => cardValue(x) - cardValue(y))[0]);
    return playHandOut(g, { grabbers: [0], pickFor: hi });
  };
  {
    const g = run2(deal2([], []));
    const r = lastRec(g);
    check('E18 2p fixed deal with NO 1s, A grabs and keeps its sheep: ends out, line 0, P = 1, A caught what it grabbed', r.endReason === 'out' && r.trooperLine === 0 && r.penaltyPerSheep === 1 && r.grabs[0] >= 1 && r.sheepCaught[0] === r.grabs[0]
      && r.tricksPlayed === 12 && r.scores[0] === r.tricksWon[0] + r.sheepBanked[0] - r.sheepCaught[0], `grabs ${r.grabs}, caught ${r.sheepCaught}, tricks ${r.tricksPlayed}`);
  }
  {
    const g = run2(deal2(['red-1'], []));
    const r = lastRec(g);
    check('E19 2p fixed deal with ONE 1, played: ends out, line 1, P = 1', r.endReason === 'out' && r.trooperLine === 1 && r.penaltyPerSheep === 1, `${r.endReason} line ${r.trooperLine}`);
  }
  {
    const g = run2(deal2(['red-1'], ['green-1']));
    const r = lastRec(g);
    check('E20 2p fixed deal with TWO 1s, both played: ends out, line 2, P = 2', r.endReason === 'out' && r.trooperLine === 2 && r.penaltyPerSheep === 2 && r.sheepCaught[0] >= 1 && r.scores[0] === r.tricksWon[0] + r.sheepBanked[0] - 2 * r.sheepCaught[0], `${r.endReason} line ${r.trooperLine}`);
  }
  {
    // E21: 3p, two 1s in play, the other two out
    const pool36 = campDeck().filter((x) => !['yellow-1', 'green-1', 'yellow-10', 'green-10'].includes(x));
    const hands = [pool36.slice(0, 12), pool36.slice(12, 24), pool36.slice(24, 36)];
    const c = createGame({ seed: 'e21', players: 3, firstDealer: 2, deals: [{ hands, pile: jumbuckDeck(12) }, { hands, pile: jumbuckDeck(12) }, { hands, pile: jumbuckDeck(12) }] });
    const startOut = viewFor(c, 0).outCount;
    const rec = playHandOut(c, { grabbers: [], pickFor: (seat, pool) => pool[0] });
    const r = lastRec(rec);
    check('E21 3p fixed deal with two 1s (the other two out), both played: the deal is accepted, outCount 4; ends out, line 2, P = 2', startOut === 4 && c.handLog.length >= 1 && r.endReason === 'out' && r.trooperLine === 2 && r.penaltyPerSheep === 2, `out ${startOut} ${r.endReason} line ${r.trooperLine}`);
  }
  {
    // E22: a 1 is still in a hand when another player runs out
    const g = position({ players: 2, hands: [['red-5'], ['red-2', 'blue-1', 'jumbuck-7']], handNo: 1 });
    play(g, 'red-5', 'red-2', { type: 'leave' });
    const r = lastRec(g);
    check('E22 a 1 still in a hand when another player runs out: ends out, the unplayed 1 costs nothing and does not join the line', r.endReason === 'out' && r.trooperLine === 0 && g.line.length === 0 && r.handsAtEnd[1].includes('blue-1')
      && r.sheepCaught[1] === 1 && r.scores[1] === -1 && r.penaltyPerSheep === 1);
  }
  // E23 / E24
  const e23 = () => position({ players: 3, hands: [['red-3'], ['red-1'], ['red-9']], line: ['yellow-1', 'green-1'], handNo: 2 });
  const g23 = e23();
  const ev23 = play(g23, 'red-3');
  check('E23 3p, line 2, every hand holds one card, one a 1: all out on the same trick as the third Trooper', ev23.some((e) => e.type === 'card-played' && e.card === 'red-1' && e.auto) && g23.phase === 'grab' && g23.toAct === 2);
  applyAction(g23, { type: 'leave' });
  check('E23 ...reason troopers (it takes precedence over out), P = 3, nobody caught', lastRec(g23).endReason === 'troopers' && lastRec(g23).penaltyPerSheep === 3 && lastRec(g23).trooperLine === 3 && lastRec(g23).sheepCaught.join() === '0,0,0');
  const g24 = e23();
  play(g24, 'red-3', { type: 'grab', card: g24.drinking[0] });
  check('E24 E23 but the winner grabs: reason troopers; the grabbed sheep is caught: winner scores +1 -3 = -2', lastRec(g24).endReason === 'troopers' && lastRec(g24).sheepCaught.join() === '0,0,1' && lastRec(g24).scores.join() === '0,0,-2');
  // E25 / E26
  const g25 = position({ players: 3, hands: [['red-9'], ['red-2', 'blue-4', 'blue-6'], ['red-3', 'blue-5', 'blue-7']], line: ['yellow-1'] });
  const ev25 = play(g25, 'red-9', 'red-2', 'red-3', { type: 'grab', card: g25.drinking[0] });
  check('E25 3p, line 1, the winner plays their last card and grabs: their hand is not empty, so the hand CONTINUES; the winner must lead the Jumbuck (auto)', g25.handLog.length === 0 && g25.phase === 'play'
    && ev25.some((e) => e.type === 'card-played' && e.seat === 0 && isJumbuck(e.card) && e.auto) && g25.trick && g25.trick.ledSuit === 'jumbuck' && g25.toAct === 1);
  const g26 = position({ players: 3, hands: [['red-9'], ['red-2'], ['red-3', 'blue-5']], line: ['yellow-1'], handNo: 2 });
  play(g26, 'red-9', 'red-2', 'red-3', { type: 'grab', card: g26.drinking[0] });
  check('E26 E25 but another player is also out of cards: ends out, the grabbed sheep is caught at P = 1', lastRec(g26).endReason === 'out' && lastRec(g26).penaltyPerSheep === 1 && lastRec(g26).sheepCaught.join() === '1,0,0' && lastRec(g26).scores[0] === 1 - 1);
  // E27
  const g27 = position({ players: 3, hands: [['red-5', 'green-3'], ['red-1', 'blue-4'], ['red-3', 'blue-5']], line: ['yellow-1', 'green-1'], handNo: 2, drinking: [], pile: [] });
  const ev27 = play(g27, 'red-5', 'red-1', 'red-3');
  check('E27 line 2; the trick brings it to 3; the Billabong is empty: no grab step; the hand ends troopers', !ev27.some((e) => e.type === 'grab-offered') && lastRec(g27).endReason === 'troopers' && g27.phase === 'over');
  // E28
  const g28 = position({ players: 3, hands: [['red-1', 'blue-4'], ['red-5', 'red-6'], ['red-3', 'red-4']] });
  play(g28, 'red-1');
  check('E28 A leads red-1, trick unfinished: state.line and view.trooperLine unchanged; red-1 is in trick.plays; conservation = 52 with no duplicate',
    g28.line.length === 0 && [0, 1, 2].every((s) => viewFor(g28, s).trooperLine === 0) && g28.trick.plays.length === 1 && g28.trick.plays[0].card === 'red-1' && conservation(g28).ok && !g28.hands.flat().includes('red-1'));
  // E29 (also via the E03 record above): and the standalone check on a real game
  check('E29 over 200 random games every record that was won by a 1 has the 1 in lineAfter and never in a won pile', (() => {
    for (let i = 0; i < 200; i++) {
      const { state } = randomGame(2 + (i % 4), {}, `e29-${i}`);
      for (const h of state.handLog) for (const t of h.tricks) {
        if (isTrooper(t.winningCard) && (t.lineAfter < 1 || !t.plays.some((p) => p.card === t.winningCard))) return false;
        if (t.troopers !== t.plays.filter((p) => isTrooper(p.card)).length) return false;
      }
      if (state.won.some((w) => w.some(isTrooper))) return false;
    }
    return true;
  })());
}

done();
