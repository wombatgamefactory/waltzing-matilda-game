// run-all.mjs - runs every Node suite in its own process; exits 1 if any fails.
// Suites that do not exist yet (added by later work) are skipped with a note.

import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// conformance.mjs is NOT in this list (retired 23/11/2026). It replays games recorded from
// the Python simulator under the OLD rules (three separate Trooper cards that can be played at any time); the deals in
// tests/fixtures/python-conformance.json contain `trooper-N` ids, which the engine now rejects, and the Python simulator has
// no mode for the 1s-are-Troopers rules, so it cannot be regenerated. The fixtures stay on file, unedited, as the record of
// the v1 rules. rules.mjs is the oracle now (one labelled test per edge case E01-E42 of the spec). The independent cross-check
// is kept outside this repo, because it needs the reference simulator.
// Likewise the Python decision match that bots.mjs used to run (section 3) is gone.
const SUITES = ['purity.mjs', 'rules.mjs', 'smoke.mjs', 'controller.mjs', 'bots.mjs', 'sim-check.mjs', 'ui-node.mjs', 'stats-node.mjs'];
let failed = 0;
let ran = 0;
for (const s of SUITES) {
  const path = fileURLToPath(new URL(`./${s}`, import.meta.url));
  if (!existsSync(path)) continue;
  ran++;
  const r = spawnSync(process.execPath, [path], { stdio: 'inherit' });
  if (r.status !== 0) { failed++; console.log(`!! ${s} FAILED`); }
}
console.log(failed ? `${failed} suite(s) failed` : `All ${ran} suites passed`);
process.exit(failed ? 1 : 0);
