// rules.mjs - rules conformance: one check (or a few) per numbered rule of the rule list
// (R1.1 ... R20, RV1 ... RV7). Labels cite the rule numbers.
// Semantics: PERMANENTLY GREEN. A red line is a regression. Exit 1 on any failure.

import {
  SUITS, SUIT_NAMES, CONSTANTS, VARIANTS, DEFAULT_RULES, resolveVariants, rulesCode, penaltyPerSheep,
  fullDeck, sortCards, cardName, isJumbuck, isTrooper, isCamp, cardFace, jumbuckDeck,
  createGame, startGame, applyAction, getValidActions, getPlayBlockReason, getActionBlockReason, trickWinner, playableCards,
  viewFor, legalActionsFromView, shownVoids, unknownCards, pileCards, determinise, gameResult, describeEvent, describeAction,
  makeRng, rngPick,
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

// ---------- defaults are the standard rules (R13.2) ----------
check('R13.2 defaults are the standard rules (per-trooper, bank 1, 12 jumbucks, 1 drinking, Troopers any time, first out, no twist)', same(
  VARIANTS.map((v) => DEFAULT_RULES[v.name]), ['per-trooper', '1', '12', '1', 'any', 'first-out', 'none']));
check('section 15: V1..V7 in order with codes pen, bank, jumb, drink, tplay, end, twist', same(VARIANTS.map((v) => v.id), ['V1', 'V2', 'V3', 'V4', 'V5', 'V6', 'V7'])
  && same(VARIANTS.map((v) => v.code), ['pen', 'bank', 'jumb', 'drink', 'tplay', 'end', 'twist']));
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

// ---------- R1 components ----------
{
  const deck = fullDeck();
  check('R1.1 55 distinct cards: 40 camp (4 suits x 1..10), 12 Jumbucks 1..12, 3 Troopers', deck.length === 55 && new Set(deck).size === 55
    && deck.filter(isCamp).length === 40 && deck.filter(isJumbuck).length === 12 && deck.filter(isTrooper).length === 3
    && SUITS.every((s) => [...Array(10).keys()].every((i) => deck.includes(`${s}-${i + 1}`))));
  check('R1.2 suits Yellow, Green, Red, Blue; Jumbuck and Trooper; no placeholder names', same(SUITS, ['yellow', 'green', 'red', 'blue'])
    && cardName('jumbuck-4') === 'Jumbuck 4' && cardName('trooper-2') === 'a Trooper'
    && !/Coolibah|Billy|Swag|Damper/.test(JSON.stringify(SUIT_NAMES)));
  check('R1.3 sort order Yellow, Green, Red, Blue, Jumbuck, Trooper, ascending', same(sortCards(['trooper-1', 'jumbuck-2', 'blue-1', 'yellow-10', 'yellow-2', 'jumbuck-11', 'red-3', 'green-7']),
    ['yellow-2', 'yellow-10', 'green-7', 'red-3', 'blue-1', 'jumbuck-2', 'jumbuck-11', 'trooper-1']));
  const h = createGame({ seed: 'sort', players: 4 }).hands;
  check('R1.3 dealt hands are sorted', h.every((x) => same(x, sortCards(x))));
  const g = position({ players: 3, hands: [['red-2', 'blue-1'], ['red-10', 'blue-2'], ['green-1', 'jumbuck-1']] });
  play(g, 'red-2', 'red-10', 'jumbuck-1');
  check('R1.4 a Jumbuck beats any camp card (Jumbuck 1 over Red 10)', g.tricks[0].winner === 2 && g.tricks[0].byJumbuck);
  const g2 = position({ players: 3, hands: [['red-2', 'blue-1'], ['red-10', 'blue-2'], ['red-1', 'blue-3']] });
  play(g2, 'red-2', 'red-10', 'red-1');
  check('R1.4 camp cards rank 1 low to 10 high', g2.tricks[0].winner === 1);
  const g3 = position({ players: 2, hands: [['red-5', 'blue-1'], ['red-6', 'trooper-1', 'trooper-2']] });
  applyAction(g3, { type: 'play', card: 'red-5' });
  const acts = legalCardsOf(g3);
  check('R1.5 the identical Troopers are one legal action', acts.filter(isTrooper).length === 1 && acts.length === 2);
  check('R1.5 any Trooper held may be played', getActionBlockReason(g3, { type: 'play', card: 'trooper-2' }) === null);
  check('R1.5 every Trooper shows one face', cardFace('trooper-1') === 'card-trooper' && cardFace('trooper-3') === 'card-trooper' && cardFace('jumbuck-12') === 'card-jumbuck-12');
  check('R1.6 2 to 5 players; 1 and 6 refused', [2, 3, 4, 5].every((n) => createGame({ seed: 1, players: n }).n === n)
    && throws(() => createGame({ seed: 1, players: 1 })) && throws(() => createGame({ seed: 1, players: 6 })));
  const s = createGame({ seed: 1, players: 3 });
  check('R1.7 seat types are not engine state (any seat may be human or bot)', !('seats' in s) && !('bots' in s));
}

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
  check('R2.3 firstDealer = 0 gives the Python leader (h + 1) mod n', py.handLog.every((h, i) => h.firstLeader === (i + 1) % 4));
}

// ---------- R3 setup ----------
{
  const { state, events } = randomGame(4, {}, 'setup');
  const starts = events.filter((e) => e.type === 'hand-started');
  check('R3.1 one Jumbuck turned up to drink at the start of every hand', starts.length === 4 && starts.every((e) => e.drinking.length === 1 && isJumbuck(e.drinking[0])));
  check('R3.2 the Billabong is rebuilt with all 12 every hand', starts.every((e) => e.drinking.length + e.pileCount === 12));
  check('R3.2 a game record exists for each hand', state.handLog.length === 4);
  for (const [n, k, out] of [[2, 12, 19], [3, 12, 7], [4, 10, 3], [5, 8, 3]]) {
    const g = createGame({ seed: `hs${n}`, players: n });
    const all = g.hands.flat();
    check(`R3.3 ${n} players: ${k} cards each, all 3 Troopers dealt, ${n * k - 3} camp cards dealt, ${out} out unseen`,
      g.hands.every((h) => h.length === k) && all.filter(isTrooper).length === 3 && all.filter(isCamp).length === n * k - 3
      && !all.some(isJumbuck) && g.out.length === out && conservation(g).ok);
  }
  let spread = new Set();
  for (let i = 0; i < 40; i++) spread.add(createGame({ seed: `two${i}`, players: 2 }).hands[0].filter(isTrooper).length);
  check('R3.4 at 2 players a hand can hold 0 to 3 Troopers', spread.has(0) && spread.has(3) && spread.size === 4);
  const a = createGame({ seed: 'deal', players: 4 });
  const b = createGame({ seed: 'deal', players: 4 });
  const c = createGame({ seed: 'deal2', players: 4 });
  check('R3.5 seeded shuffle: same seed same deal, other seed other deal', same(a.hands, b.hands) && same(a.pile, b.pile) && !same(a.hands, c.hands));
  const fixedHands = [a.hands[1], a.hands[2], a.hands[3], a.hands[0]];
  const pile = jumbuckDeck(12).reverse();
  const f = createGame({ seed: 'other', players: 4, firstDealer: 0, deals: [{ hands: fixedHands, pile }] });
  check('R3.5 a fixed deal is dealt as given (hands by seat, pile top first)', same(f.hands, fixedHands) && f.drinking[0] === 'jumbuck-12' && f.pile[0] === 'jumbuck-11' && conservation(f).ok);
  const noTroop = a.hands.map((h) => h.map((x) => (isTrooper(x) ? null : x)));
  check('R3.5 a fixed deal without all three Troopers is refused', throws(() => createGame({ seed: 1, players: 4, deals: [{ hands: noTroop.map((h, i) => h.map((x, j) => x || `yellow-${i * 3 + j}`)) }] })));
  const v = viewFor(a, 0);
  check('R3.6 the view carries the out count, never the out cards', v.outCount === 3 && a.out.every((x) => !JSON.stringify(v).includes(`"${x}"`)));
  check('R3.7 trooper line, trick piles and counts start empty', a.line.length === 0 && a.won.every((w) => !w.length) && a.tricksWon.every((x) => x === 0) && a.trickNo === 0);
}

// ---------- R4 playing a trick ----------
{
  // R4.1 / R4.2 lead
  const g = position({ players: 3, hands: [['red-5', 'jumbuck-3', 'trooper-1'], ['red-7', 'blue-2'], ['green-1', 'green-2']] });
  check('R4.2 lead a camp card: no Jumbuck or Trooper while camp cards are held', sameSet(legalCardsOf(g), ['red-5']));
  check('R4.2 the block reason says why', /Lead a camp card/.test(getPlayBlockReason(g, 0, 'jumbuck-3')));
  play(g, 'red-5');
  check('R4.1 the first non-Trooper card sets the led suit', g.trick.ledSuit === 'red');
  const g2 = position({ players: 3, hands: [['jumbuck-3', 'jumbuck-7', 'trooper-1'], ['red-7', 'blue-2'], ['green-1', 'green-2']] });
  check('R4.3 no camp card: a Jumbuck must be led (not the Trooper)', sameSet(legalCardsOf(g2), ['jumbuck-3', 'jumbuck-7']) && /must lead a Jumbuck/.test(getPlayBlockReason(g2, 0, 'trooper-1')));
  play(g2, 'jumbuck-3');
  check('R4.1 a Jumbuck lead makes the led suit Jumbuck', g2.trick.ledSuit === 'jumbuck');
  // R4.4 / R4.5 forced Trooper lead
  const g3 = position({ players: 3, hands: [['trooper-1', 'trooper-2'], ['red-7', 'red-8', 'jumbuck-2', 'trooper-3'], ['green-1', 'red-2', 'red-4']] });
  check('R4.4 a hand of Troopers only leads a Trooper (one option, auto-applied)', legalCardsOf(g3).length === 1 && isTrooper(legalCardsOf(g3)[0]));
  const ev3 = applyAction(g3, { type: 'play', card: 'trooper-1' });
  check('R4.4 the Trooper lead sets no led suit; the next player is in a lead position', g3.trick.ledSuit === null && g3.toAct === 1 && ev3.length === 1);
  check('R4.5 in that lead position: camp cards only (no Trooper, no Jumbuck: D3)', sameSet(legalCardsOf(g3), ['red-7', 'red-8']));
  play(g3, 'red-7');
  check('R4.4 the first non-Trooper card then sets the led suit', g3.trick.ledSuit === 'red' && sameSet(legalCardsOf(g3), ['red-2', 'red-4']));
  play(g3, 'red-2');
  check('R4.6 later players follow it', g3.tricks.length === 1 && g3.tricks[0].plays[2].card === 'red-2' && g3.tricks[0].winner === 1);
  // R4.6 follow, R4.8 Trooper instead
  const g4 = position({ players: 3, hands: [['red-5', 'blue-1'], ['red-7', 'red-9', 'blue-2', 'trooper-1'], ['green-1', 'jumbuck-2']] });
  play(g4, 'red-5');
  check('R4.6 must follow suit (any of them) or play a Trooper (R4.8)', sameSet(legalCardsOf(g4), ['red-7', 'red-9', 'trooper-1']));
  check('R4.6 the block reason names the cards that follow', /follow suit: Red was led, and you hold Red 7 and Red 9 \(or play a Trooper\)/.test(getPlayBlockReason(g4, 1, 'blue-2')));
  play(g4, 'trooper-1');
  check('R4.7 a Trooper does not set or change the led suit', g4.trick.ledSuit === 'red');
  check('R4.9 void: anything (camp or Jumbuck)', sameSet(legalCardsOf(g4), ['green-1', 'jumbuck-2']));
  const ev4 = play(g4, 'green-1');
  check('R4.7 a Trooper never wins (the led Red 5 wins over the Trooper and an off-suit Green 1)', g4.tricks[0].winner === 0 && !g4.tricks[0].byJumbuck && ev4.some((e) => e.type === 'trick-won' && e.winner === 0));
  // R4.9 / R4.10 / R4.11 trumps
  const g5 = position({ players: 4, hands: [['red-5', 'blue-1'], ['jumbuck-2', 'blue-2'], ['jumbuck-9', 'blue-3'], ['red-10', 'blue-4']] });
  const ev5 = play(g5, 'red-5', 'jumbuck-2', 'jumbuck-9', 'red-10');
  check('R4.9 a Jumbuck played off-suit is a trump (marked trump)', ev5.filter((e) => e.type === 'card-played' && e.trump).length === 2);
  check('R4.11 the highest Jumbuck wins', g5.tricks[0].winner === 2 && g5.tricks[0].winningCard === 'jumbuck-9');
  const g6 = position({ players: 3, hands: [['jumbuck-4'], ['jumbuck-2', 'red-1'], ['jumbuck-9', 'blue-3']] });
  const ev6 = play(g6, 'jumbuck-4');
  check('R4.6 Jumbuck led: a player with a Jumbuck must play one', ev6.filter((e) => e.type === 'card-played' && e.auto).length === 2 && g6.tricks[0].plays.every((p) => isJumbuck(p.card)));
  check('R4.10 a Jumbuck played to a Jumbuck lead is following, not a trump', g6.tricks[0].plays.every((p) => !p.trump) && g6.tricks[0].winner === 2);
  check('R4.11 no Jumbuck: the highest card of the led suit; off-suit cards cannot win', trickWinner([{ seat: 0, card: 'red-2' }, { seat: 1, card: 'blue-10' }, { seat: 2, card: 'red-4' }], 'red').seat === 2);
  check('R4.12 / R4.13 there is always one winner when a non-Trooper card is played', trickWinner([{ seat: 0, card: 'trooper-1' }, { seat: 1, card: 'green-3' }], 'green').seat === 1
    && trickWinner([{ seat: 0, card: 'trooper-1' }, { seat: 1, card: 'trooper-2' }], null) === null);
  // R4.14 all-Trooper trick
  const g7 = position({ players: 3, hands: [['trooper-1'], ['trooper-2'], ['trooper-3']], handNo: 2 });
  const ev7 = applyAction(g7, { type: 'play', card: 'trooper-1' });
  const t7 = g7.handLog[0].tricks[0];
  check('R4.14 a trick of Troopers only has no winner, scores nothing, offers no grab', t7.winner === null && t7.grab === null && g7.handLog[0].tricksWon.every((x) => x === 0) && !ev7.some((e) => e.type === 'grab-offered'));
  check('R4.14 the hand-end checks still run (the third Trooper ends the hand)', g7.handLog[0].endReason === 'troopers' && g7.handLog[0].noWinnerTricks === 1 && g7.measures.noWinnerTricks === 1);
  check('R4.15 in the standard rules nobody is ever without cards on their turn (see smoke)', true);
}

// ---------- R5 Troopers and the line ----------
{
  const g = position({ players: 3, hands: [['red-5', 'blue-1', 'blue-9'], ['red-7', 'trooper-1', 'blue-2'], ['green-1', 'green-2', 'red-3']] });
  play(g, 'red-5', 'trooper-1');
  check('R5.1 / R5.2 a played Trooper goes on the line at once (state and every view)', g.line.length === 1 && [0, 1, 2].every((s) => viewFor(g, s).trooperLine === 1) && !g.hands[1].includes('trooper-1'));
  const g2 = position({ players: 3, hands: [['red-5', 'blue-1'], ['red-7', 'trooper-3'], ['green-1', 'red-3']], line: ['trooper-1', 'trooper-2'] });
  const ev = play(g2, 'red-5', 'trooper-3', { type: 'leave' });
  check('R5.3 the third Trooper ends the hand after the trick it comes in (the trick is completed first)', g2.handLog.length === 1 && g2.handLog[0].endReason === 'troopers'
    && g2.handLog[0].tricks[0].plays.length === 3 && ev.findIndex((e) => e.type === 'trick-won') < ev.findIndex((e) => e.type === 'hand-ended'));
  const g3 = position({ players: 2, hands: [['red-5', 'red-6'], ['trooper-1']], drinking: [], pile: [] });
  play(g3, 'red-5');
  check('R5.4 a Trooper may be a player\'s last card (auto-played)', g3.handLog.length === 1 && g3.handLog[0].tricks[0].plays[1].card === 'trooper-1');
  check('R5.5 Troopers and camp cards in hand cost nothing', g3.handLog[0].scores[0] === 1 && g3.handLog[0].sheepCaught[0] === 0);
}

// ---------- R6 take and grab ----------
{
  const g = position({ players: 3, hands: [['red-5', 'blue-1', 'blue-9'], ['red-7', 'jumbuck-1', 'blue-2'], ['green-1', 'green-2', 'jumbuck-3']], drinking: ['jumbuck-12'], pile: ['jumbuck-11', 'jumbuck-10'] });
  play(g, 'red-5', 'red-7', 'jumbuck-3');
  check('R6.1 the winner takes the trick: its camp cards and Jumbucks go to their pile', g.won[2].length === 3 && g.tricksWon[2] === 1 && g.banked[2] === 1);
  check('R6.5 the grab is a separate decision of the winner: grab or leave', g.phase === 'grab' && g.toAct === 2 && same(getValidActions(g), [{ type: 'grab', card: 'jumbuck-12' }, { type: 'leave' }]));
  check('R6.5 a card cannot be played during the grab step', getActionBlockReason(g, { type: 'play', card: 'green-1' }) !== null);
  const ev = applyAction(g, { type: 'grab', card: 'jumbuck-12' });
  check('R6.3 a grab takes the drinking jumbuck into the hand and turns up the next', g.hands[2].includes('jumbuck-12') && same(g.drinking, ['jumbuck-11']) && same(g.pile, ['jumbuck-10'])
    && ev[0].type === 'jumbuck-grabbed' && ev[0].card === 'jumbuck-12');
  check('R6.3 the grab is public: every view lists the seat\'s Jumbucks', [0, 1].every((s) => same(viewFor(g, s).jumbucksHeld[2], ['jumbuck-12'])));
  check('R6.8 the winner leads the next trick', g.phase === 'play' && g.toAct === 2 && g.leader === 2);
  check('R6.4 a grabbed Jumbuck is a normal card: not led while camp cards are held', sameSet(legalCardsOf(g), ['green-1', 'green-2']));
  const gl = position({ players: 3, hands: [['red-5', 'blue-1'], ['red-7', 'blue-2'], ['green-1', 'green-2']] });
  play(gl, 'red-5', 'red-7', 'green-1');
  const d0 = [...gl.drinking];
  const evl = applyAction(gl, { type: 'leave' });
  check('R6.3 grabbing is optional: leave keeps the jumbuck drinking', same(gl.drinking, d0) && evl[0].type === 'jumbuck-left' && !gl.hands[1].some(isJumbuck));
  const ge = position({ players: 3, hands: [['red-5', 'blue-1'], ['red-7', 'blue-2'], ['green-1', 'green-2']], drinking: [], pile: [] });
  const eve = play(ge, 'red-5', 'red-7', 'green-1');
  check('R6.6 an empty Billabong: no grab step at all', ge.phase === 'play' && ge.toAct === 1 && !eve.some((e) => e.type === 'grab-offered'));
  // R6.7 grab on the last trick
  const g7 = position({ players: 3, hands: [['red-5', 'blue-1'], ['red-7', 'trooper-3'], ['green-1', 'red-3']], line: ['trooper-1', 'trooper-2'], handNo: 2 });
  play(g7, 'red-5', 'trooper-3');
  check('R6.7 the grab is offered on the trick that brings the third Trooper (before the reckoning)', g7.phase === 'grab' && g7.toAct === 0 && g7.handLog.length === 0);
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
  const g = position({ players: 3, hands: [['red-5'], ['red-7', 'blue-2'], ['green-1', 'green-2']], handNo: 2 });
  play(g, 'red-5', 'red-7', 'green-1', { type: 'leave' });
  check('R7.1 the hand ends when any player has no cards after a trick (reason out)', g.handLog[0].endReason === 'out');
  const g2 = position({ players: 3, hands: [['red-5'], ['red-7', 'blue-2'], ['green-1', 'trooper-3']], line: ['trooper-1', 'trooper-2'], handNo: 2 });
  play(g2, 'red-5', 'red-7', 'trooper-3', { type: 'leave' });
  check('R7.2 third Trooper and a player out together: reason troopers takes precedence', g2.handLog[0].endReason === 'troopers' && g2.handLog[0].penaltyPerSheep === 3);
  const ev = play(position({ players: 3, hands: [['red-5'], ['red-7', 'blue-2'], ['green-1', 'green-2']], handNo: 2 }), 'red-5', 'red-7', 'green-1', { type: 'grab', card: 'jumbuck-1' });
  const order = ev.map((e) => e.type);
  check('R7.2 order: trick won, grab decision, then the hand ends', order.indexOf('trick-won') < order.indexOf('grab-offered') && order.indexOf('grab-offered') < order.indexOf('jumbuck-grabbed') && order.indexOf('jumbuck-grabbed') < order.indexOf('hand-ended'));
  const g3 = position({ players: 3, hands: [['red-5', 'jumbuck-4'], ['red-7', 'blue-2'], ['green-1', 'green-2']], handNo: 2 });
  play(g3, 'red-5', 'red-7', 'green-1', { type: 'leave' }, 'blue-2', 'green-2', 'jumbuck-4', { type: 'leave' });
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
  const g7 = position({ players: 2, hands: [['red-5', 'blue-2'], ['trooper-1', 'trooper-2']] });
  const ev7 = play(g7, 'red-5');
  check('R7.7 a hand of only Troopers plays a Trooper (single option, auto)', ev7.some((e) => e.type === 'card-played' && e.auto && isTrooper(e.card)));
}

// ---------- R8 scoring ----------
{
  let ok = true; let negative = false;
  for (let i = 0; i < 40; i++) {
    const { state } = randomGame(2 + (i % 4), {}, `score${i}`);
    for (const h of state.handLog) {
      const P = Math.max(1, h.trooperLine);
      if (h.penaltyPerSheep !== P) ok = false;
      if (h.endReason === 'troopers' && P !== 3) ok = false;
      h.scores.forEach((sc, s) => {
        if (sc !== h.tricksWon[s] + h.sheepBanked[s] - h.sheepCaught[s] * P) ok = false;
        if (h.sheepCaught[s] !== h.handsAtEnd[s].filter(isJumbuck).length) ok = false;
        if (sc < 0) negative = true;
      });
      const banked = Array.from({ length: state.n }, (_, s) => h.tricks.filter((t) => t.winner === s).reduce((a, t) => a + t.jumbucks, 0));
      if (banked.join() !== h.sheepBanked.join()) ok = false;
    }
  }
  check('R8.1 score = tricks + sheep banked - sheep caught x P, every hand of 40 random games', ok);
  check('R8.5 hand scores can be negative', negative);
  // R8.2 banked whoever played them
  const g = position({ players: 3, hands: [['red-5', 'blue-1'], ['jumbuck-2', 'blue-2'], ['jumbuck-9', 'blue-3']], handNo: 2 });
  play(g, 'red-5', 'jumbuck-2', 'jumbuck-9', { type: 'leave' }, 'blue-3', 'blue-1', 'blue-2', { type: 'leave' });
  check('R8.2 +1 per trick and +1 per Jumbuck in tricks won, including other players\' sheep', g.handLog[0].sheepBanked[2] === 2 && g.handLog[0].tricksWon[2] === 2 && g.handLog[0].scores[2] === 4);
  // R8.3 / R8.4 prices
  const mk = (line, handNo = 2) => position({ players: 2, hands: [['red-5', 'jumbuck-3', 'jumbuck-4'], ['red-7']], line, handNo });
  const p0 = mk([]); play(p0, 'red-5', 'red-7', { type: 'leave' });
  check('R8.3 caught = Jumbucks still in hand at the end', p0.handLog[0].sheepCaught[0] === 2 && same(p0.handLog[0].caughtCards[0], ['jumbuck-3', 'jumbuck-4']));
  check('R8.4 a player out with no Troopers on the line: still 1 a sheep', p0.handLog[0].penaltyPerSheep === 1 && p0.handLog[0].scores[0] === -2);
  const p2 = mk(['trooper-1', 'trooper-2']); play(p2, 'red-5', 'red-7', { type: 'leave' });
  check('R8.4 two Troopers on the line: 2 a sheep', p2.handLog[0].penaltyPerSheep === 2 && p2.handLog[0].scores[0] === -4);
  check('R8.4 the price helper: per-trooper max(1, line); 3 when the third ended it', penaltyPerSheep(resolveVariants({}), 0) === 1 && penaltyPerSheep(resolveVariants({}), 3, 'troopers') === 3);
  const rec = p2.handLog[0];
  check('R8.6 the hand record has every field', ['tricksWon', 'sheepBanked', 'sheepCaught', 'caughtCards', 'penaltyPerSheep', 'grabs', 'scores', 'trooperLine', 'endReason', 'tricksPlayed', 'tricksWonByJumbuck', 'noWinnerTricks', 'sheepGrabbed', 'pileLeft', 'longestRun'].every((k) => k in rec));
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
  check('R10.2 the led suit is the first non-Trooper card\'s suit, or null', (() => {
    const g = position({ players: 3, hands: [['trooper-1'], ['red-4', 'red-5', 'trooper-2'], ['red-1', 'red-2']] });
    applyAction(g, { type: 'play', card: 'trooper-1' });
    return g.trick && g.trick.ledSuit === null;
  })());
  let cons = true; let trooperInPile = false; let pileGrew = false;
  for (let i = 0; i < 20; i++) {
    const { state } = startGame({ seed: `cons${i}`, players: 2 + (i % 4) });
    const rng = makeRng(`cons${i}`);
    let pileSize = state.pile.length + state.drinking.length; let hand = 0;
    while (state.toAct !== null) {
      applyAction(state, rngPick(rng, getValidActions(state)));
      if (!conservation(state).ok) cons = false;
      if (state.won.some((w) => w.some(isTrooper))) trooperInPile = true;
      const now = state.pile.length + state.drinking.length;
      if (state.handNo === hand && now > pileSize) pileGrew = true;
      if (state.handNo !== hand) { hand = state.handNo; }
      pileSize = now;
    }
  }
  check('R12.1 every card in exactly one place after every action (20 games)', cons);
  check('R12.2 Troopers never enter a won-tricks pile', !trooperInPile);
  check('R12.4 Jumbucks do not return to the Billabong during a hand (the pile only shrinks)', !pileGrew);
  const g = createGame({ seed: 'gather', players: 3 });
  playRandom(g, 'gather');
  check('R12.3 every hand starts from all 55 cards (conservation at the end of the game)', conservation(g).ok);
  check('R13.1 every combination of variants is allowed', !throws(() => createGame({ seed: 1, players: 2, rules: { PENALTY: 'third-4', BANK: '2', JUMBUCKS: '6', DRINKING: '2', TROOPER_PLAY: 'void', HAND_END: 'all-clear', THIRD_TWIST: 'hidden' } })));
}

// ---------- R17 player view ----------
{
  const g = createGame({ seed: 'view', players: 4 });
  const v = viewFor(g, 1);
  const others = [0, 2, 3].flatMap((s) => g.hands[s]);
  check('R17.1 the view holds the own hand', same(v.hand, g.hands[1]));
  check('R18.3 the view never holds another seat\'s camp cards or Troopers (or the pile order)', others.filter((c) => !isTrooper(c)).every((c) => !JSON.stringify(v).includes(`"${c}"`)) && !('hands' in v) && !('pile' in v) && !('out' in v));
  check('R17.2 the drinking jumbuck and the pile count are public', same(v.drinking, g.drinking) && v.pileCount === 11);
  check('R17.5 the trooper line and the current price of a caught sheep', v.trooperLine === 0 && v.price === 1 && v.priceIfThird === 3);
  check('R17.7 camp cards out: count only', v.outCount === 3);
  check('R17.8 every seat\'s card count', same(v.handCounts, [10, 10, 10, 10]));
  check('R17.9 the pad and running totals', same(v.totals, [0, 0, 0, 0]) && Array.isArray(v.handLog));
  check('R17.6 whose turn, leader, dealer, hand and trick numbers, variants', v.toAct === g.toAct && v.leader === g.leader && v.dealer === g.dealer && v.handNo === 0 && v.trickNo === 0 && v.rules.PENALTY === 'per-trooper');
  check('R17 views survive JSON round-trip', same(roundTrip(v), v));
  const { state } = randomGame(3, {}, 'view2');
  const vv = viewFor(state, 0);
  check('R17.10 the trick log of earlier hands is in the view', vv.handLog.length === 3 && vv.handLog[0].tricks.length > 0);
  const g2 = position({ players: 3, hands: [['red-5', 'blue-1', 'blue-9'], ['red-7', 'blue-2', 'blue-3'], ['green-1', 'green-2', 'jumbuck-3']] });
  play(g2, 'red-5', 'red-7', 'jumbuck-3');
  const v2 = viewFor(g2, 2);
  check('R17.11 the grab decision in the view (legal actions from the view alone)', same(legalActionsFromView(v2), getValidActions(g2)) && legalActionsFromView(viewFor(g2, 0)).length === 0);
  check('R17.4 tricks won and sheep banked are counts; trick piles are not in the view', v2.tricksWon[2] === 1 && v2.sheepBanked[2] === 1 && !('won' in v2));
  check('R17.3 which Jumbucks each seat holds', viewFor(g2, 0).jumbucksHeld.every((h) => Array.isArray(h)));
}

// ---------- R18 actions, auto, bots ----------
{
  // R18.1 complete and sound over many positions.
  let sound = true; let complete = true; let auto = 0; let autoBad = 0; let positions = 0;
  for (let i = 0; i < 30; i++) {
    const rules = i % 3 === 0 ? { TROOPER_PLAY: 'void' } : (i % 3 === 1 ? { DRINKING: '2' } : {});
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
          const listed = acts.some((a) => a.card === c) || (isTrooper(c) && acts.some((a) => isTrooper(a.card)));
          if (ok !== listed) complete = false;
        }
      }
      const ev = applyAction(state, rngPick(rng, acts));
      for (const e of ev) if (e.auto) { auto++; if (e.type !== 'card-played') autoBad++; }
    }
  }
  check('R18.1 getValidActions is sound (every listed action accepted)', sound);
  check('R18.1 getValidActions is complete (every accepted card listed, Troopers as one)', complete, `${positions} positions`);
  check('R18.2 single-option decisions are auto-applied and marked auto; grab decisions never', auto > 0 && autoBad === 0);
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
  check('R18.4 describeAction gives button text', describeAction({ type: 'play', card: 'trooper-1' }) === 'Play a Trooper' && describeAction({ type: 'grab', card: 'jumbuck-3' }) === 'Grab Jumbuck 3');
}

// ---------- helpers for bots: shownVoids, unknownCards, determinise ----------
{
  const g = position({ players: 3, hands: [['red-5', 'blue-1', 'blue-9'], ['green-7', 'blue-2', 'trooper-1'], ['red-1', 'green-2', 'jumbuck-3']], line: [] });
  play(g, 'red-5', 'green-7', 'red-1');
  const v = viewFor(g, 0);
  check('R18.3 shownVoids: playing off the led suit shows a void', same(shownVoids(v)[1], ['red']) && same(shownVoids(v)[2], []));
  const gv = position({ players: 3, hands: [['red-5', 'blue-1'], ['red-7', 'trooper-1'], ['green-1', 'green-2']], rules: { TROOPER_PLAY: 'void' } });
  play(gv, 'red-5', 'red-7');
  const gv2 = position({ players: 3, hands: [['red-5', 'blue-1'], ['blue-7', 'trooper-1'], ['green-1', 'green-2']], rules: { TROOPER_PLAY: 'void' } });
  play(gv2, 'red-5', 'trooper-1');
  check('RV5 shownVoids: under void a Trooper shows a void in the led suit', same(shownVoids(viewFor(gv2, 0))[1], ['red']));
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
  check('R18.3 determinise: card conservation holds', consOk);
  check('R18.3 determinise: the determinised state looks the same from the viewer\'s seat', publicOk);
  check('R18.3 determinise: shown voids are honoured', voidsOk);
  check('R18.3 determinise: the state plays on to the end', playsOn);
}

// ---------- variants ----------
{
  // V1
  const mk = (rules, line, handNo = 2) => position({ players: 2, hands: [['red-5', 'jumbuck-3', 'jumbuck-4'], ['red-7', 'trooper-3']], line, handNo, rules });
  const mkOut = (rules, line, handNo = 2) => position({ players: 2, hands: [['red-5', 'jumbuck-3', 'jumbuck-4'], ['red-7']], line, handNo, rules });
  const f = mkOut({ PENALTY: 'flat-2' }, []); play(f, 'red-5', 'red-7', { type: 'leave' });
  check('RV1.2 flat-2: each caught sheep costs 2 whatever the line', f.handLog[0].penaltyPerSheep === 2 && f.handLog[0].scores[0] === -4);
  const t = mk({ PENALTY: 'third-4' }, ['trooper-1', 'trooper-2']); play(t, 'red-5', 'trooper-3', { type: 'leave' });
  check('RV1.3 third-4: 4 a sheep when the third Trooper ends the hand', t.handLog[0].endReason === 'troopers' && t.handLog[0].penaltyPerSheep === 4 && t.handLog[0].scores[0] === 1 - 8);
  const t2 = mkOut({ PENALTY: 'third-4' }, ['trooper-1', 'trooper-2']); play(t2, 'red-5', 'red-7', { type: 'leave' });
  check('RV1.3 third-4: max(1, line) when a player ran out', t2.handLog[0].endReason === 'out' && t2.handLog[0].penaltyPerSheep === 2);
  // V2
  const b = position({ players: 3, hands: [['red-5', 'blue-1'], ['jumbuck-2', 'blue-2'], ['jumbuck-9', 'blue-3']], rules: { BANK: '2' }, handNo: 2 });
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
  const d = position({ players: 3, hands: [['red-5', 'blue-1', 'blue-4'], ['red-7', 'blue-2', 'blue-5'], ['green-1', 'green-2', 'blue-6']], rules: { DRINKING: '2' }, drinking: ['jumbuck-4', 'jumbuck-9'], pile: ['jumbuck-1', 'jumbuck-2'] });
  check('RV4.3 drink 2: two Jumbucks face up at the start of a hand', createGame({ seed: 1, players: 3, rules: { DRINKING: '2' } }).drinking.length === 2);
  play(d, 'red-5', 'red-7', 'green-1');
  check('RV4.2 drink 2: grab either face-up Jumbuck, or leave', same(getValidActions(d), [{ type: 'grab', card: 'jumbuck-4' }, { type: 'grab', card: 'jumbuck-9' }, { type: 'leave' }]));
  applyAction(d, { type: 'grab', card: 'jumbuck-9' });
  check('RV4.2 drink 2: then the next is turned up so that two show again', same(d.drinking, ['jumbuck-4', 'jumbuck-1']) && d.hands[1].includes('jumbuck-9'));
  // V5
  const v5 = position({ players: 3, hands: [['red-5', 'blue-1'], ['red-7', 'red-8', 'trooper-1'], ['green-1', 'trooper-2']], rules: { TROOPER_PLAY: 'void' } });
  play(v5, 'red-5');
  check('RV5.2 void: a player who can follow may not play a Trooper', sameSet(legalCardsOf(v5), ['red-7', 'red-8']) && /only when you cannot follow/.test(getPlayBlockReason(v5, 1, 'trooper-1')));
  play(v5, 'red-7');
  check('RV5.3 void: a player who cannot follow may play anything, Troopers included', sameSet(legalCardsOf(v5), ['green-1', 'trooper-2']));
  // V6 all-clear
  const a = position({ players: 3, hands: [['red-9'], ['red-2', 'blue-5', 'blue-6'], ['red-3', 'green-4', 'blue-7']], rules: { HAND_END: 'all-clear' }, drinking: [], pile: [] });
  play(a, 'red-9');
  check('RV6.2 all-clear: a player out of cards does not end the hand', a.handLog.length === 0 && a.hands[0].length === 0 && a.phase === 'play');
  check('RV6.3 all-clear: a winner with no cards hands the lead to the next player clockwise with cards', a.toAct === 1 && a.leader === 1);
  play(a, 'blue-5');
  check('RV6.3 all-clear: players with no cards sit out (the trick has fewer cards)', a.handLog.length === 1 && a.handLog[0].tricks[1].plays.length === 2 && same(a.handLog[0].tricks[1].seats, [1, 2]));
  check('RV6.2 (c) all-clear: the hand ends when fewer than two players hold cards', a.handLog[0].endReason === 'out' && a.handLog[0].tricks.length === 3);
  const a2 = position({ players: 3, hands: [['red-5'], ['red-7', 'jumbuck-2', 'blue-2'], ['red-1', 'jumbuck-5', 'green-3']], rules: { HAND_END: 'all-clear' }, drinking: [], pile: [] });
  play(a2, 'red-5', 'red-7', 'red-1');
  check('RV6.2 (b) all-clear: the hand ends when every player still holding cards holds a Jumbuck', a2.handLog.length === 1 && a2.handLog[0].endReason === 'out' && a2.handLog[0].sheepCaught.join() === '0,1,1');
  // V7 hidden
  const h = createGame({ seed: 'hid', players: 4, rules: { THIRD_TWIST: 'hidden', DRINKING: '2' } });
  check('RV7.2 hidden: no Jumbuck is turned up (DRINKING ignored)', h.drinking.length === 0 && h.pile.length === 12);
  const hv = viewFor(h, 0);
  check('RV7.2 hidden: other seats\' card counts and Jumbucks and the pile count are hidden', hv.pileCount === null && hv.handCounts.filter((x) => x === null).length === 3 && hv.handCounts[0] === 10
    && hv.jumbucksHeld.filter((x) => x === null).length === 3);
  const hp = position({ players: 3, hands: [['red-5', 'blue-1', 'blue-4'], ['red-7', 'blue-2', 'blue-5'], ['green-1', 'green-2', 'blue-6']], rules: { THIRD_TWIST: 'hidden' }, drinking: [], pile: ['jumbuck-8', 'jumbuck-2', 'jumbuck-5'] });
  play(hp, 'red-5', 'red-7', 'green-1');
  check('RV7.2 hidden: the winner looks at the top Jumbuck (peek in their own view only) and keeps or returns it', same(getValidActions(hp), [{ type: 'keep' }, { type: 'return' }])
    && viewFor(hp, 1).peek === 'jumbuck-8' && viewFor(hp, 0).peek === null);
  const evr = applyAction(hp, { type: 'return' });
  check('RV7.2 hidden: return slides it under the pile', same(hp.pile, ['jumbuck-2', 'jumbuck-5', 'jumbuck-8']) && hp.hands[1].length === 2);
  check('RV7.2 hidden: the public event names no card and no result', evr[0].type === 'jumbuck-looked' && !('card' in evr[0]) && !('kept' in evr[0]) && /looks at the top jumbuck/.test(describeEvent(evr[0])));
  check('RV7.2 hidden: the choice is secret in every other seat\'s view', same(viewFor(hp, 0).tricks[0].grab, { seat: 1, looked: true }) && viewFor(hp, 1).tricks[0].grab.kept === false);
  play(hp, 'blue-2', 'blue-4', 'blue-6');
  applyAction(hp, { type: 'keep' });
  check('RV7.2 hidden: keep puts it in the hand', hp.hands[2].includes('jumbuck-2') && same(hp.pile, ['jumbuck-5', 'jumbuck-8']));
  const one = position({ players: 3, hands: [['red-5', 'blue-1'], ['red-7', 'blue-2'], ['green-1', 'green-2']], rules: { THIRD_TWIST: 'hidden' }, drinking: [], pile: ['jumbuck-8'] });
  play(one, 'red-5', 'red-7', 'green-1', { type: 'return' });
  check('RV7.2 hidden: with a one-card pile, return leaves it where it was', same(one.pile, ['jumbuck-8']));
  check('RV7.2 hidden: an empty pile, no look', (() => { const e = position({ players: 3, hands: [['red-5', 'blue-1'], ['red-7', 'blue-2'], ['green-1', 'green-2']], rules: { THIRD_TWIST: 'hidden' }, drinking: [], pile: [] }); play(e, 'red-5', 'red-7', 'green-1'); return e.phase === 'play'; })());
}

done();
