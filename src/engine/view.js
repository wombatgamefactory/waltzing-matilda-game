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

import { SUITS, SUIT_ORDER, JUMBUCK, penaltyPerSheep } from './rules.js';
import { cardSuit, fullDeck, jumbuckDeck, sortCards, isJumbuck, isTrooper } from './cards.js';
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
    trooperLine: state.line.length, // R17.5: the line as it stands, without the 1s in the unfinished trick (R5.2)
    lineCards: [...state.line],
    price: penaltyPerSheep(state.rules, state.line.length), // a caught sheep's cost now (R17.5)
    priceIfThird: penaltyPerSheep(state.rules, state.params.troopersToEnd, 'troopers'),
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
 *   - any card off the led suit shows a void in the led suit (a 1 is an ordinary card of its suit, so a 1
 *     of another suit is a void too; the first card played sets the suit, so a led 1 shows nothing);
 *   - a Jumbuck in a lead position shows no camp cards (R4.3), so no 1 either.
 * Camp voids last the hand (camp cards are never drawn). A 'jumbuck' void ends when that seat
 * next grabs (or, under V7 hidden, looks at) a Jumbuck.
 * @returns {string[][]} by seat, in suit order
 */
export function shownVoids(view) {
  const out = Array.from({ length: view.n }, () => new Set());
  const camp = SUIT_ORDER.filter((s) => s !== JUMBUCK);
  const scan = (t) => {
    let led = null;
    for (const p of t.plays) {
      const s = cardSuit(p.card);
      if (led === null) {
        led = s;
        if (s === JUMBUCK) for (const c of camp) out[p.seat].add(c);
        continue;
      }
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

/** Every card of the 52 the viewer can place this hand (own hand, played cards, line, drinking, removed, public Jumbucks). */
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
 * Cards the viewer cannot place: other seats' camp cards (1s included) plus the camp cards out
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

/**
 * Deals the unplaced camp cards (1s included: they are camp cards) to the other seats and the `out` pile so that
 * every seat holds exactly need[s] cards and no seat holds a card of a suit it has shown it lacks.
 *
 * This is a proper assignment, not a greedy fill. At 4 and 5 players nothing is out, so the cards must fit the
 * hands with no slack, and a greedy fill dead-ends often once voids are known (the fallback then ignores the
 * voids and gives impossible worlds). Here the cards are placed one at a time in random order, each to a seat
 * chosen with probability proportional to the room it has left, among only those placements after which the
 * rest can still be completed (a Hall-condition check over the four suits, so it never dead-ends). With no
 * voids at all this is exactly a uniform deal. Returns null only if the view itself is inconsistent.
 * @returns {{ hands: string[][], out: string[] } | null}
 */
function assignCamp(pool, need, others, voids, rng) {
  const n = need.length;
  const OUT = n; // index of the "camp cards out" pile
  const cap = [...need, 0];
  let total = 0;
  for (const s of others) total += need[s];
  cap[OUT] = pool.length - total;
  if (cap[OUT] < 0) return null;
  const seatsAll = [...others, OUT];
  const allowed = Array(n + 1).fill(0);
  let anyVoid = false;
  for (const s of others) {
    for (let u = 0; u < SUITS.length; u++) if (!voids[s].has(SUITS[u])) allowed[s] |= 1 << u; else anyVoid = true;
  }
  allowed[OUT] = (1 << SUITS.length) - 1;
  const hands = Array.from({ length: n }, () => []);
  const out = [];
  const cards = shuffle(rng, [...pool]);
  if (!anyVoid) {
    let i = 0;
    for (const s of others) { hands[s] = cards.slice(i, i + need[s]); i += need[s]; }
    return { hands, out: cards.slice(i) };
  }
  const sc = Array(SUITS.length).fill(0);
  const suitOf = new Map();
  for (const c of cards) { const u = SUITS.indexOf(cardSuit(c)); suitOf.set(c, u); sc[u]++; }
  // Hall: every set of suits S must fit into the room of the places that accept some suit of S.
  const feasible = () => {
    for (let mask = 1; mask < (1 << SUITS.length); mask++) {
      let supply = 0;
      for (let u = 0; u < SUITS.length; u++) if (mask & (1 << u)) supply += sc[u];
      if (!supply) continue;
      let room = 0;
      for (const o of seatsAll) if (allowed[o] & mask) room += cap[o];
      if (supply > room) return false;
    }
    return true;
  };
  if (!feasible()) return null;
  for (const c of cards) {
    const u = suitOf.get(c);
    sc[u]--;
    const options = [];
    let weight = 0;
    for (const o of seatsAll) {
      if (cap[o] <= 0 || !(allowed[o] & (1 << u))) continue;
      cap[o]--;
      if (feasible()) { options.push(o); weight += cap[o] + 1; } // room before this card
      cap[o]++;
    }
    if (!options.length) return null; // cannot happen once the start is feasible
    let r = rngNext(rng) * weight;
    let pick = options[options.length - 1];
    for (const o of options) { if (r < cap[o]) { pick = o; break; } r -= cap[o]; }
    cap[pick]--;
    if (pick === OUT) out.push(c); else hands[pick].push(c);
  }
  return { hands, out };
}

/**
 * A complete game state consistent with the view, for search bots (clone it and play on with
 * applyAction). The unseen camp cards (1s included, as camp cards) go to the other hands or are out, dealt
 * uniformly at random while honouring every shown void (assignCamp); the rest are the camp cards out.
 * The pile order is shuffled. Under V7 hidden each look by another seat is sampled as kept with probability 1/2
 * (as far as unseen Jumbucks allow) and those seats get random unseen Jumbucks.
 * @param {object} view
 * @param {object} rng
 * @param {{fallback?: number}} [info]  optional counters for tests: `fallback` is incremented when no world
 *   honouring the shown voids exists (an inconsistent view) and the voids are ignored instead
 */
export function determinise(view, rng, info) {
  const n = view.n;
  const me = view.seat;
  const hidden = view.params.hidden;
  const unknown = unknownCards(view);
  const voids = shownVoids(view).map((v) => new Set(v));
  const others = Array.from({ length: n }, (_, s) => s).filter((s) => s !== me);
  const campPlayed = Array.from({ length: n }, () => 0);
  for (const t of view.tricks) for (const p of t.plays) if (!isJumbuck(p.card)) campPlayed[p.seat]++;
  if (view.trick) for (const p of view.trick.plays) if (!isJumbuck(p.card)) campPlayed[p.seat]++;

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
  // Camp cards each other seat still holds: its hand at the deal, less the camp cards it has played (public).
  const need = Array.from({ length: n }, (_, s) => (s === me ? 0 : view.handSize - campPlayed[s]));
  const camp0 = unknown.filter((c) => !isJumbuck(c));

  let placed = assignCamp(camp0, need, others, voids, rng);
  if (!placed) {
    // The shown voids cannot all be honoured (the view is inconsistent): ignore them.
    if (info) info.fallback = (info.fallback || 0) + 1;
    placed = assignCamp(camp0, need, others, Array.from({ length: n }, () => new Set()), rng);
    if (!placed) throw new Error('determinise: the unseen camp cards do not fit the other hands');
  }
  const hands = placed.hands;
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
    schema: 2,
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
    out: sortCards(placed.out),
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
