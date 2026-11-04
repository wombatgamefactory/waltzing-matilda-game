// bots-lib.mjs - helpers shared by tests/bots.mjs and its worker threads (tests/bots-worker.mjs).

import {
  createGame, applyAction, viewFor, legalActionsFromView, getActionBlockReason, makeRng, deriveSeed, VARIANTS,
} from '../src/engine/index.js';
import { getBot } from '../src/bots/index.js';
import { searchAction } from '../src/bots/hard.js';

/** Hard at a small search budget, for the legality and variant sweeps (legality does not depend on the budget). */
export const FAST_HARD = { id: 'hard-fast', chooseAction: (view, rng) => searchAction(view, rng, { samples: 2 }).action };
/** Hard at a quarter-ish budget (24 worlds instead of up to 80), for the quick strength check (--full uses the real budget). */
export const HARD_QUICK_SAMPLES = 24;
export const QUICK_HARD = { id: 'hard-quick', chooseAction: (view, rng) => searchAction(view, rng, { samples: HARD_QUICK_SAMPLES }).action };
export const botOf = (level) => (level === 'hard-fast' ? FAST_HARD : level === 'hard-quick' ? QUICK_HARD : getBot(level));

const sameAction = (a, b) => a.type === b.type && a.card === b.card;

/** Plays one game; `levels[seat]` names each seat's bot. Returns counters and the final state. */
export function playGame({ levels, seed, rules = {}, firstDealer = null, checkView = true }) {
  const players = levels.length;
  const state = createGame({ seed, players, rules, firstDealer });
  const rngs = Array.from({ length: players }, (_, s) => makeRng(deriveSeed(seed, 'bot', s)));
  let refusals = 0; let illegal = 0; let mutated = 0; let actions = 0;
  while (state.toAct !== null && actions < 3000) {
    const seat = state.toAct;
    const view = viewFor(state, seat);
    const before = checkView ? JSON.stringify(view) : null;
    const act = botOf(levels[seat]).chooseAction(view, rngs[seat]);
    if (checkView && JSON.stringify(view) !== before) mutated++;
    if (!legalActionsFromView(view).some((a) => sameAction(a, act))) illegal++;
    if (getActionBlockReason(state, act) !== null) { refusals++; break; }
    applyAction(state, act, { silent: true });
    actions++;
  }
  return { state, refusals, illegal, mutated, actions, over: state.phase === 'over' && state.result !== null };
}

/**
 * The strong level sits in seat i mod n of game i; everyone else plays `opp`. Shared wins count 1/winners.
 * `games` games at each call; seeds come from (tag, n, i), so a run is reproducible and a longer run extends a shorter one.
 */
export function strengthRun({ strong, opp, n, games, tag, rules = {}, from = 0 }) {
  let credit = 0; let sharedGames = 0; let marginSum = 0;
  for (let i = from; i < from + games; i++) {
    const strongSeat = i % n;
    const r = playGame({ levels: Array.from({ length: n }, (_, s) => (s === strongSeat ? strong : opp)), seed: deriveSeed(tag, n, i), rules, checkView: false });
    const res = r.state.result;
    if (res.winners.includes(strongSeat)) credit += 1 / res.winners.length;
    if (res.shared) sharedGames++;
    marginSum += res.totals[strongSeat] - Math.max(...res.totals.filter((_, s) => s !== strongSeat));
  }
  return { n, games, credit, shared: sharedGames, marginSum };
}

/** Rate, base rate, z-score and mean margin from one or more strengthRun results. */
export function summarise(parts) {
  const n = parts[0].n;
  const games = parts.reduce((a, p) => a + p.games, 0);
  const credit = parts.reduce((a, p) => a + p.credit, 0);
  const rate = credit / games;
  const base = 1 / n;
  const z = (rate - base) / Math.sqrt((base * (1 - base)) / games);
  return { n, games, credit, rate, base, z, shared: parts.reduce((a, p) => a + p.shared, 0), margin: parts.reduce((a, p) => a + p.marginSum, 0) / games };
}

/** Seat levels for a table descriptor: { all: level } or { special: level, others: [levels cycled] } (the special seat rotates). */
export function tableLevels(spec, n, i) {
  if (spec.all) return Array(n).fill(spec.all);
  return Array.from({ length: n }, (_, s) => (s === i % n ? spec.special : spec.others[(s + i) % spec.others.length]));
}

/** Legality sweep: `gamesPerCount` games at each player count. Returns counters. */
export function legalitySweep({ spec, gamesPerCount, tag, counts = [2, 3, 4, 5], viewCheckEvery = 4 }) {
  const out = { games: 0, refusals: 0, illegal: 0, mutated: 0, unfinished: 0 };
  for (const n of counts) {
    for (let i = 0; i < gamesPerCount; i++) {
      const r = playGame({ levels: tableLevels(spec, n, i), seed: deriveSeed('legal', tag, n, i), checkView: i % viewCheckEvery === 0 });
      out.games++; out.refusals += r.refusals; out.illegal += r.illegal; out.mutated += r.mutated;
      if (!r.over) out.unfinished++;
    }
  }
  return out;
}

/** One rule set across player counts and tables (medium, the archetypes, one hard-fast seat, sometimes all hard-fast). */
export function variantSweep({ label, rules, onlyFor, rounds }) {
  const counts = onlyFor || [2, 3, 4, 5];
  const out = { games: 0, bad: 0, notes: [] };
  for (let i = 0; i < rounds; i++) {
    const n = counts[i % counts.length];
    const tables = [{ all: 'medium' }, { special: 'naive', others: ['always-grab', 'never-grab', 'medium'] }, { special: 'hard-fast', others: ['medium', 'easy'] }];
    if (i % 3 === 0) tables.push({ all: 'hard-fast' });
    for (const spec of tables) {
      const levels = tableLevels(spec, n, i);
      const r = playGame({ levels, seed: deriveSeed('var', label, i, levels.join()), rules });
      out.games++;
      if (!r.over || r.refusals || r.illegal || r.mutated) { out.bad++; if (out.notes.length < 3) out.notes.push(`${label} ${levels.join()}`); }
    }
  }
  return out;
}

export const rulesSets = () => {
  const sets = [];
  for (const def of VARIANTS) for (const value of def.values) if (value !== def.default) sets.push({ label: `${def.name}=${value}`, rules: { [def.name]: value }, onlyFor: def.onlyFor || null });
  sets.push(
    { label: 'flat-2+bank-2+void+all-clear', rules: { PENALTY: 'flat-2', BANK: '2', TROOPER_PLAY: 'void', HAND_END: 'all-clear' }, onlyFor: null },
    { label: 'third-4+drink-2', rules: { PENALTY: 'third-4', DRINKING: '2' }, onlyFor: null },
    { label: 'hidden+bank-2+all-clear', rules: { THIRD_TWIST: 'hidden', BANK: '2', HAND_END: 'all-clear' }, onlyFor: null },
    { label: 'hidden+jumb-6', rules: { THIRD_TWIST: 'hidden', JUMBUCKS: '6' }, onlyFor: [2] },
  );
  return sets;
};

export const JOBS = {
  legality: legalitySweep,
  variants: variantSweep,
  strength: strengthRun,
};
