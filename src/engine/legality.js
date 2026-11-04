// legality.js - legal actions, block reasons and the trick-winner rule.
//
// ONE implementation of "which cards may this seat play": playableCards(). It reads only the
// actor's own hand, the current trick's led suit and the rules, so getValidActions (full state)
// and legalActionsFromView (a bot's view, view.js) both call it and cannot disagree.
// applyAction refuses through getActionBlockReason, which asks the same function.
//
// Actions (the acting seat is always state.toAct; actions carry no seat):
//   { type: 'play', card }    phase 'play': a card to the trick (R4)
//   { type: 'grab', card }    phase 'grab': take that face-up drinking jumbuck (R6.3, RV4)
//   { type: 'leave' }         phase 'grab': leave it (them) drinking
//   { type: 'keep' }          phase 'grab' under V7 hidden: keep the Jumbuck you looked at (RV7.2)
//   { type: 'return' }        phase 'grab' under V7 hidden: slide it under the pile
//
// The three Troopers are identical (R1.5): getValidActions offers ONE Trooper action (the
// lowest-numbered Trooper in hand), but applyAction accepts any Trooper the seat holds.

import { SUIT_NAMES, JUMBUCK } from './rules.js';
import { cardSuit, cardValue, cardName, listCardNames, isJumbuck, isTrooper, isCamp } from './cards.js';

/**
 * Every card of `hand` that may be played now (R4.1-R4.9, RV5), Troopers NOT merged.
 * @param {string[]} hand
 * @param {string|null} ledSuit   the led suit ('yellow' ... 'blue' | 'jumbuck'), or null in a lead position (R4.1)
 * @param {string} [trooperPlay]  V5 TROOPER_PLAY: 'any' | 'void'
 */
export function playableCards(hand, ledSuit, trooperPlay = 'any') {
  if (ledSuit === null) {
    const camp = hand.filter(isCamp);
    if (camp.length) return camp; // R4.2: lead a camp card (R4.5 for later lead positions)
    const jumb = hand.filter(isJumbuck);
    if (jumb.length) return jumb; // R4.3: no camp card -> a Jumbuck must be led
    return [...hand]; // only Troopers (R4.4)
  }
  const follow = hand.filter((c) => cardSuit(c) === ledSuit);
  if (follow.length) {
    if (trooperPlay === 'void') return follow; // RV5.2
    return [...follow, ...hand.filter(isTrooper)]; // R4.6, R4.8: follow or a Trooper
  }
  return [...hand]; // R4.9: void, anything
}

/** playableCards with the identical Troopers merged into one (the lowest id held). */
export function legalCards(hand, ledSuit, trooperPlay = 'any') {
  const cards = playableCards(hand, ledSuit, trooperPlay);
  const out = [];
  let trooper = false;
  for (const c of cards) {
    if (isTrooper(c)) { if (trooper) continue; trooper = true; }
    out.push(c);
  }
  return out;
}

/**
 * The winner of a (possibly partial) trick (R4.11-R4.14): the highest Jumbuck, else the highest
 * card of the led suit; Troopers are ignored. Null when no non-Trooper card was played.
 * @param {{seat:number, card:string}[]} plays in play order
 * @param {string|null} ledSuit
 * @returns {{ index:number, seat:number, card:string, byJumbuck:boolean } | null}
 */
export function trickWinner(plays, ledSuit) {
  let best = -1;
  let bestKey = -1;
  plays.forEach((p, i) => {
    if (isTrooper(p.card)) return;
    let key;
    if (isJumbuck(p.card)) key = 100 + cardValue(p.card); // R4.11: any Jumbuck beats any camp card
    else if (cardSuit(p.card) === ledSuit) key = cardValue(p.card);
    else return;
    if (key > bestKey) { bestKey = key; best = i; }
  });
  if (best < 0) return null;
  return { index: best, seat: plays[best].seat, card: plays[best].card, byJumbuck: isJumbuck(plays[best].card) };
}

/** The grab-step actions for a seat that won a trick (R6.5, RV4.2, RV7.2). */
function grabActions(drinking, hidden) {
  if (hidden) return [{ type: 'keep' }, { type: 'return' }];
  return [...drinking.map((card) => ({ type: 'grab', card })), { type: 'leave' }];
}

/**
 * The legal actions of the seat to act in a state-like object (state or view).
 * @param {string} phase 'play' | 'grab' | 'over'
 * @param {string[]} hand  the actor's hand
 * @param {object|null} trick
 * @param {object} rules
 * @param {string[]} drinking  the face-up Jumbucks
 */
function actionsFor(phase, hand, trick, rules, drinking) {
  if (phase === 'play') return legalCards(hand, trick ? trick.ledSuit : null, rules.TROOPER_PLAY).map((card) => ({ type: 'play', card }));
  if (phase === 'grab') return grabActions(drinking, rules.THIRD_TWIST === 'hidden');
  return [];
}

/** Every legal action for state.toAct; empty when nobody may act (R18.1). Complete and sound. */
export function getValidActions(state) {
  if (state.toAct === null || state.phase === 'over') return [];
  return actionsFor(state.phase, state.hands[state.toAct], state.trick, state.rules, state.drinking);
}

/** Internal: shared with view.js. */
export { actionsFor as legalActionsFor };

/**
 * Why `seat` may not play `card` now, as a sentence addressed to that player, or null if it is
 * legal. For UI tooltips; checks in rule-book order.
 */
export function getPlayBlockReason(state, seat, card) {
  if (state.phase === 'over') return 'The game is over.';
  if (seat !== state.toAct) return 'It is not your turn.';
  if (state.phase === 'grab') return 'You won the trick: first decide about the drinking jumbuck.';
  const hand = state.hands[seat];
  if (!hand.includes(card)) return `You do not hold ${typeof card === 'string' && card.includes('-') ? cardName(card) : JSON.stringify(card)}.`;
  const led = state.trick ? state.trick.ledSuit : null;
  const ok = playableCards(hand, led, state.rules.TROOPER_PLAY);
  if (ok.includes(card)) return null;
  if (led === null) {
    if (hand.some(isCamp)) return 'Lead a camp card: you may lead a Jumbuck or a Trooper only if that is all you hold.'; // R4.2
    return 'With no camp card left you must lead a Jumbuck; a Trooper may be led only from a hand of Troopers.'; // R4.3
  }
  const follow = hand.filter((c) => cardSuit(c) === led);
  const what = led === JUMBUCK ? 'Jumbucks were led' : `${SUIT_NAMES[led]} was led`;
  if (isTrooper(card)) return `${what} and you can follow: under the playtest rule a Trooper may be played only when you cannot follow.`; // RV5.2
  const orTrooper = state.rules.TROOPER_PLAY === 'any' && hand.some(isTrooper) ? ' (or play a Trooper)' : '';
  return `You must follow suit: ${what}, and you hold ${listCardNames(follow)}${orTrooper}.`; // R4.6
}

/** Why an action object is refused, or null. */
export function getActionBlockReason(state, action) {
  const types = ['play', 'grab', 'leave', 'keep', 'return'];
  if (!action || !types.includes(action.type) || ((action.type === 'play' || action.type === 'grab') && typeof action.card !== 'string')) {
    return `Unknown action ${JSON.stringify(action)}; actions are { type: 'play' | 'grab', card }, { type: 'leave' }, { type: 'keep' } or { type: 'return' }.`;
  }
  if (state.phase === 'over' || state.toAct === null) return 'The game is over.';
  if (state.phase === 'play') {
    if (action.type !== 'play') return 'There is no jumbuck to grab now: play a card to the trick.';
    return getPlayBlockReason(state, state.toAct, action.card);
  }
  // phase 'grab'
  const hidden = state.rules.THIRD_TWIST === 'hidden';
  if (action.type === 'play') return 'You won the trick: first decide about the drinking jumbuck.';
  if (hidden) {
    if (action.type !== 'keep' && action.type !== 'return') return 'Under the hidden tucker bag you keep or return the Jumbuck you looked at.';
    return null;
  }
  if (action.type === 'keep' || action.type === 'return') return 'Grab a drinking jumbuck or leave it.';
  if (action.type === 'grab' && !state.drinking.includes(action.card)) return `${cardName(action.card)} is not drinking at the Billabong.`;
  return null;
}
