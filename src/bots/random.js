// random.js - Easy bot: a uniformly random legal action (a card, or the grab decision).
//
// Bot interface: chooseAction(view, rng) -> action. `view` is viewFor() output only;
// `rng` is the bot's own stream (rng.js). Pure: no clock, no global randomness, no I/O.
// The identical Troopers are one action (legality.js), so a hand with three Troopers is not
// three times as likely to play one.

import { legalActionsFromView, rngPick } from '../engine/index.js';

export const randomBot = {
  id: 'easy',
  label: 'Easy',
  chooseAction(view, rng) {
    return rngPick(rng, legalActionsFromView(view));
  },
};
