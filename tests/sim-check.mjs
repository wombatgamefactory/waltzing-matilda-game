// sim-check.mjs - the simulator is deterministic and its records are consistent (a few seconds).
// Same seed twice gives identical JSON (also across worker threads); every game plays n hands and the records agree
// with the engine's own totals and winners; bad arguments are refused; --const is restored after a run; a few sanity
// reference numbers (4p Medium: about 8.5 tricks per hand, third Trooper ends about 37% of hands);
// the report and the cross-check run.
// Semantics: PERMANENTLY GREEN. Exit 1 on any failure.

import { writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs, runSim, runSimThreaded } from './sim.mjs';
import { report, crossCheck, winnersOf } from './sim-report.mjs';
import { CONSTANTS } from '../src/engine/index.js';
import { suite } from './lib.mjs';

const { check, done } = suite('sim-check');
const run = (argv) => runSim(parseArgs(argv));
const mean = (xs) => xs.reduce((s, x) => s + x, 0) / xs.length;

// ---- determinism, termination, consistency ----
for (const argv of [
  ['--players=2', '--seats=easy', '--games=60', '--seed=7'],
  ['--players=3', '--seats=medium,naive,easy', '--games=60', '--seed=7', '--jitter=10'],
  ['--players=4', '--seats=medium,always-grab,never-grab,trooper-early', '--games=60', '--seed=9', '--variant.PENALTY=flat-2', '--variant.BANK=2'],
  ['--players=5', '--seats=medium', '--games=40', '--seed=3', '--variant.HAND_END=all-clear', '--variant.THIRD_TWIST=hidden'],
  ['--players=2', '--seats=medium,trooper-never', '--games=40', '--seed=5', '--variant.JUMBUCKS=6', '--variant.PENALTY=third-4'],
  ['--players=3', '--seats=hard:2,medium,easy', '--games=6', '--seed=4'],
]) {
  const a = JSON.stringify(run(argv));
  const b = JSON.stringify(run(argv));
  const tag = argv.slice(0, 3).join(' ');
  check(`same seed, same JSON (${tag})`, a === b);
  const games = JSON.parse(a);
  const n = parseArgs(argv).players;
  check(`${tag}: one hand per player`, games.every((g) => g.h.length === n));
  check(`${tag}: hand scores add up to the totals`, games.every((g) => g.tot.every((t, s) => g.h.reduce((x, h) => x + h.s[s], 0) === t)));
  check(`${tag}: a hand score is tricks + banked - caught x price`, games.every((g) => g.h.every((h) => h.s.every((sc, s) => sc === h.tw[s] + h.bk[s] * (argv.includes('--variant.BANK=2') ? 2 : 1) - h.ct[s] * h.pen))));
  check(`${tag}: tricks won add up to the tricks with a winner`, games.every((g) => g.h.every((h) => h.tw.reduce((x, y) => x + y, 0) === h.tp)));
  check(`${tag}: sheep caught over the game match the hands`, games.every((g) => g.ca.every((c, s) => g.h.reduce((x, h) => x + h.ct[s], 0) === c)));
  check(`${tag}: the winners are the top total, then the best last-hand score, and the report agrees`, games.every((g) => {
    const w = winnersOf(g);
    return JSON.stringify(w.withTb) === JSON.stringify(g.win) && JSON.stringify(w.tied) === JSON.stringify(g.tied) && g.tb === (g.win.length < g.tied.length);
  }));
  check(`${tag}: a hand ends on the third Trooper or a player running out`, games.every((g) => g.h.every((h) => (h.e === 't' ? h.ln === 3 : true) && h.pen >= 1)));
}
check('different seeds differ', JSON.stringify(run(['--games=30', '--seed=1', '--seats=easy'])) !== JSON.stringify(run(['--games=30', '--seed=2', '--seats=easy'])));
{
  const a = parseArgs(['--players=4', '--seats=medium,easy,easy,easy', '--games=24', '--seed=5']);
  const serial = JSON.stringify(runSim(a));
  const threaded = JSON.stringify((await runSimThreaded({ ...a, threads: 3 })).games);
  check('worker threads give the same games as one thread', serial === threaded);
  const rot = runSim(a);
  check('seat rotation moves the bot list', rot[0].lv[0] === 'medium' && rot[1].lv[3] === 'medium' && rot[1].lv[0] === 'easy');
  const fixed = runSim({ ...a, rotate: false });
  check('--rotate=0 keeps the seats as listed', fixed.every((g) => g.lv[0] === 'medium' && g.lv[1] === 'easy'));
}
{
  const before = JSON.stringify(CONSTANTS);
  const a = parseArgs(['--players=4', '--seats=medium', '--games=10', '--seed=1', '--const.FLAT_PENALTY=3', '--variant.PENALTY=flat-2']);
  const g = runSim(a);
  check('--const changes the rules for the run (flat-2 priced at 3)', g.every((x) => x.h.every((h) => h.pen === 3)));
  check('--const is restored after the run', JSON.stringify(CONSTANTS) === before);
}

// ---- refusals ----
{
  let threw = 0;
  const bad = [['--variant.NOPE=1'], ['--variant.PENALTY=9'], ['--seats=genius'], ['--players=6'], ['--players=1'], ['--players=4', '--seats=easy,easy'], ['--const.NOPE=1'], ['--players=4', '--variant.JUMBUCKS=6']];
  for (const b of bad) {
    try { parseArgs(b); } catch { threw++; }
  }
  check('bad variants, bots, counts and constants are refused', threw === bad.length, `${threw}/${bad.length}`);
}

// ---- sanity numbers (reference simulation, all-smart 4p: 8.5 tricks, 37% ended by the third Trooper, 53% of hands catch someone) ----
{
  const games = run(['--players=4', '--seats=medium', '--games=300', '--seed=1']);
  const hands = games.flatMap((g) => g.h);
  const tp = mean(hands.map((h) => h.tp));
  const ends = mean(hands.map((h) => (h.e === 't' ? 1 : 0)));
  const caught = mean(hands.map((h) => (h.ct.some((c) => c > 0) ? 1 : 0)));
  check('4p medium: 7.8 to 9.2 tricks per hand', tp > 7.8 && tp < 9.2, tp.toFixed(2));
  check('4p medium: the third Trooper ends 30% to 45% of hands', ends > 0.3 && ends < 0.45, ends.toFixed(3));
  check('4p medium: someone is caught in 45% to 62% of hands', caught > 0.45 && caught < 0.62, caught.toFixed(3));
}

// ---- the report and the cross-check ----
{
  const dir = mkdtempSync(join(tmpdir(), 'sim-check-'));
  try {
    const f = join(dir, 'a.json');
    const a = parseArgs(['--players=3', '--seats=medium,naive,easy', '--games=40', '--seed=1']);
    writeFileSync(f, JSON.stringify({ meta: { players: 3, seats: a.seats, rotate: true, jitter: 0, variants: {}, consts: {}, rules: a.rules }, games: runSim(a) }));
    const text = report([f]);
    check('report prints the summary and the bot table', /tie for 1st/.test(text) && /Win % by bot/.test(text) && /still shared/.test(text));
    const x = crossCheck(f, f);
    check('cross-check of a file against itself shows no difference', /within CI/.test(x) && !/DIFFERS/.test(x));
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

done();
