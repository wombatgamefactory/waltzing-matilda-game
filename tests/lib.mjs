// lib.mjs - a tiny check harness shared by the suites (no framework), plus game helpers.

import { createGame, applyAction, fullDeck, sortCards, campDeck, jumbuckDeck, isTrooper, CONSTANTS } from '../src/engine/index.js';

export function suite(name) {
  let pass = 0;
  const failures = [];
  function check(label, cond, detail = '') {
    if (cond) pass++;
    else failures.push(`${label}${detail ? ` -- ${detail}` : ''}`);
  }
  function done() {
    for (const f of failures) console.log(`  FAIL ${f}`);
    console.log(`${name}: ${pass} passed, ${failures.length} failed`);
    if (failures.length) process.exitCode = 1;
    return failures.length === 0;
  }
  return { check, done };
}

export const roundTrip = (x) => JSON.parse(JSON.stringify(x));
export const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
export const throws = (fn, re) => { try { fn(); return false; } catch (e) { return re ? re.test(e.message) : true; } };

/**
 * A hand-built position in the middle of a hand, phase 'play', no trick started.
 * Cards not placed anywhere go to `out` (camp cards and, as a test fiction, any Trooper not in
 * a hand or on `line`) or the Billabong (Jumbucks), so card conservation holds.
 * @param {object} o
 * @param {number} [o.players]       default 4
 * @param {string[][]} o.hands       cards in hand by seat
 * @param {number} [o.leader]        seat to lead (default 0)
 * @param {object} [o.rules]
 * @param {string[]} [o.drinking]    face-up Jumbucks (default: the lowest unplaced Jumbuck(s), per params.drinking)
 * @param {string[]} [o.pile]        face-down Jumbucks, top first (default: the rest, ascending)
 * @param {string[]} [o.line]        Troopers already on the line (default: every Trooper not in a hand)
 * @param {string[][]} [o.won]       won-trick cards by seat (default empty)
 * @param {number} [o.handNo]        default 0
 */
export function position({ players = 4, hands, leader = 0, rules = {}, drinking = null, pile = null, line = null, won = null, handNo = 0 }) {
  const g = createGame({ seed: 1, players, rules, firstDealer: (leader - 1 + players) % players });
  g.handNo = handNo;
  g.dealer = (g.firstDealer + handNo) % players;
  g.hands = hands.map((h) => sortCards(h));
  g.won = won ? won.map((w) => [...w]) : hands.map(() => []);
  const inHands = new Set([...g.hands.flat(), ...g.won.flat()]);
  g.line = line ? [...line] : [];
  const placed = new Set([...inHands, ...g.line]);
  const freeJ = jumbuckDeck(g.params.jumbucks).filter((c) => !placed.has(c));
  if (drinking) g.drinking = [...drinking];
  else g.drinking = pile ? [] : freeJ.slice(0, g.params.drinking);
  for (const c of g.drinking) placed.add(c);
  g.pile = pile ? [...pile] : freeJ.filter((c) => !placed.has(c));
  for (const c of g.pile) placed.add(c);
  g.removed = jumbuckDeck(CONSTANTS.JUMBUCK_MAX).slice(g.params.jumbucks);
  // Test fiction: Troopers placed nowhere else wait with the camp cards out of play, so a
  // position can have fewer than three Troopers in the game (never in a real deal).
  g.out = [...campDeck(), 'trooper-1', 'trooper-2', 'trooper-3'].filter((c) => !placed.has(c));
  g.tricksWon = hands.map(() => 0);
  g.banked = hands.map(() => 0);
  g.grabs = hands.map(() => 0);
  g.phase = 'play';
  g.leader = leader;
  g.toAct = leader;
  g.trick = null;
  g.tricks = [];
  g.trickNo = 0;
  return g;
}

/**
 * Plays actions in order, each by whoever is to act. A string is a card ('red-7', or 'T' for
 * any Trooper the actor holds); objects are passed as they are ({ type: 'grab', card }, ...).
 * A card that the engine already auto-played (single legal option, R18.2) is skipped.
 * Returns all events.
 */
export function play(state, ...moves) {
  let events = [];
  for (const m of moves) {
    if (typeof m === 'string') {
      const autoHit = events.some((e) => e.type === 'card-played' && e.auto && !e._used && (e.card === m || (m === 'T' && isTrooper(e.card))));
      if (autoHit) {
        const e = events.find((x) => x.type === 'card-played' && x.auto && !x._used && (x.card === m || (m === 'T' && isTrooper(x.card))));
        e._used = true;
        continue;
      }
      const card = m === 'T' ? state.hands[state.toAct].find(isTrooper) : m;
      events = events.concat(applyAction(state, { type: 'play', card }));
    } else {
      events = events.concat(applyAction(state, m));
    }
  }
  return events;
}

/**
 * Every card's location: returns { ok, problem }. R12.1: each of the 55 cards is in exactly
 * one of hands, the current trick (non-Trooper plays), won-trick piles, the Billabong pile,
 * the drinking jumbuck(s), the trooper line, the camp cards out, the Jumbucks removed (V3).
 */
const DECK = new Set(fullDeck());

export function conservation(state) {
  const fast = new Set();
  let count = 0;
  const add = (c) => { fast.add(c); count++; };
  for (const h of state.hands) for (const c of h) add(c);
  if (state.trick) for (const p of state.trick.plays) if (!isTrooper(p.card)) add(p.card);
  for (const w of state.won) for (const c of w) add(c);
  for (const c of state.pile) add(c);
  for (const c of state.drinking) add(c);
  for (const c of state.line) add(c);
  for (const c of state.out) add(c);
  for (const c of state.removed) add(c);
  if (count === DECK.size && fast.size === DECK.size) {
    let all = true;
    for (const c of fast) if (!DECK.has(c)) { all = false; break; }
    if (all) return { ok: true, problem: '' };
  }
  return conservationDetail(state);
}

function conservationDetail(state) {
  const seen = new Map();
  const places = [];
  state.hands.forEach((h, s) => h.forEach((c) => places.push([c, `hand ${s}`])));
  if (state.trick) state.trick.plays.forEach((p) => { if (!isTrooper(p.card)) places.push([p.card, 'trick']); });
  state.won.forEach((w, s) => w.forEach((c) => places.push([c, `won ${s}`])));
  state.pile.forEach((c) => places.push([c, 'pile']));
  state.drinking.forEach((c) => places.push([c, 'drinking']));
  state.line.forEach((c) => places.push([c, 'line']));
  state.out.forEach((c) => places.push([c, 'out']));
  state.removed.forEach((c) => places.push([c, 'removed']));
  for (const [c, w] of places) {
    if (seen.has(c)) return { ok: false, problem: `${c} in ${seen.get(c)} and ${w}` };
    seen.set(c, w);
  }
  if (seen.size !== DECK.size) {
    const missing = [...DECK].filter((c) => !seen.has(c));
    return { ok: false, problem: `${seen.size} cards placed, deck has ${DECK.size}; missing ${missing.slice(0, 5).join(' ')}` };
  }
  return { ok: true, problem: '' };
}
