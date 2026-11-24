// board.js - the presentation model: what the table looks like, and how it changes event by event.
//
// One call of applyAction can play many forced moves, win the last trick, end the hand, deal the
// next one and even end the game (R18.2). So the screen cannot simply draw `state` after each
// action: it would jump over the last trick of every hand. Instead the UI keeps a small "board"
// (everything that is drawn: the Trooper line (the 1s played, which join it when a trick ends, R5.2), the Billabong, the trick on the table, sheep in
// each tucker bag, hand counts, the turn) and walks the returned events over it, one frame per
// beat, so every trick, grab and hand end is seen.
//
//   boardFromState(state, humanSeats)    the board for a live state
//   reduceBoard(board, event, ctx)       the board after one engine event (a fresh copy)
//   buildFrames(board, events, ctx)      the frames to show, in order, for one action's events
//
// No rules live here: every number comes from an event (who won, how many sheep, which sheep was
// grabbed, what the reckoning was). tests/ui-node.mjs replays thousands of actions and requires
// that walking the events over the board before the action gives exactly boardFromState(state
// after the action). Pure and DOM-free: runs in Node.
//
// Under the hidden tucker bag (V7) the events carry no grab result, so the board holds `bag: null`
// and `handCounts: null` (other seats' sheep and card counts are not public); the screen shows the
// viewing player's own bag from their hand.

import { isJumbuck, isTrooper, sortCards } from '../engine/index.js';

const copy = (x) => JSON.parse(JSON.stringify(x));

/** Fields that only exist while a frame is on screen (excluded from the live-board equality test). */
export const TRANSIENT = ['fx', 'last', 'banner'];

function trickFromRecord(t) {
  return {
    n: t.n, leader: t.leader, seats: [...t.seats], ledSuit: t.ledSuit,
    plays: t.plays.map((p) => ({ seat: p.seat, card: p.card, trump: p.trump })),
    winner: t.winner, winningCard: t.winningCard, byJumbuck: t.byJumbuck, jumbucks: t.jumbucks, done: true,
  };
}

/**
 * @param {object} state        the live engine state
 * @param {number[]} humanSeats seats whose hand the UI may need to show (others get null)
 */
export function boardFromState(state, humanSeats = []) {
  const n = state.n;
  const hidden = !!state.params.hidden;
  let trick = null;
  if (state.trick) {
    const t = state.trick;
    trick = {
      n: t.n, leader: t.leader, seats: [...t.seats], ledSuit: t.ledSuit,
      plays: t.plays.map((p) => ({ seat: p.seat, card: p.card, trump: p.trump })),
      winner: null, winningCard: null, byJumbuck: false, jumbucks: 0, done: false,
    };
  } else if (state.phase === 'grab') {
    trick = trickFromRecord(state.tricks[state.tricks.length - 1]);
  }
  return {
    n,
    rules: copy(state.rules),
    bankValue: state.params.bankValue,
    troopersToEnd: state.params.troopersToEnd,
    handsPerGame: state.params.handsPerGame,
    hidden,
    handNo: state.handNo,
    handSize: state.handSize,
    phase: state.phase,
    dealer: state.dealer,
    toAct: state.toAct,
    trickNo: state.trickNo, // completed tricks this hand
    line: state.line.length, // Troopers on the Trooper line (0 to 4; the 1s of a trick in progress are not on it yet)
    lineCards: [...state.line], // which 1s, in the order they joined (public)
    drinking: [...state.drinking],
    pileCount: hidden ? null : state.pile.length,
    tricksWon: [...state.tricksWon],
    sheepBanked: [...state.banked],
    bag: hidden ? null : state.hands.map((h) => h.filter(isJumbuck)), // Jumbucks in each hand (public)
    handCounts: hidden ? null : state.hands.map((h) => h.length),
    totals: [...state.totals],
    caught: [...state.caught],
    trick,
    hands: state.hands.map((h, s) => (humanSeats.includes(s) ? [...h] : null)),
    fx: null,
    last: null,
    banner: null,
  };
}

/** Seats with cards, clockwise from `from` (inclusive); every seat when counts are hidden. */
function seatsWithCards(b, from) {
  const out = [];
  for (let k = 0; k < b.n; k++) {
    const s = (from + k) % b.n;
    if (!b.handCounts || b.handCounts[s] > 0) out.push(s);
  }
  return out;
}

/** Who leads next from `from`: that seat if it holds cards, else the next clockwise that does (RV6.3). */
function nextLeader(b, from) {
  const seats = seatsWithCards(b, from);
  return seats.length ? seats[0] : from;
}

/**
 * The board after one engine event. `ctx`:
 *   liveHands(seat)   the live state's hand for a human seat (used when a hand is dealt, and
 *                     after a hidden-bag look, whose result the event does not carry)
 *   grabNext          trick-won only: a grab decision follows, so the trick stays on the table
 */
export function reduceBoard(board, ev, ctx = {}) {
  const b = copy(board);
  b.fx = null;
  b.banner = null;
  switch (ev.type) {
    case 'game-started':
      return b;
    case 'hand-started': {
      b.handNo = ev.handNo;
      b.dealer = ev.dealer;
      b.handSize = ev.handSize;
      b.phase = 'play';
      b.toAct = ev.leader;
      b.trickNo = 0;
      b.line = 0;
      b.lineCards = [];
      b.drinking = [...ev.drinking];
      b.pileCount = b.hidden ? null : ev.pileCount;
      b.tricksWon = Array.from({ length: b.n }, () => 0);
      b.sheepBanked = Array.from({ length: b.n }, () => 0);
      b.bag = b.hidden ? null : Array.from({ length: b.n }, () => []);
      b.handCounts = b.hidden ? null : Array.from({ length: b.n }, () => ev.handSize);
      b.trick = null;
      b.last = null;
      b.hands = b.hands.map((h, s) => (h === null ? null : (ctx.liveHands ? [...ctx.liveHands(s)] : [])));
      b.fx = { dealt: true };
      return b;
    }
    case 'card-played': {
      if (ev.asLeader) {
        b.trick = {
          n: ev.trickNo, leader: ev.seat, seats: seatsWithCards(b, ev.seat), ledSuit: null, plays: [],
          winner: null, winningCard: null, byJumbuck: false, jumbucks: 0, done: false,
        };
      }
      const t = b.trick;
      t.ledSuit = ev.ledSuit;
      t.plays.push({ seat: ev.seat, card: ev.card, trump: ev.trump });
      if (b.handCounts) b.handCounts[ev.seat]--;
      if (b.hands[ev.seat]) b.hands[ev.seat] = b.hands[ev.seat].filter((c) => c !== ev.card);
      if (b.bag && isJumbuck(ev.card)) b.bag[ev.seat] = b.bag[ev.seat].filter((c) => c !== ev.card);
      // A 1 is an ordinary card in the trick (R5.2): the line does not move until the trick ends (trick-won).
      if (ev.trooper) b.fx = { trooperPlayed: ev.seat };
      const i = t.seats.indexOf(ev.seat);
      b.toAct = i < t.seats.length - 1 ? t.seats[i + 1] : null;
      b.last = null;
      return b;
    }
    case 'trick-won': {
      const t = b.trick;
      const w = ev.winner;
      b.tricksWon[w]++; // every trick has a winner (R4.13), a 1 included
      b.sheepBanked[w] += ev.jumbucks;
      b.trickNo = ev.trickNo;
      // R5.1: every 1 played in the trick goes to the line now, whoever played it and whether or not it won.
      b.lineCards = [...b.lineCards, ...t.plays.filter((p) => isTrooper(p.card)).map((p) => p.card)];
      b.line = ev.line;
      const decided = copy(t);
      decided.winner = w;
      decided.winningCard = ev.card;
      decided.byJumbuck = ev.byJumbuck;
      decided.jumbucks = ev.jumbucks;
      decided.done = true;
      b.last = { trick: decided, event: copy(ev) };
      b.fx = { won: w, trooper: ev.troopers ? ev.line : 0, troopersAdded: ev.troopers || 0 };
      if (ctx.grabNext) {
        b.trick = decided;
        b.toAct = w;
      } else {
        b.trick = null;
        b.toAct = nextLeader(b, w);
      }
      return b;
    }
    case 'grab-offered': {
      b.phase = 'grab';
      b.toAct = ev.seat;
      return b;
    }
    case 'jumbuck-grabbed': {
      b.phase = 'play';
      b.drinking = [...ev.drinking];
      if (!b.hidden) b.pileCount = ev.pileCount;
      if (b.bag) b.bag[ev.seat] = sortCards([...b.bag[ev.seat], ev.card]);
      if (b.handCounts) b.handCounts[ev.seat]++;
      if (b.hands[ev.seat]) b.hands[ev.seat] = sortCards([...b.hands[ev.seat], ev.card]);
      b.trick = null;
      b.toAct = nextLeader(b, ev.seat);
      b.fx = { grab: { seat: ev.seat, card: ev.card } };
      return b;
    }
    case 'jumbuck-left': {
      b.phase = 'play';
      b.trick = null;
      b.toAct = nextLeader(b, ev.seat);
      b.fx = { left: ev.seat };
      return b;
    }
    case 'jumbuck-looked': {
      b.phase = 'play';
      b.trick = null;
      if (b.hands[ev.seat] && ctx.liveHands) b.hands[ev.seat] = [...ctx.liveHands(ev.seat)]; // the event carries no result
      b.toAct = nextLeader(b, ev.seat);
      b.fx = { looked: ev.seat };
      return b;
    }
    case 'hand-ended': {
      b.totals = [...ev.totals];
      b.caught = b.caught.map((c, s) => c + ev.sheepCaught[s]);
      b.handNo = ev.handNo + 1;
      b.trick = null;
      b.toAct = null;
      b.fx = { handEnded: true };
      return b;
    }
    case 'game-over':
      b.phase = 'over';
      b.toAct = null;
      return b;
    default:
      return b;
  }
}

/** Compares two boards ignoring transient display fields. */
export function sameBoard(a, b) {
  const strip = (x) => { const c = copy(x); for (const k of TRANSIENT) delete c[k]; return JSON.stringify(c); };
  return strip(a) === strip(b);
}

/**
 * Frames for the events of ONE action, starting from `board` (what is on screen now).
 * A frame: { board, hold, kind, log?, logKind?, modal? }
 *   hold   ms to stay on the frame before the next one, BEFORE pacing scale (the UI multiplies);
 *          `Infinity` = wait for the player (a modal). 0 = go straight on.
 * ctx adds `names` (seat labels) and `trickText(trick, event, names)` for the log sentence,
 * `describe(ev, names)` for the other log lines.
 */
export function buildFrames(board, events, ctx) {
  const frames = [];
  let b = board;
  const push = (board2, extra) => { frames.push({ board: board2, hold: 0, kind: 'plain', ...extra }); b = board2; };
  events.forEach((ev, i) => {
    switch (ev.type) {
      case 'hand-started': {
        push(reduceBoard(b, ev, ctx), { kind: 'deal', hold: 450, log: ctx.describe(ev, ctx.names), logKind: 'hand' });
        break;
      }
      case 'card-played': {
        const nb = reduceBoard(b, ev, ctx);
        // A 1 is shown like any card (marked as a Trooper); it reaches the line when the trick ends.
        push(nb, { kind: 'card', hold: ev.auto || ev.trooper ? 450 : 0 });
        break;
      }
      case 'trick-won': {
        // Beat 1: all the cards are down and the winner is marked; beat 2: the trick is taken.
        const decided = copy(b);
        decided.trick.winner = ev.winner;
        decided.trick.winningCard = ev.card;
        decided.trick.byJumbuck = ev.byJumbuck;
        decided.trick.jumbucks = ev.jumbucks;
        decided.trick.done = true;
        decided.banner = { winner: ev.winner, card: ev.card, jumbucks: ev.jumbucks, byJumbuck: ev.byJumbuck, troopers: ev.troopers, line: ev.line };
        push(decided, { kind: 'decided', hold: 1250 });
        const grabNext = !!(events[i + 1] && events[i + 1].type === 'grab-offered');
        const nb = reduceBoard(b, ev, { ...ctx, grabNext });
        push(nb, { kind: 'resolve', hold: ev.troopers ? 1000 : (grabNext ? 0 : 700), log: ctx.trickText(nb.last.trick, ev, ctx.names), logKind: 'trick' });
        break;
      }
      case 'grab-offered':
        push(reduceBoard(b, ev, ctx), { kind: 'grab', hold: 0 });
        break;
      case 'jumbuck-grabbed':
        push(reduceBoard(b, ev, ctx), { kind: 'grabbed', hold: 950, log: ctx.describe(ev, ctx.names), logKind: 'grab' });
        break;
      case 'jumbuck-left':
      case 'jumbuck-looked':
        push(reduceBoard(b, ev, ctx), { kind: 'left', hold: 550, log: ctx.describe(ev, ctx.names), logKind: 'grab' });
        break;
      case 'hand-ended': {
        // Show the reckoning over the table as it stands (the trooper line still full), then move on.
        const modal = { kind: 'hand', handNo: ev.handNo, event: copy(ev) };
        push(copy(b), { kind: 'hand-end', hold: Infinity, modal });
        push(reduceBoard(b, ev, ctx), { kind: 'plain', hold: 0 });
        break;
      }
      case 'game-over':
        push(reduceBoard(b, ev, ctx), { kind: 'over', hold: 0, log: ctx.describe(ev, ctx.names), logKind: 'hand' });
        break;
      default:
        break;
    }
  });
  return frames;
}
