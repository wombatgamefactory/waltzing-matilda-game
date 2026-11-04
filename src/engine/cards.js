// cards.js - card ids, the deck, sorting and display names.
//
// A card id is a string `<suit>-<number>` (R1.1, R1.3):
//   camp cards  'yellow-1' ... 'blue-10'   (suits yellow, green, red, blue; 1 low .. 10 high)
//   Jumbucks    'jumbuck-1' ... 'jumbuck-12' (the trump suit)
//   Troopers    'trooper-1' ... 'trooper-3'  (identical; the number exists only so every card is
//               one physical card for conservation, R1.5)
// Face assets: assets/cards/card-<id>.webp, except that every Trooper uses card-trooper.webp
// (cardFace()).

import { SUITS, SUIT_ORDER, SUIT_NAMES, JUMBUCK, TROOPER, CONSTANTS } from './rules.js';

export function cardSuit(card) {
  return card.slice(0, card.indexOf('-'));
}

/** The card's number: camp 1..10, Jumbuck 1..12; a Trooper has no rank (returns null, R1.4). */
export function cardValue(card) {
  if (cardSuit(card) === TROOPER) return null;
  return Number(card.slice(card.indexOf('-') + 1));
}

export function makeCard(suit, number) {
  return `${suit}-${number}`;
}

export const isJumbuck = (card) => card.startsWith('jumbuck-');
export const isTrooper = (card) => card.startsWith('trooper-');
export const isCamp = (card) => !isJumbuck(card) && !isTrooper(card);

/** True if `card` is a well-formed id of the full 55-card deck. */
export function isCard(card) {
  if (typeof card !== 'string' || !/^[a-z]+-\d{1,2}$/.test(card)) return false;
  const s = cardSuit(card);
  const k = Number(card.slice(card.indexOf('-') + 1));
  if (SUITS.includes(s)) return k >= CONSTANTS.CAMP_MIN && k <= CONSTANTS.CAMP_MAX;
  if (s === JUMBUCK) return k >= 1 && k <= CONSTANTS.JUMBUCK_MAX;
  if (s === TROOPER) return k >= 1 && k <= CONSTANTS.TROOPER_COUNT;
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

export function trooperDeck() {
  return Array.from({ length: CONSTANTS.TROOPER_COUNT }, (_, i) => makeCard(TROOPER, i + 1));
}

/** All 55 cards (R1.1), in display order. */
export function fullDeck() {
  return [...campDeck(), ...jumbuckDeck(), ...trooperDeck()];
}

/** Sort key (R1.3): Yellow, Green, Red, Blue, Jumbuck, Trooper; ascending within each. */
export function compareCards(a, b) {
  const ds = SUIT_ORDER.indexOf(cardSuit(a)) - SUIT_ORDER.indexOf(cardSuit(b));
  if (ds !== 0) return ds;
  return Number(a.slice(a.indexOf('-') + 1)) - Number(b.slice(b.indexOf('-') + 1));
}

export function sortCards(cards) {
  return [...cards].sort(compareCards);
}

/** 'yellow-7' -> 'Yellow 7', 'jumbuck-4' -> 'Jumbuck 4', 'trooper-2' -> 'a Trooper'. */
export function cardName(card) {
  if (isTrooper(card)) return 'a Trooper';
  return `${SUIT_NAMES[cardSuit(card)]} ${cardValue(card)}`;
}

/** ['red-3', 'red-7'] -> 'Red 3 and Red 7'; three or more use commas. */
export function listCardNames(cards) {
  const names = cards.map(cardName);
  if (names.length <= 1) return names.join('');
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/** The face asset id of a card: 'card-yellow-7', 'card-jumbuck-12', 'card-trooper'. */
export function cardFace(card) {
  return isTrooper(card) ? 'card-trooper' : `card-${card}`;
}
