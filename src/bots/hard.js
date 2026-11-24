// hard.js - Hard bot: determinised Monte Carlo search with Medium rollouts. Level id 'hard'.
//
// At each real decision (a card to play, or the grab step):
//   1. Sample worlds consistent with what this seat can see: the cards it cannot place (the 1s among them: they
//      are camp cards, and at 2 and 3 players some are out of play) are dealt to the other hands honouring every
//      suit a seat has shown it lacks, and the Billabong's order is shuffled (engine determinise(); the Jumbucks
//      other seats hold are public, R17.3).
//   2. In EACH world, play every candidate action (a card, grab or leave), then finish the hand with
//      the Medium (smart.js) policy for EVERY seat, this seat included, using the real engine (applyAction), so
//      every variant is honoured: the Billabong, the grabs, the Troopers on the line and the reckoning are all played out.
//   3. Score a rollout by the final-score margin: my running total minus the best rival's running total when the
//      hand ends (the reckoning, with caught sheep and the penalty, is included). An action's score is the mean
//      over worlds. The same worlds are used for every candidate (common random numbers), so the comparison
//      between candidates is paired and much less noisy.
//   4. On the last hand of the game the end-of-game result (totals, then the last-hand tiebreak, then shared wins,
//      taken from the engine's gameResult) is a minor term:
//      HARD_WIN_BONUS for a sole win, half of it for a shared win, minus it for a loss.
//
// The bot sees only its view; the worlds are built from it. It draws from the rng it is given (so a game is
// reproducible from a seed) and never reads a clock: the cost per decision is bounded by a fixed budget of
// rollouts, not by time.

import { applyAction, determinise, legalActionsFromView } from '../engine/index.js';
import { SMART_MODES, smartActionFromState, chooseSmartFromView } from './smart.js';

// ---- tuning constants ------------------------------------------------------------------------------------
/** Worlds sampled per decision when there are few candidates (the nominal sample count). */
export const HARD_SAMPLES = 80;
/** Fewest worlds per decision, however many candidates there are. */
export const HARD_MIN_SAMPLES = 6;
/** Cap on rollouts per decision (worlds x candidates): keeps a decision under ~250 ms at 5 players in Node. */
export const HARD_MAX_ROLLOUTS = 640;
/** Margin points added to the score of the action Medium would choose (a prior that damps sampling noise). */
export const HARD_MEDIUM_PRIOR = 0.15;
/** Margin points for winning the whole game outright (half if shared, negative if lost); last hand only. */
export const HARD_WIN_BONUS = 0.25;

const copyMeasures = (m) => {
  const out = { ...m };
  for (const k of Object.keys(m)) if (Array.isArray(m[k])) out[k] = m[k].slice();
  return out;
};

/**
 * A copy of a determinised world that applyAction can mutate without touching the original (history shared).
 * The copy's game is cut to end with the current hand (params.handsPerGame = handNo + 1), so the engine scores
 * the hand and stops instead of dealing the next one (a rollout only needs this hand's reckoning).
 */
function cloneWorld(s) {
  const tricks = s.tricks.slice();
  if (tricks.length) tricks[tricks.length - 1] = { ...tricks[tricks.length - 1] }; // a grab decision writes into it
  return {
    ...s,
    rng: { s: s.rng.s },
    params: { ...s.params, handsPerGame: s.handNo + 1 },
    hands: s.hands.map((h) => h.slice()),
    pile: s.pile.slice(),
    drinking: s.drinking.slice(),
    line: s.line.slice(),
    won: s.won.map((w) => w.slice()),
    tricksWon: s.tricksWon.slice(),
    banked: s.banked.slice(),
    grabs: s.grabs.slice(),
    run: { ...s.run },
    trick: s.trick ? { ...s.trick, plays: s.trick.plays.slice() } : null,
    tricks,
    handLog: s.handLog.slice(),
    totals: s.totals.slice(),
    caught: s.caught.slice(),
    measures: copyMeasures(s.measures),
  };
}

/**
 * Plays the rest of the hand with the Medium policy for every seat; returns the margin of seat `me`.
 * `lastHand`: this is the real game's last hand, so the game result (the tiebreak) counts a little.
 */
function rollout(st, me, lastHand) {
  while (st.toAct !== null) applyAction(st, smartActionFromState(st, SMART_MODES), { silent: true });
  let best = -Infinity;
  for (let s = 0; s < st.n; s++) if (s !== me && st.totals[s] > best) best = st.totals[s];
  let value = st.totals[me] - best;
  if (lastHand && st.result) {
    // last hand of the game: the tiebreak (most points this hand) only matters when totals tie, so keep it a minor term
    const r = st.result;
    if (r.winners.includes(me)) value += r.winners.length === 1 ? HARD_WIN_BONUS : HARD_WIN_BONUS / 2;
    else value -= HARD_WIN_BONUS;
  }
  return value;
}

/** How many worlds to sample for this many candidate actions. */
export function samplesFor(candidates) {
  return Math.max(HARD_MIN_SAMPLES, Math.min(HARD_SAMPLES, Math.floor(HARD_MAX_ROLLOUTS / candidates)));
}

/** The view without the earlier hands' trick detail (the sampler clones it every world; scores are all a rollout needs). */
function lightView(view) {
  return { ...view, handLog: view.handLog.map((h) => ({ ...h, tricks: [], handsAtEnd: [] })) };
}

const sameAction = (a, b) => a.type === b.type && a.card === b.card;

/** The best action by mean margin; exposes the scores for tests and tuning. */
export function searchAction(view, rng, { samples = null, prior = HARD_MEDIUM_PRIOR } = {}) {
  const legal = legalActionsFromView(view);
  if (legal.length === 1) return { action: legal[0], scores: [0] };
  const me = view.seat;
  const nWorlds = samples === null ? samplesFor(legal.length) : samples;
  const sums = legal.map(() => 0);
  const light = lightView(view);
  const lastHand = view.handNo + 1 >= view.params.handsPerGame;
  for (let w = 0; w < nWorlds; w++) {
    const world = determinise(light, rng);
    for (let i = 0; i < legal.length; i++) {
      const st = cloneWorld(world);
      applyAction(st, legal[i], { silent: true });
      sums[i] += rollout(st, me, lastHand);
    }
  }
  const mediumChoice = chooseSmartFromView(SMART_MODES, view, { s: 1 });
  let bestIndex = 0;
  let bestScore = -Infinity;
  const scores = sums.map((sum, i) => sum / nWorlds + (sameAction(legal[i], mediumChoice) ? prior : 0));
  for (let i = 0; i < legal.length; i++) {
    if (scores[i] > bestScore) { bestScore = scores[i]; bestIndex = i; }
  }
  return { action: legal[bestIndex], scores };
}

export const hardBot = {
  id: 'hard',
  label: 'Hard',
  chooseAction(view, rng) {
    return searchAction(view, rng).action;
  },
};
