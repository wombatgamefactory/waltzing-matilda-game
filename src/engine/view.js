// view.js - what one seat may know (R17, R18.3), and helpers bots compute from it.
//
// viewFor(state, seat) is the ONLY thing a bot receives. It holds the seat's own hand and
// everything public: the drinking jumbuck(s) and the Billabong pile COUNT, which Jumbucks every
// seat holds (every Jumbuck in a hand was grabbed in public, R17.3), every seat's card count,
// the trooper line, the current trick and this hand's completed tricks (public history,
// R17.10), tricks won and sheep banked as counts (R17.4), the pad. Never: another seat's camp
// cards or Troopers, the order of the face-down pile, the camp cards out of play (count only,
// R17.7).
//
// Under V7 THIRD_TWIST hidden (RV7.2) the view also hides: other seats' Jumbucks and card
// counts (null), the pile count (null), every other seat's grab results (a trick's `grab`
// becomes { seat, looked: true }) and grab counts. The seat that must decide sees `peek`, the
// top Jumbuck it is looking at.
//
// Voids are not announced (R18.3): shownVoids() derives them from the trick history.

import { SUIT_ORDER, JUMBUCK, TROOPER, penaltyPerSheep } from './rules.js';
import { cardSuit, fullDeck, jumbuckDeck, sortCards, isJumbuck, isTrooper, isCamp } from './cards.js';
import { legalActionsFor } from './legality.js';
import { forkRng, rngNext, shuffle } from './rng.js';

const clone = (x) => JSON.parse(JSON.stringify(x));

// Fast copies of the history records (viewFor runs at every bot decision).
const copyPlays = (plays) => plays.map((p) => ({ seat: p.seat, card: p.card, trump: p.trump }));
function copyGrab(g, seat, hidden) {
  if (!g) return null;
  if (hidden && g.seat !== seat) return { seat: g.seat, looked: true }; // RV7.2: secret
  return { ...g };
}
const copyTrick = (t, seat, hidden) => ({ ...t, seats: [...t.seats], plays: copyPlays(t.plays), grab: t.grab === undefined ? null : copyGrab(t.grab, seat, hidden) });
const copyCurrent = (t) => ({ ...t, seats: [...t.seats], plays: copyPlays(t.plays) });

function copyMeasures(m, seat, hidden) {
  const out = { ...m };
  for (const k of ['tricksWon', 'jumbuckTricksWon', 'banked', 'caught', 'grabs', 'troopersPlayed']) out[k] = [...m[k]];
  if (hidden) out.grabs = out.grabs.map((g, s) => (s === seat ? g : null));
  return out;
}

function copyHandRecord(h, seat, hidden) {
  return {
    ...h,
    tricksWon: [...h.tricksWon],
    sheepBanked: [...h.sheepBanked],
    sheepCaught: [...h.sheepCaught],
    caughtCards: h.caughtCards.map((c) => [...c]),
    grabs: hidden ? h.grabs.map((g, s) => (s === seat ? g : null)) : [...h.grabs],
    scores: [...h.scores],
    handsAtEnd: h.handsAtEnd.map((x) => [...x]), // revealed at the reckoning (R7.3)
    tricks: h.tricks.map((t) => copyTrick(t, seat, hidden)),
  };
}

/** The view of `seat` (0..n-1). Plain JSON; a fresh copy each call. */
export function viewFor(state, seat) {
  if (!Number.isInteger(seat) || seat < 0 || seat >= state.n) throw new Error(`viewFor needs a seat 0..${state.n - 1}, got ${seat}`);
  const hidden = state.params.hidden;
  const mine = (s) => s === seat;
  return {
    kind: 'view',
    seat,
    n: state.n,
    rules: { ...state.rules },
    params: { ...state.params },
    rulesCode: state.rulesCode,
    phase: state.phase, // 'play' | 'grab' | 'over'
    toAct: state.toAct,
    hand: [...state.hands[seat]], // R17.1
    handCounts: state.hands.map((h, s) => (hidden && !mine(s) ? null : h.length)), // R17.8, RV7.2
    jumbucksHeld: state.hands.map((h, s) => (hidden && !mine(s) ? null : h.filter(isJumbuck))), // R17.3
    drinking: [...state.drinking], // R17.2 (empty under hidden)
    pileCount: hidden ? null : state.pile.length, // R17.2
    peek: hidden && state.phase === 'grab' && state.toAct === seat && state.pile.length ? state.pile[0] : null, // R17.11
    trooperLine: state.line.length, // R17.5
    lineCards: [...state.line],
    price: penaltyPerSheep(state.rules, state.line.length), // a caught sheep's cost now (R17.5)
    priceIfThird: penaltyPerSheep(state.rules, state.params.troopers, 'troopers'),
    outCount: state.out.length, // R17.7
    removed: [...state.removed], // RV3.2: Jumbucks not in play (public)
    tricksWon: [...state.tricksWon], // R17.4
    sheepBanked: [...state.banked],
    grabs: state.grabs.map((g, s) => (hidden && !mine(s) ? null : g)),
    run: { ...state.run },
    firstDealer: state.firstDealer,
    dealer: state.dealer,
    leader: state.leader,
    handNo: state.handNo,
    handSize: state.handSize,
    trickNo: state.trickNo,
    trick: state.trick ? copyCurrent(state.trick) : null, // R17.6
    tricks: state.tricks.map((t) => copyTrick(t, seat, hidden)), // R17.10
    handLog: state.handLog.map((h) => copyHandRecord(h, seat, hidden)),
    totals: [...state.totals], // R17.9
    caught: [...state.caught],
    measures: copyMeasures(state.measures, seat, hidden),
    result: state.result ? clone(state.result) : null,
  };
}

/** The legal actions for the viewing seat, computed from the view alone (empty if not its turn). */
export function legalActionsFromView(view) {
  if (view.toAct !== view.seat) return [];
  return legalActionsFor(view.phase, view.hand, view.trick, view.rules, view.drinking);
}

/**
 * Suits (camp suits and 'jumbuck') each seat has SHOWN it lacks this hand (R18.3):
 *   - a non-Trooper card off the led suit shows a void in the led suit;
 *   - under V5 void, a Trooper played to a led suit shows a void in it (RV5.2);
 *   - a Jumbuck in a lead position shows no camp cards (R4.3); a Trooper in a lead position
 *     shows a hand of Troopers only (R4.5).
 * Camp voids last the hand (camp cards are never drawn). A 'jumbuck' void ends when that seat
 * next grabs (or, under V7 hidden, looks at) a Jumbuck.
 * @returns {string[][]} by seat, in suit order
 */
export function shownVoids(view) {
  const out = Array.from({ length: view.n }, () => new Set());
  const voidRule = view.rules.TROOPER_PLAY === 'void';
  const camp = SUIT_ORDER.filter((s) => s !== JUMBUCK && s !== TROOPER);
  const scan = (t) => {
    let led = null;
    for (const p of t.plays) {
      const s = cardSuit(p.card);
      if (led === null) {
        if (isTrooper(p.card)) { for (const c of camp) out[p.seat].add(c); out[p.seat].add(JUMBUCK); continue; }
        led = s;
        if (s === JUMBUCK) for (const c of camp) out[p.seat].add(c);
        continue;
      }
      if (isTrooper(p.card)) { if (voidRule) out[p.seat].add(led); continue; }
      if (s !== led) out[p.seat].add(led);
    }
  };
  for (const t of view.tricks) {
    scan(t);
    if (t.grab && (t.grab.card || t.grab.looked || t.grab.kept)) out[t.grab.seat].delete(JUMBUCK);
  }
  if (view.trick) scan(view.trick);
  return out.map((set) => SUIT_ORDER.filter((s) => set.has(s)));
}

/** Every card of the 55 the viewer can place this hand (own hand, played cards, line, drinking, removed, public Jumbucks). */
function knownCards(view) {
  const known = new Set(view.hand);
  for (const t of view.tricks) for (const p of t.plays) known.add(p.card);
  if (view.trick) for (const p of view.trick.plays) known.add(p.card);
  for (const c of view.lineCards) known.add(c);
  for (const c of view.drinking) known.add(c);
  for (const c of view.removed) known.add(c);
  for (const held of view.jumbucksHeld) if (held) for (const c of held) known.add(c);
  return known;
}

/**
 * Cards the viewer cannot place: other seats' camp cards and Troopers plus the camp cards out
 * of play; under V7 hidden also the unseen Jumbucks (pile or other hands). Without hidden the
 * face-down pile's cards are known as a set (every Jumbuck in play not seen elsewhere), so they
 * are not "unknown" (pileCards gives them). Sorted.
 */
export function unknownCards(view) {
  const known = knownCards(view);
  const deck = fullDeck().filter((c) => !known.has(c));
  if (view.params.hidden) return sortCards(deck);
  return sortCards(deck.filter((c) => !isJumbuck(c)));
}

/** Without V7 hidden: the Jumbucks face down in the Billabong, as a set (order unknown), sorted. */
export function pileCards(view) {
  if (view.params.hidden) return null;
  const known = knownCards(view);
  return jumbuckDeck(view.params.jumbucks).filter((c) => !known.has(c));
}

/** Cards each seat has played this hand (completed tricks and the current one). */
function playedCounts(view) {
  const k = Array.from({ length: view.n }, () => 0);
  for (const t of view.tricks) for (const p of t.plays) k[p.seat]++;
  if (view.trick) for (const p of view.trick.plays) k[p.seat]++;
  return k;
}

/**
 * A complete game state consistent with the view, for search bots (clone it and play on with
 * applyAction). Unseen Troopers go to other hands (all three are always dealt, R3.3); other
 * camp cards are dealt uniformly from the unknown cards, respecting shown voids (retrying, then
 * filling the most constrained seat first); the rest are the camp cards out. The pile order is
 * shuffled. Under V7 hidden each look by another seat is sampled as kept with probability 1/2
 * (as far as unseen Jumbucks allow) and those seats get random unseen Jumbucks.
 */
export function determinise(view, rng) {
  const n = view.n;
  const me = view.seat;
  const hidden = view.params.hidden;
  const unknown = unknownCards(view);
  const voids = shownVoids(view).map((v) => new Set(v));
  const others = Array.from({ length: n }, (_, s) => s).filter((s) => s !== me);
  const played = playedCounts(view);

  // Jumbucks in other hands, and the pile.
  const heldJ = Array.from({ length: n }, () => []);
  let pile;
  const grabs = [...view.grabs];
  const tricks = clone(view.tricks);
  if (!hidden) {
    for (const s of others) heldJ[s] = [...view.jumbucksHeld[s]];
    pile = shuffle(rng, pileCards(view));
  } else {
    let unseenJ = shuffle(rng, unknown.filter(isJumbuck));
    for (const s of others) grabs[s] = 0;
    for (const t of tricks) {
      if (!t.grab || t.grab.seat === me) continue;
      const kept = unseenJ.length > 0 && rngNext(rng) < 0.5;
      t.grab = { seat: t.grab.seat, card: kept ? unseenJ.shift() : null, kept };
      if (kept) { heldJ[t.grab.seat].push(t.grab.card); grabs[t.grab.seat]++; }
    }
    pile = shuffle(rng, unseenJ);
    if (view.peek) pile = [view.peek, ...pile.filter((c) => c !== view.peek)];
  }
  // Non-Jumbuck cards each other seat holds.
  const need = Array.from({ length: n }, (_, s) => {
    if (s === me) return 0;
    const count = hidden ? view.handSize - played[s] + heldJ[s].length : view.handCounts[s];
    return count - heldJ[s].length;
  });
  const pool0 = unknown.filter((c) => !isJumbuck(c));
  const troopers = pool0.filter(isTrooper);
  const camp0 = pool0.filter(isCamp);

  let hands = null;
  for (let attempt = 0; attempt < 40 && !hands; attempt++) {
    const got = Array.from({ length: n }, () => []);
    // Troopers first: each to a random other seat with room (weighted by room left).
    let ok = true;
    for (const t of troopers) {
      const room = others.map((s) => Math.max(0, need[s] - got[s].length));
      const total = room.reduce((a, b) => a + b, 0);
      if (!total) { ok = false; break; }
      let r = rngNext(rng) * total;
      let pick = others[others.length - 1];
      for (let i = 0; i < others.length; i++) { if (r < room[i]) { pick = others[i]; break; } r -= room[i]; }
      got[pick].push(t);
    }
    if (!ok) break;
    const pool = shuffle(rng, [...camp0]);
    const order = attempt < 20 ? others : [...others].sort((a, b) => voids[b].size - voids[a].size);
    for (const s of order) {
      for (let i = 0; i < pool.length && got[s].length < need[s];) {
        if (voids[s].has(cardSuit(pool[i]))) { i++; continue; }
        got[s].push(pool[i]);
        pool.splice(i, 1);
      }
      if (got[s].length < need[s]) { ok = false; break; }
    }
    if (ok) hands = got;
  }
  if (!hands) {
    // Voids cannot all be honoured (should not happen for a consistent view): ignore them.
    const pool = shuffle(rng, [...camp0]);
    hands = Array.from({ length: n }, () => []);
    const ts = [...troopers];
    for (const s of others) {
      while (ts.length && hands[s].length < need[s]) hands[s].push(ts.shift());
      hands[s].push(...pool.splice(0, need[s] - hands[s].length));
    }
  }
  const dealtCamp = new Set(hands.flat());
  for (const s of others) hands[s].push(...heldJ[s]);
  hands[me] = [...view.hand];

  const won = Array.from({ length: n }, () => []);
  for (const t of tricks) if (t.winner !== null) won[t.winner].push(...t.plays.filter((p) => !isTrooper(p.card)).map((p) => p.card));
  const handLog = clone(view.handLog);
  for (const h of handLog) {
    h.grabs = h.grabs.map((g) => (g === null ? 0 : g));
    for (const t of h.tricks) if (t.grab && t.grab.looked) t.grab = { seat: t.grab.seat, card: null, kept: false };
  }
  const measures = clone(view.measures);
  measures.grabs = measures.grabs.map((g) => (g === null ? 0 : g));
  return {
    kind: 'game',
    schema: 1,
    seed: 'determinised',
    n,
    rules: { ...view.rules },
    params: { ...view.params },
    rulesCode: view.rulesCode,
    rng: forkRng(rng),
    deals: null,
    manualSeats: [],
    firstDealer: view.firstDealer,
    dealer: view.dealer,
    handNo: view.handNo,
    handSize: view.handSize,
    phase: view.phase,
    toAct: view.toAct,
    leader: view.leader,
    hands: hands.map((h) => sortCards(h)),
    out: sortCards(camp0.filter((c) => !dealtCamp.has(c))),
    removed: [...view.removed],
    pile,
    drinking: [...view.drinking],
    line: [...view.lineCards],
    won,
    tricksWon: [...view.tricksWon],
    banked: [...view.sheepBanked],
    grabs: grabs.map((g) => (g === null ? 0 : g)),
    run: { ...view.run },
    trickNo: view.trickNo,
    trick: view.trick ? clone(view.trick) : null,
    tricks,
    handLog,
    totals: [...view.totals],
    caught: [...view.caught],
    measures,
    result: view.result ? clone(view.result) : null,
  };
}
