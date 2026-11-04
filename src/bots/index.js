// index.js - the bot registry, by level name.
//
// A bot is { id, label, chooseAction(view, rng) -> action, offered? }.
//   - `view` is viewFor(state, seat): never the full state (R18.3).
//   - `rng` is the bot's own RNG object; the driver derives it (deriveSeed(seed, 'bot', seat)).
//   - It must return one of legalActionsFromView(view): a { type: 'play', card } in a trick,
//     or in the grab step { type: 'grab', card } / { type: 'leave' } (V7 hidden: { type: 'keep' }
//     / { type: 'return' }). It may keep no memory between calls except caches that do not
//     change its answers.
//   - `offered: false` keeps a bot out of the UI's seat menus (simulator archetypes).
//
// Levels: 'easy' (random.js), 'medium' (smart.js, port of the Python SmartBot), 'hard' (hard.js,
// determinised Monte Carlo with Medium rollouts) and the simulator-only archetypes 'always-grab',
// 'never-grab' and 'naive' (archetypes.js, offered: false; import them with getBot(id) or list them
// with botLevels()).

import { randomBot } from './random.js';
import { smartBot } from './smart.js';
import { hardBot } from './hard.js';
import { alwaysGrabBot, neverGrabBot, naiveBot } from './archetypes.js';

const REGISTRY = new Map();

export function registerBot(bot) {
  if (!bot || typeof bot.id !== 'string' || typeof bot.chooseAction !== 'function') {
    throw new Error('A bot needs an id and a chooseAction(view, rng) function');
  }
  REGISTRY.set(bot.id, bot);
}

export function getBot(level) {
  const bot = REGISTRY.get(level);
  if (!bot) throw new Error(`Unknown bot level "${level}". Known: ${[...REGISTRY.keys()].join(', ')}`);
  return bot;
}

/** Every registered bot as { id, label, offered }. UI menus show those with offered !== false. */
export function botLevels() {
  return [...REGISTRY.values()].map((b) => ({ id: b.id, label: b.label, offered: b.offered !== false }));
}

registerBot(randomBot);
registerBot(smartBot);
registerBot(hardBot);
registerBot(alwaysGrabBot);
registerBot(neverGrabBot);
registerBot(naiveBot);
