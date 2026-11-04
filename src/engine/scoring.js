// scoring.js - hand scores (R8) and the game result: totals, ranking, tiebreak, shared wins (R9).
//
// Hand score (R8.1): tricks + sheepBanked x B - sheepCaught x P, where B is the BANK value
// (V2) and P the price of a caught sheep (R8.4 / V1, rules.js penaltyPerSheep).
// Tiebreak (R9.2, rules update 04/11/2026): of the players tied on the top total, the one with the MOST
// points in the last hand of the game wins; still tied = shared win (R9.3). The caught-sheep count is kept
// as information only; it decides nothing.

import { penaltyPerSheep } from './rules.js';
import { isJumbuck } from './cards.js';

/**
 * The reckoning of a hand that has just ended (R7.3, R8): per-seat breakdown.
 * @param {object} state  at the moment the hand ends (hands still in place)
 * @param {'troopers'|'out'} endReason
 */
export function reckonHand(state, endReason) {
  const n = state.n;
  const line = state.line.length;
  const P = penaltyPerSheep(state.rules, line, endReason);
  const B = state.params.bankValue;
  const caughtCards = state.hands.map((h) => h.filter(isJumbuck)); // R8.3
  const sheepCaught = caughtCards.map((c) => c.length);
  const scores = Array.from({ length: n }, (_, s) => state.tricksWon[s] + state.banked[s] * B - sheepCaught[s] * P);
  return { trooperLine: line, penaltyPerSheep: P, bankValue: B, caughtCards, sheepCaught, scores };
}

/**
 * The result of a finished game (also usable mid-game as a provisional standing).
 * @returns {{
 *   totals: number[], handScores: number[][], caught: number[], lastHand: number[],
 *   winners: number[], shared: boolean, tiebreakUsed: boolean, tiedOnTotal: number[],
 *   ranking: {seat:number, total:number, last:number, caught:number, rank:number}[],
 *   winningScore: number, margin: number, hands: number, tricks: number }}
 *   caught: Jumbucks each seat was caught holding over the game (information only; it decides nothing).
 *   lastHand: each seat's score in the last hand played (the tiebreak value, R9.2); zeros before any hand.
 *   winners: seats that win (more than one = shared win, R9.3).
 *   tiebreakUsed: the last-hand score separated players tied on the top total (R9.5).
 *   margin: top total minus the next-best total (0 on a tie).
 *   ranking: by total, then last-hand score, most first (R9.5); equal on both = equal rank.
 */
export function gameResult(state) {
  const n = state.n;
  const totals = [...state.totals];
  const caught = [...state.caught];
  const lastLog = state.handLog.length ? state.handLog[state.handLog.length - 1] : null;
  const lastHand = Array.from({ length: n }, (_, s) => (lastLog ? lastLog.scores[s] : 0));
  const top = Math.max(...totals);
  const tied = totals.map((t, s) => (t === top ? s : -1)).filter((s) => s >= 0);
  let winners = tied;
  if (tied.length > 1) {
    const most = Math.max(...tied.map((s) => lastHand[s])); // R9.2
    winners = tied.filter((s) => lastHand[s] === most); // R9.3: still tied -> shared
  }
  const better = (a, b) => totals[a] > totals[b] || (totals[a] === totals[b] && lastHand[a] > lastHand[b]);
  const seats = Array.from({ length: n }, (_, s) => s);
  const ranking = [...seats]
    .sort((a, b) => totals[b] - totals[a] || lastHand[b] - lastHand[a] || a - b)
    .map((s) => ({ seat: s, total: totals[s], last: lastHand[s], caught: caught[s], rank: 1 + seats.filter((o) => better(o, s)).length }));
  const sorted = [...totals].sort((a, b) => b - a);
  return {
    totals,
    handScores: state.handLog.map((h) => [...h.scores]),
    caught,
    lastHand,
    winners,
    shared: winners.length > 1,
    tiebreakUsed: winners.length < tied.length,
    tiedOnTotal: tied,
    ranking,
    winningScore: top,
    margin: n > 1 ? sorted[0] - sorted[1] : 0,
    hands: state.handLog.length,
    tricks: state.measures.tricks,
  };
}
