// smart.js - Medium bot, the heuristic swagman. Level id 'medium'. The simulator archetypes (archetypes.js) run the
// same decision functions with other modes.
//
// History: this started as a port of the Python SmartBot and matched it decision for decision while the Troopers
// were three separate cards. Under the 1s-are-Troopers rules (R18.4, R18.5) it is no
// longer a port: the Python simulator has no mode for them. It is the same heuristic, adapted as the bot model
// of the rule change adapted it.
//
// What the swagman does:
//   * Troopers    - a Trooper is a 1, an ordinary card of its suit. When its legal options include both 1s and
//                   other cards and it does not WANT a Trooper out, the 1s are removed from the options; then the
//                   normal card logic below runs. It wants one when rivals hold more sheep than it does
//                   (theirs >= mine + 1); if this 1 would END the hand (L >= 2, where L = the line + the 1s
//                   already in the trick) it wants it only when its own hand holds no sheep and a rival holds some.
//                   Modes: 'smart' (that rule), 'early' (always wants one), 'never' (never).
//   * leading     - a camp card only (R4.2). Holding a sheep, it voids a suit fast: the highest card of
//                   its shortest suit. With no sheep, a card of value 9 or more if it has one (the
//                   highest, the first suit on a tie), otherwise the lowest card of its shortest suit.
//   * following   - holds the led suit: wins the trick if a card can (the lowest winner when last to
//                   play, otherwise the highest), else its lowest card of the led suit. (A 1 of the led suit
//                   that is the lowest card is played like any lowest card; a 1 can also be the winner.)
//   * void        - trumps with the lowest Jumbuck that wins; else sheds a sheep (the lowest Jumbuck) once a
//                   Trooper is on the line (even into a lost trick: "evidence"); else discards from its shortest
//                   camp suit (fewest cards, then the lowest value); else a random card (the one random corner).
//   * the grab    - 'smart': grab only while mine + line <= 1 and it holds at least 3 cards;
//                   'always' / 'never' are the archetypes.
//
// NO D5 CORRECTION. The line (view.trooperLine, state.line) no longer includes the 1s of the trick in progress:
// they join it when the trick ends (R5.2). So "the line at the start of the trick" IS the line as it stands, and
// the 1s already played in the trick are counted separately (L above). Subtracting them again would count twice.
//
// Ties: min / max keep the first of equal candidates in hand order; hands are sorted (Yellow, Green, Red, Blue,
// Jumbuck; ascending), so the first of equals in sorted order wins.
//
// "Others' sheep" is the sum of the other seats' Jumbucks held (public, R17.3). Under the hidden tucker bag (V7)
// they are not public: the bot estimates them from the looks it has seen this hand (see estimateOthersSheep).
//
// Bots only ever see viewFor(state, seat). The same decision functions also run inside Hard's rollouts on
// the fully known sampled world (smartActionFromState), where the world's real hands stand in for the public
// Jumbuck knowledge.

import { fullDeck, legalActionsFromView, playableCards, cardSuit, cardValue, isJumbuck, isTrooper, isCamp, rngPick } from '../engine/index.js';

// ---- tuning constants --------------------------------------------------------------
/** Grab only while (sheep in hand + Troopers on the line) is at most this. */
export const SMART_GRAB_MAX_RISK = 1;
/** Grab only with at least this many cards left in hand. */
export const SMART_GRAB_MIN_HAND = 3;
/** Leading with no sheep, a card of at least this value is led as it stands. */
export const SMART_LEAD_HIGH = 9;
/** Under the hidden tucker bag: the chance a rival who looked at a Jumbuck kept it (the sampler uses 1/2 too). */
export const SMART_HIDDEN_KEEP_PRIOR = 0.5;

/** Decision modes. grab: 'smart' | 'always' | 'never'. trooper: 'smart' | 'early' | 'never'. */
export const SMART_MODES = Object.freeze({ grab: 'smart', trooper: 'smart' });

// ---- card lookups (hot path: Hard's rollouts call this thousands of times a second) -------------------
const SUIT = Object.create(null);
const VAL = Object.create(null);
const IS_J = Object.create(null);
const IS_T = Object.create(null);
const IS_CAMP = Object.create(null);
for (const c of fullDeck()) {
  SUIT[c] = cardSuit(c);
  VAL[c] = cardValue(c);
  IS_J[c] = isJumbuck(c);
  IS_T[c] = isTrooper(c);
  IS_CAMP[c] = isCamp(c);
}
const isJ = (c) => IS_J[c];
const isT = (c) => IS_T[c];
const isC = (c) => IS_CAMP[c];

/** The trick as it stands: the best card so far (a 1 is an ordinary card, so it can be the best). */
function currentBest(plays, led) {
  let best = null;
  for (let i = 0; i < plays.length; i++) {
    const c = plays[i].card;
    if (best === null) { best = c; continue; }
    if (isJ(c) && (!isJ(best) || VAL[c] > VAL[best])) best = c;
    else if (!isJ(best) && SUIT[c] === led && SUIT[best] === led && VAL[c] > VAL[best]) best = c;
  }
  return best;
}

/** Would `c` beat the trick as it stands (seats still to play are ignored)? */
function beats(c, best, led) {
  if (best === null) return true;
  if (isJ(c)) return !isJ(best) || VAL[c] > VAL[best];
  if (isJ(best)) return false;
  return SUIT[c] === led && VAL[c] > VAL[best];
}

/** First card with the lowest value (a tie keeps the earlier card). */
function lowest(list) {
  let best = list[0];
  for (let i = 1; i < list.length; i++) if (VAL[list[i]] < VAL[best]) best = list[i];
  return best;
}

/** First card with the highest value (a tie keeps the earlier card). */
function highest(list) {
  let best = list[0];
  for (let i = 1; i < list.length; i++) if (VAL[list[i]] > VAL[best]) best = list[i];
  return best;
}

/**
 * Does this bot want a Trooper (a 1) on the line? `L` = the line as it stands plus the 1s already in this trick
 * (R18.5). If this 1 would end the hand (L + 1 >= toEnd) it is wanted only when `mine` is 0 and a rival holds a
 * sheep; otherwise when rivals hold more sheep than it does.
 */
export function wantsTrooper(mode, L, toEnd, mine, theirs) {
  if (mode === 'never') return false;
  if (mode === 'early') return true;
  if (L >= toEnd - 1) return mine === 0 && theirs >= 1; // this one ends the hand
  return theirs >= mine + 1;
}

/** Grab rule. `line` = Troopers on the line now, `left` = cards in hand. */
export function wantsGrab(mode, mine, line, left) {
  if (mode === 'always') return true;
  if (mode === 'never') return false;
  return mine + line <= SMART_GRAB_MAX_RISK && left >= SMART_GRAB_MIN_HAND;
}

const sheepIn = (hand) => {
  let k = 0;
  for (let i = 0; i < hand.length; i++) if (isJ(hand[i])) k++;
  return k;
};

/**
 * The card for a play decision.
 * @param {object} p
 * @param {string[]} p.hand     the deciding seat's hand, sorted
 * @param {string[]} p.legal    its legal cards, in hand order
 * @param {{seat:number,card:string}[]} p.plays   cards already in the trick
 * @param {string|null} p.led   the led suit, null when leading (R4.1)
 * @param {boolean} p.last      the last seat to play to this trick
 * @param {number} p.line       Troopers on the line now (NOT including the 1s in `plays`, R5.2)
 * @param {number} p.toEnd      the line that ends the hand (params.troopersToEnd)
 * @param {number} p.mine       sheep in this seat's hand
 * @param {number} p.theirs     sheep in the other seats' hands (or the estimate, hidden)
 * @param {{grab:string,trooper:string}} p.mode
 * @param {{s:number}} p.rng    the bot's rng (the one random corner only)
 */
export function smartPlayCard({ hand, legal, plays, led, last, line, toEnd, mine, theirs, mode, rng }) {
  let opts = legal;
  // R18.5: with 1s and other cards both on offer, a bot that does not want a Trooper out never plays a 1.
  let ones = 0;
  for (let i = 0; i < opts.length; i++) if (isT(opts[i])) ones++;
  if (ones > 0 && ones < opts.length) {
    let inTrick = 0;
    for (let i = 0; i < plays.length; i++) if (isT(plays[i].card)) inTrick++;
    if (!wantsTrooper(mode.trooper, line + inTrick, toEnd, mine, theirs)) opts = opts.filter((c) => !isT(c));
  }

  if (led === null) {
    const plain = opts.filter(isC);
    if (!plain.length) return lowest(opts); // Jumbucks only (R4.3)
    const suits = [];
    const count = Object.create(null);
    for (const c of plain) {
      const s = SUIT[c];
      if (count[s] === undefined) { count[s] = 0; suits.push(s); }
      count[s]++;
    }
    let short = suits[0];
    for (const s of suits) if (count[s] < count[short]) short = s;
    if (mine > 0) return highest(plain.filter((c) => SUIT[c] === short)); // void a suit fast
    const top = highest(plain);
    if (VAL[top] >= SMART_LEAD_HIGH) return top;
    return lowest(plain.filter((c) => SUIT[c] === short));
  }

  const best = currentBest(plays, led);
  const winners = opts.filter((c) => beats(c, best, led));
  let following = false;
  for (const c of opts) if (SUIT[c] === led) { following = true; break; }
  if (following) {
    if (winners.length) return last ? lowest(winners) : highest(winners);
    return lowest(opts.filter((c) => SUIT[c] === led));
  }
  // void
  const jw = winners.filter(isJ);
  if (jw.length) return lowest(jw);
  const js = opts.filter(isJ);
  if (js.length && line >= 1) return lowest(js); // shed evidence even into a lost trick
  const plain = opts.filter(isC);
  if (plain.length) {
    const count = Object.create(null);
    for (const c of plain) count[SUIT[c]] = (count[SUIT[c]] || 0) + 1;
    let pick = plain[0];
    for (let i = 1; i < plain.length; i++) {
      const c = plain[i];
      const a = count[SUIT[c]];
      const b = count[SUIT[pick]];
      if (a < b || (a === b && VAL[c] < VAL[pick])) pick = c;
    }
    return pick;
  }
  // The one random corner: void with only losing Jumbucks to play and no Trooper on the line yet.
  return rngPick(rng, opts);
}

// ---- the view adapter -------------------------------------------------------------------------------
/**
 * Rival sheep under the hidden tucker bag (V7): Jumbucks are not public, so estimate from this hand's looks.
 * Each look by a seat other than me kept a Jumbuck with probability SMART_HIDDEN_KEEP_PRIOR; Jumbucks that
 * seat has played since are known to be gone. (The Python has no such variant.)
 */
export function estimateOthersSheep(view) {
  const looks = Array.from({ length: view.n }, () => 0);
  const played = Array.from({ length: view.n }, () => 0);
  for (const t of view.tricks) {
    if (t.grab) looks[t.grab.seat]++;
    for (const p of t.plays) if (isJ(p.card)) played[p.seat]++;
  }
  if (view.trick) for (const p of view.trick.plays) if (isJ(p.card)) played[p.seat]++;
  let est = 0;
  for (let s = 0; s < view.n; s++) if (s !== view.seat) est += Math.max(0, SMART_HIDDEN_KEEP_PRIOR * looks[s] - played[s]);
  return est;
}

function othersSheepFromView(view) {
  if (view.params.hidden) return estimateOthersSheep(view);
  let k = 0;
  for (let s = 0; s < view.n; s++) if (s !== view.seat) k += view.jumbucksHeld[s].length;
  return k;
}

/** The action of a smart-family bot from its view (the bot interface). `mode` = { grab, trooper }. */
export function chooseSmartFromView(mode, view, rng) {
  const legal = legalActionsFromView(view);
  if (legal.length === 1) return legal[0];
  const mine = sheepIn(view.hand);
  if (view.phase === 'grab') {
    const want = wantsGrab(mode.grab, mine, view.trooperLine, view.hand.length);
    if (view.params.hidden) return { type: want ? 'keep' : 'return' };
    if (!want) return { type: 'leave' };
    let card = view.drinking[0];
    for (const c of view.drinking) if (VAL[c] > VAL[card]) card = c; // two drinking (V4): the strongest trump
    return { type: 'grab', card };
  }
  const t = view.trick;
  const plays = t ? t.plays : [];
  const card = smartPlayCard({
    hand: view.hand,
    legal: legal.map((a) => a.card),
    plays,
    led: t ? t.ledSuit : null,
    last: t ? plays.length === t.seats.length - 1 : false,
    line: view.trooperLine, // the line as it stands: no D5 correction, the trick's own 1s are not on it yet (R5.2)
    toEnd: view.params.troopersToEnd,
    mine,
    theirs: othersSheepFromView(view),
    mode,
    rng,
  });
  return { type: 'play', card };
}

// ---- the state adapter (Hard's rollouts: a fully known sampled world) --------------------------------
/** The action the smart policy takes for state.toAct in a full state. */
export function smartActionFromState(st, mode) {
  const seat = st.toAct;
  const hand = st.hands[seat];
  const mine = sheepIn(hand);
  if (st.phase === 'grab') {
    const want = wantsGrab(mode.grab, mine, st.line.length, hand.length);
    if (st.rules.THIRD_TWIST === 'hidden') return { type: want ? 'keep' : 'return' };
    if (!want) return { type: 'leave' };
    let card = st.drinking[0];
    for (const c of st.drinking) if (VAL[c] > VAL[card]) card = c;
    return { type: 'grab', card };
  }
  const t = st.trick;
  const plays = t ? t.plays : [];
  const led = t ? t.ledSuit : null;
  let theirs = 0;
  for (let s = 0; s < st.n; s++) if (s !== seat) theirs += sheepIn(st.hands[s]);
  const card = smartPlayCard({
    hand,
    legal: playableCards(hand, led),
    plays,
    led,
    last: t ? plays.length === t.seats.length - 1 : false,
    line: st.line.length,
    toEnd: st.params.troopersToEnd,
    mine,
    theirs,
    mode,
    rng: st.rng,
  });
  return { type: 'play', card };
}

export const smartBot = {
  id: 'medium',
  label: 'Medium',
  chooseAction(view, rng) {
    return chooseSmartFromView(SMART_MODES, view, rng);
  },
};
