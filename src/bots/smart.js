// smart.js - Medium bot: a port of the Python SmartBot from the original Python simulator (class SmartBot)
// with grab mode 'smart' and trooper mode 'smart'. Level id 'medium'. The simulator archetypes
// (archetypes.js) run the same decision functions with other modes.
//
// What the Python swagman does, kept decision for decision (tests/bots.mjs replays recorded Python
// games and requires the same action at every decision):
//   * leading     - a camp card only (R4.2). Holding a sheep, it voids a suit fast: the highest card of
//                   its shortest suit. With no sheep, a card of value 9 or more if it has one (the
//                   highest, the first suit on a tie), otherwise the lowest card of its shortest suit.
//   * following   - holds the led suit: wins the trick if a card can (the lowest winner when last to
//                   play, otherwise the highest), else plays a Trooper when it wants one, else its
//                   lowest card of the led suit.
//   * void        - trumps with the lowest Jumbuck that wins; else a Trooper if it wants one; else sheds
//                   a sheep (the lowest Jumbuck) once a Trooper had come by the start of the trick (even into
//                   a lost trick: "evidence"); else discards from its shortest camp suit (fewest cards,
//                   then the lowest value); else a random card (the one random corner).
//   * Troopers    - 'smart': play one when rivals hold more sheep than it does (theirs >= mine + 1); the
//                   third Trooper, the one that ends the hand, only when its own hand holds no sheep and
//                   a rival holds some. 'early' (naive): always. 'never': never.
//   * the grab    - 'smart': grab only while mine + troopers <= 1 and it holds at least 3 cards;
//                   'always' / 'never' are the archetypes.
//
// Differences from the Python that cannot be reproduced exactly, and what is done about them:
//   * D5: the Python counter g.troopers changes only at the END of a trick, so every decision made during a
//     trick sees the trooper count as at the start of the trick. The view updates the line at once, so
//     the start-of-trick count is view.trooperLine minus the Troopers already in view.trick.plays.
//   * Ties: Python's min / max keep the first of equal candidates in HAND ORDER (random in the Python
//     sim). The web engine keeps hands sorted (Yellow, Green, Red, Blue, Jumbuck, Trooper; ascending), so
//     here the first of equals in sorted order wins. The fixture presents the Python bot with sorted hands.
//   * The one random.choice corner (a void player with no winning Jumbuck, no wanted Trooper and no camp
//     card to shed, i.e. only losing Jumbucks while the trick-start trooper count is 0) uses the bot's own
//     rng: a uniformly random card of the hand, each identical Trooper counted. A fixture decision that
//     lands there is only checked for legality.
//   * Python offers each Trooper as its own option and picks the first; the engine offers one.
//   * "Others' sheep" is the sum of the other seats' Jumbucks held (public, R17.3). Under the hidden
//     tucker bag (V7) they are not public: the bot estimates them from the looks it has seen this hand
//     (see estimateOthersSheep). The Python has no such variant.
//
// Bots only ever see viewFor(state, seat). The same decision functions also run inside Hard's rollouts on
// the fully known sampled world (smartActionFromState), where the world's real hands stand in for the
// public Jumbuck knowledge.

import { fullDeck, legalActionsFromView, legalCards, cardSuit, cardValue, isJumbuck, isTrooper, isCamp, rngPick } from '../engine/index.js';

// ---- tuning constants (Python values) --------------------------------------------------------------
/** Grab only while (sheep in hand + Troopers on the line) is at most this (Python: mine + troopers <= 1). */
export const SMART_GRAB_MAX_RISK = 1;
/** Grab only with at least this many cards left in hand (Python: left >= 3). */
export const SMART_GRAB_MIN_HAND = 3;
/** Leading with no sheep, a card of at least this value is led as it stands (Python: top value >= 9). */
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
  VAL[c] = cardValue(c) ?? 0;
  IS_J[c] = isJumbuck(c);
  IS_T[c] = isTrooper(c);
  IS_CAMP[c] = isCamp(c);
}
const isJ = (c) => IS_J[c];
const isT = (c) => IS_T[c];
const isC = (c) => IS_CAMP[c];

/** The trick as it stands: the best non-Trooper card (Python current_best). */
function currentBest(plays, led) {
  let best = null;
  for (let i = 0; i < plays.length; i++) {
    const c = plays[i].card;
    if (isT(c)) continue;
    if (best === null) { best = c; continue; }
    if (isJ(c) && (!isJ(best) || VAL[c] > VAL[best])) best = c;
    else if (!isJ(best) && SUIT[c] === led && SUIT[best] === led && VAL[c] > VAL[best]) best = c;
  }
  return best;
}

/** Would `c` beat the trick as it stands (Python beats; seats still to play are ignored)? */
function beats(c, best, led) {
  if (isT(c)) return false;
  if (best === null) return true;
  if (isJ(c)) return !isJ(best) || VAL[c] > VAL[best];
  if (isJ(best)) return false;
  return SUIT[c] === led && VAL[c] > VAL[best];
}

/** First card with the lowest value (a tie keeps the earlier card, as Python min). */
function lowest(list) {
  let best = list[0];
  for (let i = 1; i < list.length; i++) if (VAL[list[i]] < VAL[best]) best = list[i];
  return best;
}

/** First card with the highest value (a tie keeps the earlier card, as Python max). */
function highest(list) {
  let best = list[0];
  for (let i = 1; i < list.length; i++) if (VAL[list[i]] > VAL[best]) best = list[i];
  return best;
}

/** Python want_trooper. `line0` = Troopers on the line at the START of the trick (D5). */
export function wantsTrooper(mode, line0, troopersTotal, mine, theirs) {
  if (mode === 'never') return false;
  if (mode === 'early') return true;
  if (line0 === troopersTotal - 1) return mine === 0 && theirs >= 1; // this one ends the hand
  return theirs >= mine + 1;
}

/** Python SmartBot.grab. `line` = Troopers on the line now, `left` = cards in hand. */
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
 * The card for a play decision (Python SmartBot.play).
 * @param {object} p
 * @param {string[]} p.hand     the deciding seat's hand, sorted
 * @param {string[]} p.legal    its legal cards (identical Troopers merged), in hand order
 * @param {{seat:number,card:string}[]} p.plays   cards already in the trick
 * @param {string|null} p.led   the led suit, null in a lead position (R4.1)
 * @param {boolean} p.last      the last seat to play to this trick
 * @param {number} p.line0      Troopers on the line at the start of this trick (D5)
 * @param {number} p.total      Troopers in the game (the third ends the hand)
 * @param {number} p.mine       sheep in this seat's hand
 * @param {number} p.theirs     sheep in the other seats' hands (or the estimate, hidden)
 * @param {{grab:string,trooper:string}} p.mode
 * @param {{s:number}} p.rng    the bot's rng (the one random corner only)
 */
export function smartPlayCard({ hand, legal, plays, led, last, line0, total, mine, theirs, mode, rng }) {
  const nont = [];
  let troop = null;
  for (const c of legal) { if (isT(c)) { if (troop === null) troop = c; } else nont.push(c); }

  if (led === null) {
    // leading, or still in a lead position after a forced Trooper lead (R4.4)
    const pool = nont.length ? nont : legal;
    const plain = pool.filter(isC);
    if (!plain.length) return lowest(pool); // Jumbucks only (R4.3), or Troopers only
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
  const winners = nont.filter((c) => beats(c, best, led));
  let following = false;
  for (const c of nont) if (SUIT[c] === led) { following = true; break; }
  const wantT = () => troop !== null && wantsTrooper(mode.trooper, line0, total, mine, theirs);
  if (following) {
    if (winners.length) return last ? lowest(winners) : highest(winners);
    if (wantT()) return troop;
    return lowest(nont.filter((c) => SUIT[c] === led));
  }
  // void
  const jw = winners.filter(isJ);
  if (jw.length) return lowest(jw);
  if (wantT()) return troop;
  const js = nont.filter(isJ);
  if (js.length && line0 >= 1) return lowest(js); // shed evidence even into a lost trick
  const plain = nont.filter(isC);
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
  // The Python's one random.choice corner (void: every card of the hand is legal). Each identical Trooper
  // counts as an option, as in the Python, but the engine offers only the lowest-numbered one.
  const pick = rngPick(rng, hand);
  return isT(pick) ? troop : pick;
}

// ---- the view adapter -------------------------------------------------------------------------------
function trooperCount(plays) {
  let k = 0;
  for (const p of plays) if (isT(p.card)) k++;
  return k;
}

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
    line0: view.trooperLine - trooperCount(plays), // D5: the count as at the start of the trick
    total: view.params.troopers,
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
    legal: legalCards(hand, led, st.rules.TROOPER_PLAY),
    plays,
    led,
    last: t ? plays.length === t.seats.length - 1 : false,
    line0: st.line.length - trooperCount(plays),
    total: st.params.troopers,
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
