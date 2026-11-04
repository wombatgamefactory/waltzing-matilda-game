// archetypes.js - the simulator-only reference bots (offered: false, never in the UI menus).
// They are the Python SmartBot with a different grab or trooper mode, through the same decision
// functions as Medium (smart.js), so each differs from Medium in exactly one habit:
//
//   always-grab  grabs every sheep on offer (Python SmartBot('always')); Troopers as Medium.
//   never-grab   never grabs (Python SmartBot('never')); Troopers as Medium.
//   naive        grabs everything and plays a Trooper at the first chance (Python SmartBot('always', 'early')).
//
// Under the hidden tucker bag (V7) "grab" means keep the Jumbuck looked at and "never" means return it.

import { chooseSmartFromView } from './smart.js';

const MODES = {
  'always-grab': Object.freeze({ grab: 'always', trooper: 'smart' }),
  'never-grab': Object.freeze({ grab: 'never', trooper: 'smart' }),
  naive: Object.freeze({ grab: 'always', trooper: 'early' }),
};

function archetype(id, label) {
  return { id, label, offered: false, chooseAction: (view, rng) => chooseSmartFromView(MODES[id], view, rng) };
}

export const alwaysGrabBot = archetype('always-grab', 'Always grab');
export const neverGrabBot = archetype('never-grab', 'Never grab');
export const naiveBot = archetype('naive', 'Naive');
