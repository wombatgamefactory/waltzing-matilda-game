// actions.js - applyAction (returns events).
//
// applyAction(state, action) mutates `state` and RETURNS the events it produced; nothing is
// logged into the state. It throws, before changing anything, if getActionBlockReason refuses.
//
// After the action, every decision that has exactly ONE legal option is applied at once and
// its events carry `auto: true` (R18.2): e.g. the only card of the led suit, a hand of one
// card, a hand of Troopers only. The grab step always has two or more options, so it is never
// automatic. Hand ends and the next deal happen inside the same call.
//
// Order of events at the end of a trick (R7.2): the trick is complete -> its Troopers are on
// the line (already, R5.2) -> the winner is found (none for a trick of Troopers only, R4.14)
// -> the winner takes the trick -> the winner's grab decision, if the Billabong is not empty
// (phase 'grab', also on the last trick of the hand, R6.7) -> the hand-end check (third
// Trooper first, then a player out of cards) -> the winner (or, with no winner, the same
// leader) leads the next trick.
//
// A completed trick (state.tricks, and handLog[h].tricks) is:
//   { n, leader, seats, ledSuit, plays: [{ seat, card, trump }], winner, winningCard,
//     byJumbuck, jumbucks, troopers, lineAfter, grab }
//   seats     the seats that took part, in play order (all n, except under V6 all-clear)
//   ledSuit   suit set by the first non-Trooper card (R4.1), or null (a trick of Troopers only)
//   trump     a Jumbuck played to a camp-suit lead (R4.9)
//   winner    seat, or null when every card was a Trooper (R4.14)
//   jumbucks  Jumbucks in the trick (banked by the winner, R8.2); troopers: Troopers played
//   lineAfter the trooper line count after the trick
//   grab      null (no grab step: no winner or an empty Billabong), else
//             { seat, card }       card = the Jumbuck grabbed, or null if left (V7 none), or
//             { seat, card, kept } V7 hidden: card = the Jumbuck looked at (secret), kept true/false

import { JUMBUCK } from './rules.js';
import { cardSuit, isJumbuck, isTrooper, sortCards } from './cards.js';
import { getActionBlockReason, getValidActions, trickWinner } from './legality.js';
import { dealHand } from './state.js';
import { reckonHand, gameResult } from './scoring.js';

/**
 * Applies one action by state.toAct, then any forced (single-option) decisions.
 * @param {object} state
 * @param {object} action
 * @param {{silent?: boolean}} [opts]  silent: skip building events (search / simulator speed)
 * @returns {object[]} events (empty array when silent)
 */
export function applyAction(state, action, opts = {}) {
  const reason = getActionBlockReason(state, action);
  if (reason !== null) throw new Error(reason);
  const events = opts.silent ? null : [];
  doAction(state, action, events, false);
  runForced(state, events);
  return events || [];
}

/**
 * Applies single-option decisions until a real choice or the end (R18.2). A card play by one of
 * state.manualSeats is left for that seat to make, even when it is the only legal card.
 */
function runForced(state, events) {
  const manual = state.manualSeats || [];
  while (state.toAct !== null) {
    if (state.phase === 'play' && manual.includes(state.toAct)) return;
    const acts = getValidActions(state);
    if (acts.length !== 1) return;
    doAction(state, acts[0], events, true);
  }
}

function doAction(state, action, events, auto) {
  if (action.type === 'play') playCard(state, action.card, events, auto);
  else grabDecision(state, action, events, auto);
}

/** Seats with cards, clockwise from `from` (inclusive). */
function seatsWithCards(state, from) {
  const out = [];
  for (let k = 0; k < state.n; k++) {
    const s = (from + k) % state.n;
    if (state.hands[s].length) out.push(s);
  }
  return out;
}

function playCard(state, card, events, auto) {
  const seat = state.toAct;
  if (state.trick === null) {
    // R4: one card from every player (RV6.3: every player who still holds cards), clockwise from the leader.
    state.trick = { n: state.trickNo + 1, leader: seat, seats: seatsWithCards(state, seat), ledSuit: null, plays: [] };
  }
  const t = state.trick;
  state.hands[seat] = state.hands[seat].filter((c) => c !== card);
  const trooper = isTrooper(card);
  let lead = false;
  if (trooper) {
    state.line.push(card); // R5.1, R5.2: on the line at once
    state.measures.troopersPlayed[seat]++;
  } else if (t.ledSuit === null) {
    t.ledSuit = cardSuit(card); // R4.1: the first non-Trooper card sets the led suit
    lead = true;
  }
  const trump = isJumbuck(card) && t.ledSuit !== JUMBUCK; // R4.9, R4.10
  t.plays.push({ seat, card, trump });
  if (events) {
    events.push({ type: 'card-played', handNo: state.handNo, trickNo: t.n, seat, card, asLeader: t.plays.length === 1, setsSuit: lead,
      ledSuit: t.ledSuit, trooper, trump, line: state.line.length, auto });
  }
  const i = t.seats.indexOf(seat);
  if (i < t.seats.length - 1) {
    state.toAct = t.seats[i + 1];
    return;
  }
  resolveTrick(state, events);
}

function resolveTrick(state, events) {
  const t = state.trick;
  const m = state.measures;
  const win = trickWinner(t.plays, t.ledSuit); // R4.11
  const jumbucks = t.plays.filter((p) => isJumbuck(p.card)).length;
  const troopers = t.plays.filter((p) => isTrooper(p.card)).length;
  const record = { ...t, seats: [...t.seats], plays: t.plays.map((p) => ({ ...p })), winner: win ? win.seat : null, winningCard: win ? win.card : null,
    byJumbuck: win ? win.byJumbuck : false, jumbucks, troopers, lineAfter: state.line.length, grab: null };
  if (win) {
    const w = win.seat;
    state.won[w].push(...t.plays.filter((p) => !isTrooper(p.card)).map((p) => p.card)); // R6.1, R12.2
    state.tricksWon[w]++;
    state.banked[w] += jumbucks; // R8.2: every Jumbuck in the trick, whoever played it
    m.tricks++;
    m.tricksWon[w]++;
    m.banked[w] += jumbucks;
    if (win.byJumbuck) { m.jumbuckTricks++; m.jumbuckTricksWon[w]++; }
    if (w === t.leader) m.leaderWins++;
    // Longest run (R8.6): as the Python, a trick with no winner neither extends nor breaks a run.
    const r = state.run;
    r.length = r.seat === w ? r.length + 1 : 1;
    r.seat = w;
    r.best = Math.max(r.best, r.length);
  } else {
    m.noWinnerTricks++; // R4.14
  }
  state.tricks.push(record);
  state.trick = null;
  state.trickNo++;
  if (events) {
    events.push({ type: 'trick-won', handNo: state.handNo, trickNo: record.n, winner: record.winner, card: record.winningCard, byJumbuck: record.byJumbuck,
      jumbucks, troopers, line: state.line.length, ledSuit: record.ledSuit });
  }
  const hidden = state.params.hidden;
  if (win && (hidden ? state.pile.length > 0 : state.drinking.length > 0)) {
    // R6.5, R6.7: the winner's grab decision (also on the hand's last trick). R6.6: none if the Billabong is empty.
    state.phase = 'grab';
    state.toAct = win.seat;
    if (events) {
      events.push({ type: 'grab-offered', handNo: state.handNo, trickNo: record.n, seat: win.seat, drinking: hidden ? null : [...state.drinking],
        hidden, handEndsIfLeft: handEndReason(state) !== null });
    }
    return;
  }
  afterTrick(state, events);
}

function grabDecision(state, action, events, auto) {
  const seat = state.toAct;
  const record = state.tricks[state.tricks.length - 1];
  const base = { handNo: state.handNo, trickNo: record.n, seat, auto };
  if (action.type === 'grab') {
    // R6.3, R6.4: into the winner's hand; turn up the next (RV4.2: keep the drinking count).
    state.drinking = state.drinking.filter((c) => c !== action.card);
    state.hands[seat] = sortCards([...state.hands[seat], action.card]);
    while (state.drinking.length < state.params.drinking && state.pile.length) state.drinking.push(state.pile.shift());
    state.grabs[seat]++;
    record.grab = { seat, card: action.card };
    if (events) events.push({ type: 'jumbuck-grabbed', ...base, card: action.card, drinking: [...state.drinking], pileCount: state.pile.length });
  } else if (action.type === 'leave') {
    record.grab = { seat, card: null };
    if (events) events.push({ type: 'jumbuck-left', ...base });
  } else {
    // RV7.2: look at the top Jumbuck; keep it, or slide it under the pile. Secret: the event names no card or result.
    const card = state.pile.shift();
    const kept = action.type === 'keep';
    if (kept) {
      state.hands[seat] = sortCards([...state.hands[seat], card]);
      state.grabs[seat]++;
    } else {
      state.pile.push(card);
    }
    record.grab = { seat, card, kept };
    if (events) events.push({ type: 'jumbuck-looked', ...base });
  }
  state.phase = 'play';
  afterTrick(state, events);
}

/** R7.2 step 6 (RV6.2 under all-clear): 'troopers' | 'out' | null. */
export function handEndReason(state) {
  if (state.line.length >= state.params.troopers) return 'troopers'; // takes precedence
  if (state.rules.HAND_END === 'first-out') return state.hands.some((h) => h.length === 0) ? 'out' : null;
  const holders = state.hands.filter((h) => h.length > 0);
  if (holders.length < 2) return 'out'; // RV6.2 (c)
  if (holders.every((h) => h.some(isJumbuck))) return 'out'; // RV6.2 (b)
  return null;
}

function afterTrick(state, events) {
  const reason = handEndReason(state);
  if (reason) { endHand(state, reason, events); return; }
  const last = state.tricks[state.tricks.length - 1];
  // R6.8 the winner leads; R4.14 no winner: the same leader; RV6.3 a leader with no cards: next clockwise with cards.
  let leader = last.winner === null ? last.leader : last.winner;
  if (!state.hands[leader].length) leader = seatsWithCards(state, leader)[0];
  if (leader === undefined || !state.hands[leader].length) throw new Error('R7.6: no player to lead holds a card');
  state.leader = leader;
  state.toAct = leader;
}

function endHand(state, reason, events) {
  const n = state.n;
  const m = state.measures;
  const rk = reckonHand(state, reason); // R7.3, R8
  const tricksPlayed = state.tricks.filter((t) => t.winner !== null).length;
  const sheepGrabbed = state.grabs.reduce((a, b) => a + b, 0);
  const rec = {
    handNo: state.handNo,
    dealer: state.dealer,
    firstLeader: (state.dealer + 1) % n,
    handSize: state.handSize,
    endReason: reason,
    trooperLine: rk.trooperLine,
    penaltyPerSheep: rk.penaltyPerSheep,
    bankValue: rk.bankValue,
    tricksWon: [...state.tricksWon],
    sheepBanked: [...state.banked],
    sheepCaught: rk.sheepCaught,
    caughtCards: rk.caughtCards,
    grabs: [...state.grabs],
    scores: rk.scores,
    handsAtEnd: state.hands.map((h) => [...h]), // R7.3: revealed at the reckoning
    tricksPlayed,
    tricksWonByJumbuck: state.tricks.filter((t) => t.byJumbuck).length,
    noWinnerTricks: state.tricks.length - tricksPlayed,
    sheepGrabbed,
    pileLeft: state.pile.length + state.drinking.length,
    longestRun: state.run.best,
    tricks: state.tricks,
  };
  for (let s = 0; s < n; s++) {
    state.totals[s] += rk.scores[s];
    state.caught[s] += rk.sheepCaught[s];
    m.caught[s] += rk.sheepCaught[s];
    m.grabs[s] += state.grabs[s];
  }
  const caughtSum = rk.sheepCaught.reduce((a, b) => a + b, 0);
  m.hands++;
  if (reason === 'troopers') m.trooperEnds++; else m.outEnds++;
  m.sheepGrabbed += sheepGrabbed;
  m.sheepCaught += caughtSum;
  if (caughtSum > 0) m.handsWithCaught++;
  if (rec.pileLeft === 0) m.pileEmptied++;
  m.longestRun = Math.max(m.longestRun, state.run.best);
  state.handLog.push(rec);
  state.tricks = [];
  if (events) {
    events.push({ type: 'hand-ended', handNo: state.handNo, endReason: reason, trooperLine: rk.trooperLine, penaltyPerSheep: rk.penaltyPerSheep,
      tricksWon: [...rec.tricksWon], sheepBanked: [...rec.sheepBanked], sheepCaught: [...rec.sheepCaught], caughtCards: rec.caughtCards.map((c) => [...c]),
      scores: [...rk.scores], totals: [...state.totals], bankValue: rk.bankValue });
  }

  state.handNo++;
  if (state.handNo >= state.params.handsPerGame) {
    // R9.1: every player has dealt once.
    state.phase = 'over';
    state.toAct = null;
    state.result = gameResult(state);
    if (events) events.push({ type: 'game-over', ...JSON.parse(JSON.stringify(state.result)) });
    return;
  }
  dealHand(state, events); // R12.3: everything gathered and reshuffled
}
