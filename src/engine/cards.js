// cards.js - card ids, the deck, sorting and display names.
//
// A card id is a string `<suit>-<number>` (R1.1, R1.3, R1.8):
//   camp cards  'yellow-1' ... 'blue-10'   (suits yellow, green, red, blue; 1 low .. 10 high)
//   Jumbucks    'jumbuck-1' ... 'jumbuck-12' (the trump suit)
// 52 cards in all. THE 1 OF EACH CAMP SUIT IS A TROOPER (R1.8): 'yellow-1', 'green-1', 'red-1', 'blue-1' and
// nothing else. A Trooper is at once a camp card and a Trooper. 'jumbuck-1' is NOT a Trooper and 'yellow-10'
// is NOT a Trooper: isTrooper parses the id, it never uses startsWith / endsWith on the text.
// Face assets: assets/cards/card-<id>.webp, except that a Trooper uses its own art, card-<suit>-1-trooper-v2
// (cardFace(); the single place that names those files).

import { SUITS, SUIT_ORDER, SUIT_NAMES, JUMBUCK, CONSTANTS } from './rules.js';

export function cardSuit(card) {
  return card.slice(0, card.indexOf('-'));
}

/** The card's number: camp 1..10 (a Trooper is rank 1, R1.4), Jumbuck 1..12. Never null. */
export function cardValue(card) {
  return Number(card.slice(card.indexOf('-') + 1));
}

export function makeCard(suit, number) {
  return `${suit}-${number}`;
}

export const isJumbuck = (card) => card.startsWith('jumbuck-');
// The 40 camp ids, for a fast and exact membership test (a malformed id such as 'trooper-1' is not camp).
const CAMP_IDS = new Set(SUITS.flatMap((s) => Array.from({ length: CONSTANTS.CAMP_MAX }, (_, i) => `${s}-${i + 1}`)));
export const isCamp = (card) => CAMP_IDS.has(card);
/** R1.8: a camp card of value 1 (and only that): isTrooper('red-1'); not 'jumbuck-1', 'yellow-10' or 'trooper-1'. */
export const isTrooper = (card) => CAMP_IDS.has(card) && cardValue(card) === CONSTANTS.TROOPER_VALUE;

/** True if `card` is a well-formed id of the full 52-card deck. */
export function isCard(card) {
  if (typeof card !== 'string' || !/^[a-z]+-\d{1,2}$/.test(card)) return false;
  const s = cardSuit(card);
  const k = Number(card.slice(card.indexOf('-') + 1));
  if (SUITS.includes(s)) return k >= CONSTANTS.CAMP_MIN && k <= CONSTANTS.CAMP_MAX;
  if (s === JUMBUCK) return k >= 1 && k <= CONSTANTS.JUMBUCK_MAX;
  return false;
}

/** The 40 camp cards in suit order (R1.3) then number. */
export function campDeck() {
  const deck = [];
  for (const s of SUITS) for (let r = CONSTANTS.CAMP_MIN; r <= CONSTANTS.CAMP_MAX; r++) deck.push(makeCard(s, r));
  return deck;
}

/** Jumbucks 1..count (RV3.2: the lowest are kept when fewer are used). */
export function jumbuckDeck(count = CONSTANTS.JUMBUCK_MAX) {
  return Array.from({ length: count }, (_, i) => makeCard(JUMBUCK, i + 1));
}

/** All 52 cards (R1.1), in display order. */
export function fullDeck() {
  return [...campDeck(), ...jumbuckDeck()];
}

/** Sort key (R1.3): Yellow, Green, Red, Blue, Jumbuck; ascending within each (a 1 is the lowest of its suit). */
export function compareCards(a, b) {
  const ds = SUIT_ORDER.indexOf(cardSuit(a)) - SUIT_ORDER.indexOf(cardSuit(b));
  if (ds !== 0) return ds;
  return Number(a.slice(a.indexOf('-') + 1)) - Number(b.slice(b.indexOf('-') + 1));
}

export function sortCards(cards) {
  return [...cards].sort(compareCards);
}

/** 'yellow-7' -> 'Yellow 7', 'jumbuck-4' -> 'Jumbuck 4', 'red-1' -> 'Red 1' (a Trooper, spec section 24 point 1). */
export function cardName(card) {
  return `${SUIT_NAMES[cardSuit(card)]} ${cardValue(card)}`;
}

/** ['red-3', 'red-7'] -> 'Red 3 and Red 7'; three or more use commas. */
export function listCardNames(cards) {
  const names = cards.map(cardName);
  if (names.length <= 1) return names.join('');
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/** The face asset id of a card: 'card-yellow-7', 'card-jumbuck-12'; a Trooper: 'card-red-1-trooper-v2'. */
export function cardFace(card) {
  return isTrooper(card) ? `card-${card}-trooper-v2` : `card-${card}`;
}
