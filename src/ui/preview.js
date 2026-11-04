// preview.js - "what would this do?", by clone-and-apply.
//
// The UI never re-derives a rule. To hint at a card (or a grab option) it copies the state,
// applies the action with the engine, and reads what happened: if the trick completed (the engine
// plays forced moves on its own) the trick-won event says who won and what was banked; if the
// trick is still open, the engine's trickWinner() names who leads it right now. The real state is
// never touched.

import { applyAction, getActionBlockReason, trickWinner, handEndReason, penaltyPerSheep, isTrooper } from '../engine/index.js';

const clone = (x) => JSON.parse(JSON.stringify(x));

/**
 * @param {object} state  the live state; the seat to act is state.toAct (phase 'play')
 * @param {string} card
 * @returns {null | object}  null if the card may not be played now. Otherwise
 *   { kind: 'trooper'|'lead'|'follow', seat, card, trump,
 *     wins, final (the trick is decided), remaining (plays still to come when not final),
 *     winnerSeat, winnerCard, jumbucks (sheep in the trick),
 *     line, limit, price, thirdEnds (a Trooper play: the line after it, the limit, the price of a
 *     caught sheep after it, and whether it ends the hand),
 *     grab: null | { drinking, handEndsIfLeft } (the winner's grab step, if this card wins) }
 */
export function previewCard(state, card) {
  const seat = state.toAct;
  if (seat === null || state.phase !== 'play') return null;
  const action = { type: 'play', card };
  if (getActionBlockReason(state, action) !== null) return null;
  const sim = clone(state);
  const events = applyAction(sim, action);
  const played = events.find((e) => e.type === 'card-played');
  const trickN = state.trick ? state.trick.n : state.trickNo + 1;
  const won = events.find((e) => e.type === 'trick-won' && e.handNo === state.handNo && e.trickNo === trickN);
  const base = { seat, card, trump: !!played.trump, wins: false, final: !!won, remaining: 0, winnerSeat: null, winnerCard: null, jumbucks: 0, grab: null };
  if (won) {
    Object.assign(base, { wins: won.winner === seat, winnerSeat: won.winner, winnerCard: won.card, jumbucks: won.jumbucks });
    const ge = events.find((e) => e.type === 'grab-offered' && e.handNo === state.handNo && e.trickNo === trickN);
    if (ge && ge.seat === seat && base.wins) base.grab = { drinking: ge.drinking || [], handEndsIfLeft: ge.handEndsIfLeft };
  } else {
    const win = trickWinner(sim.trick.plays, sim.trick.ledSuit);
    base.remaining = sim.trick.seats.length - sim.trick.plays.length;
    if (win) Object.assign(base, { wins: win.seat === seat, winnerSeat: win.seat, winnerCard: win.card });
  }
  if (isTrooper(card)) {
    const ended = events.some((e) => e.type === 'hand-ended' && e.endReason === 'troopers');
    return {
      ...base, kind: 'trooper', wins: false, line: played.line, limit: state.params.troopers,
      price: penaltyPerSheep(state.rules, played.line, null), thirdEnds: ended || (!events.some((e) => e.type === 'hand-ended') && handEndReason(sim) === 'troopers'),
    };
  }
  return { ...base, kind: !won && played.setsSuit ? 'lead' : 'follow' };
}

/**
 * The outcome of a grab-step option, from the deciding seat's point of view.
 * @param {object} state  phase 'grab'
 * @param {{type: string, card?: string}} action  grab / leave / keep / return
 * @returns {null | { type, card, ends, endPrice, caughtOwn, price }}
 *   ends: the hand ends straight away; caughtOwn: this seat's sheep that would be caught; price: a caught sheep's cost now.
 */
export function previewGrab(state, action) {
  if (state.phase !== 'grab' || state.toAct === null) return null;
  if (getActionBlockReason(state, action) !== null) return null;
  const seat = state.toAct;
  const sim = clone(state);
  const events = applyAction(sim, action);
  const ended = events.find((e) => e.type === 'hand-ended');
  const price = penaltyPerSheep(state.rules, state.line.length, null);
  return {
    type: action.type, card: action.card || null, ends: !!ended,
    endPrice: ended ? ended.penaltyPerSheep : price,
    caughtOwn: ended ? [...ended.caughtCards[seat]] : [], price,
  };
}
