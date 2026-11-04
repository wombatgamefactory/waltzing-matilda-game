// bots.mjs - the Easy / Medium / Hard bots and the three archetypes: legality, determinism, fidelity to the
// Python sim, variants, search sanity, timing and strength.
//
//  1. registry: easy, medium, hard offered; always-grab, never-grab, naive registered but not offered.
//  2. determinism: same view and rng -> same action; Hard advances the rng; Medium draws only in its one corner.
//  3. Python decision match: tests/fixtures/python-bot-decisions.json holds games played by the REAL Python
//     SmartBot (grab smart / always / never, trooper smart / early) and RandomBot (the generator script
//     is not part of this repo); the JS Medium and the
//     three archetypes must choose the recorded action at every decision. Sabotage checks show the fixture
//     separates the policies.
//  4. Medium behaviour on hand-built positions: D5 (trooper count at the start of the trick), void-to-shed,
//     trooper timing, the grab rule, the random corner, two drinking sheep, the hidden tucker bag.
//  5. Hard sanity: it leaves a sheep that would be caught at once, leaves its view alone, works on a deeply
//     frozen view, and its sample budget shrinks as candidates grow.
//  6. legality: 500 games at each of 2, 3, 4 and 5 players for every level but Hard (every seat the level);
//     Hard at 100 games per player count with a reduced search budget plus all-Hard games at the real budget
//     (--full: 500 per count at the real budget); every proposal is a legal action from the view, zero refusals,
//     the view is never mutated; every non-default variant value and some combinations play legally to the end.
//  7. strength: one Medium v Easy opponents and one Hard v Medium opponents, strong seat rotated, win rate (a
//     shared win counts 1/winners) against the 1/N base rate, with game counts and z-scores.
//  8. Hard timing at 5 players: median and p95 per decision (run alone, after the parallel jobs).
// Semantics: PERMANENTLY GREEN. Exit 1 on any failure.
//
// The long sweeps run in worker threads (tests/bots-worker.mjs, jobs in tests/bots-lib.mjs); results are
// deterministic because every game is seeded. Flags: --full runs the heavy versions (Hard at the real budget, more games; several minutes);
// --trace prints each worker job's time; --threads=N sets the worker-thread count (default min(8, cores - 1)).

import { readFileSync } from 'node:fs';
import { availableParallelism, cpus } from 'node:os';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';
import {
  createGame, applyAction, viewFor, legalActionsFromView, makeRng, deriveSeed, isTrooper,
} from '../src/engine/index.js';
import { getBot, botLevels } from '../src/bots/index.js';
import { searchAction, samplesFor, HARD_SAMPLES, HARD_MIN_SAMPLES, HARD_MAX_ROLLOUTS } from '../src/bots/hard.js';
import { wantsGrab, wantsTrooper, estimateOthersSheep } from '../src/bots/smart.js';
import { suite, position, play } from './lib.mjs';
import { playGame, rulesSets, summarise } from './bots-lib.mjs';

const { check, done } = suite('bots');
const FULL = process.argv.includes('--full');
const TRACE = process.argv.includes('--trace'); // print how long each worker-thread job took
const startedAt = Date.now(); // a test file may read the clock; src/ may not
const now = () => Number(process.hrtime.bigint()) / 1e6;

// ---------- the parallel jobs (started first, collected at the end) ----------
const WORKER_URL = new URL('./bots-worker.mjs', import.meta.url);
const THREADS_FLAG = process.argv.find((a) => a.startsWith('--threads='));
const CONCURRENCY = THREADS_FLAG ? Math.max(1, Number(THREADS_FLAG.slice(10))) : Math.max(1, Math.min(8, (typeof availableParallelism === 'function' ? availableParallelism() : cpus().length) - 1));
const queue = [];
let running = 0;
function job(name, args) {
  return new Promise((resolve, reject) => {
    queue.push({ name, args, resolve, reject });
    pump();
  });
}
function pump() {
  while (running < CONCURRENCY && queue.length) {
    const j = queue.shift();
    running++;
    const w = new Worker(WORKER_URL, { workerData: { job: j.name, args: j.args } });
    const t0 = Date.now();
    w.once('message', (m) => {
      if (TRACE) console.log(`  [job ${j.name} ${JSON.stringify(j.args).slice(0, 110)}: ${((Date.now() - t0) / 1000).toFixed(1)} s, started at ${((t0 - startedAt) / 1000).toFixed(1)} s]`);
      j.resolve(m);
    });
    w.once('error', (e) => { running--; j.reject(e); pump(); });
    w.once('exit', () => { running--; pump(); });
  }
}

const COUNTS = [2, 3, 4, 5];
const EASY_LEVELS = ['easy', 'medium', 'always-grab', 'never-grab', 'naive'];
// Hard v Medium games per player count, split into chunks so the worker threads share them. The quick run uses Hard
// at 24 worlds a decision; --full uses the real budget and 200 games per count.
const HARD_GAMES = FULL ? { 2: 200, 3: 200, 4: 200, 5: 200 } : { 2: 40, 3: 60, 4: 60, 5: 100 };
const HARD_Z = FULL ? 3 : 2; // the quick run is a regression check (one-sided p < 0.025); --full is the z >= 3 claim
const STRONG_HARD = FULL ? 'hard' : 'hard-quick';
const HARD_CHUNK = FULL ? 50 : 20;
const MED_GAMES = 600;
const chunks = (n) => {
  const out = [];
  for (let from = 0; from < HARD_GAMES[n]; from += HARD_CHUNK) out.push(job('strength', { strong: STRONG_HARD, opp: 'medium', n, games: HARD_CHUNK, from, tag: 'str-hm' }));
  return out;
};
const jobs = {
  strengthHard: COUNTS.map((n) => [n, Promise.all(chunks(n))]),
  legalHard: FULL
    ? COUNTS.map((n) => job('legality', { spec: { special: 'hard', others: ['medium', 'easy', 'naive'] }, gamesPerCount: 500, tag: 'hard-full', counts: [n] }))
    : [job('legality', { spec: { special: 'hard-fast', others: ['medium', 'easy', 'naive', 'never-grab'] }, gamesPerCount: 60, tag: 'hard-fast' })],
  legalHardAll: (FULL ? COUNTS : [2, 5]).map((n) => job('legality', { spec: { all: 'hard' }, gamesPerCount: FULL ? 6 : 1, tag: 'hard-all', viewCheckEvery: 1, counts: [n] })),
  legal: EASY_LEVELS.map((level) => [level, job('legality', { spec: { all: level }, gamesPerCount: 500, tag: level })]),
  strengthMedium: COUNTS.map((n) => [n, Promise.all([
    job('strength', { strong: 'easy', opp: 'easy', n, games: MED_GAMES, tag: 'str-ee' }),
    job('strength', { strong: 'medium', opp: 'easy', n, games: MED_GAMES, tag: 'str-me' }),
  ])]),
};
const ruleSets = rulesSets();
const variantJobs = ruleSets.map((rs) => job('variants', { label: rs.label, rules: rs.rules, onlyFor: rs.onlyFor, rounds: 8 }));

const stage = [];
const mark = (name) => stage.push(`${name} ${((Date.now() - startedAt) / 1000).toFixed(1)}`);

// ---------- 1. registry ----------
{
  const levels = botLevels();
  const byId = Object.fromEntries(levels.map((l) => [l.id, l]));
  check('registry has easy, medium, hard and the three archetypes', ['easy', 'medium', 'hard', 'always-grab', 'never-grab', 'naive'].every((x) => byId[x]), levels.map((l) => l.id).join(','));
  check('labels are Easy / Medium / Hard', byId.easy.label === 'Easy' && byId.medium.label === 'Medium' && byId.hard.label === 'Hard');
  check('easy, medium and hard are offered; the archetypes are not', byId.easy.offered && byId.medium.offered && byId.hard.offered && !byId['always-grab'].offered && !byId['never-grab'].offered && !byId.naive.offered);
  check('Hard exposes its sample budget as constants', Number.isInteger(HARD_SAMPLES) && HARD_SAMPLES >= HARD_MIN_SAMPLES && HARD_MAX_ROLLOUTS > 0, `${HARD_SAMPLES}/${HARD_MIN_SAMPLES}/${HARD_MAX_ROLLOUTS}`);
}

// ---------- 2. determinism and the rng ----------
{
  const g = createGame({ seed: 'bdet-view', players: 4 });
  for (const level of ['medium', 'always-grab', 'never-grab', 'naive', 'hard']) {
    const seat = g.toAct;
    const view = viewFor(g, seat);
    const x = getBot(level).chooseAction(view, { s: 77 });
    const y = getBot(level).chooseAction(JSON.parse(JSON.stringify(view)), { s: 77 });
    check(`same view and rng -> same action (${level})`, JSON.stringify(x) === JSON.stringify(y));
  }
  const view = viewFor(g, g.toAct);
  const r1 = { s: 5 };
  getBot('medium').chooseAction(view, r1);
  check('medium leaves the rng alone outside its one random corner', r1.s === 5);
  const r2 = { s: 5 };
  getBot('hard').chooseAction(view, r2);
  check('hard draws from the rng it is given', r2.s !== 5);
  const run = (seed) => JSON.stringify(playGame({ levels: ['hard-quick', 'medium', 'naive', 'easy'], seed }).state);
  check('same seed and levels -> identical game (hard at 24 worlds, medium, naive, easy)', run('bdet-game') === run('bdet-game'));
}

mark('determinism');
// ---------- 3. Python decision match ----------
{
  const fx = JSON.parse(readFileSync(fileURLToPath(new URL('./fixtures/python-bot-decisions.json', import.meta.url)), 'utf8'));
  const SUITNAME = { Y: 'yellow', G: 'green', R: 'red', B: 'blue', J: 'jumbuck', T: 'trooper' };
  const card = (code) => `${SUITNAME[code[0]]}-${code.slice(1)}`;
  const cards = (text) => (text ? text.split(' ').map(card) : []);
  const LEVEL = { smart: 'medium', always: 'always-grab', never: 'never-grab', naive: 'naive' };
  const sameAct = (a, b) => a.type === b.type && (a.card === b.card || (isTrooper(a.card || '') && isTrooper(b.card || '')));
  /** Replays every fixture game; `levelFor(kind)` names the JS bot compared with the Python kind (null = not compared). */
  const replay = (levelFor, limit = Infinity) => {
    const res = { games: 0, hands: 0, decisions: 0, mismatches: 0, corner: 0, misaligned: 0, scoreDiffs: 0, byKind: {}, first: [] };
    for (const set of fx.sets) {
      for (const [gi, g] of set.games.slice(0, limit).entries()) {
        const n = g.n;
        const state = createGame({ seed: 0, players: n, rules: set.rules, firstDealer: 0, deals: g.hands.map((h) => ({ hands: h.deal.map(cards), pile: cards(h.pile) })) });
        res.games++;
        for (const [hi, h] of g.hands.entries()) {
          res.hands++;
          for (const tok of h.ev ? h.ev.split(' ') : []) {
            const star = tok.endsWith('*');
            const [seatText, rest] = (star ? tok.slice(0, -1) : tok).split('.');
            const seat = Number(seatText);
            if (state.toAct !== seat || state.handNo !== hi) { res.misaligned++; if (res.first.length < 3) res.first.push(`misaligned ${set.name} #${gi} hand ${hi} ${tok}`); break; }
            let want;
            if (rest === '-') want = { type: 'leave' };
            else if (rest[0] === 'g') want = { type: 'grab', card: card(rest.slice(1)) };
            else want = { type: 'play', card: rest[0] === 'T' ? state.hands[seat].find(isTrooper) : card(rest) };
            const kind = g.kinds[seat];
            const level = levelFor(kind);
            if (level) {
              const view = viewFor(state, seat);
              const a = getBot(level).chooseAction(view, { s: 11 });
              res.decisions++;
              res.byKind[kind] = (res.byKind[kind] || 0) + 1;
              if (star) { // the Python's random.choice corner: only legality is checked
                res.corner++;
                if (!legalActionsFromView(view).some((x) => sameAct(x, a))) res.mismatches++;
              } else if (!sameAct(a, want)) {
                res.mismatches++;
                if (res.first.length < 3) res.first.push(`${set.name} #${gi} hand ${hi} ${kind} seat ${seat}: js ${JSON.stringify(a)} py ${tok}`);
              }
            }
            applyAction(state, want, { silent: true });
          }
          const rec = state.handLog[hi];
          if (!rec || rec.scores.join() !== h.scores.join()) { res.scoreDiffs++; if (res.first.length < 3) res.first.push(`hand scores differ ${set.name} #${gi} hand ${hi}`); }
        }
      }
    }
    return res;
  };
  const real = replay((kind) => LEVEL[kind] || null);
  check(`Medium and the archetypes choose the Python bot's action at all ${real.decisions} decisions (${real.games} games, ${real.hands} hands, ${fx.sets.length} rule sets)`,
    real.mismatches === 0 && real.decisions > 15000, `${real.mismatches} mismatches; ${real.first.join('; ')}`);
  check('every replayed hand lines up with the recording and scores exactly as the Python did', real.misaligned === 0 && real.scoreDiffs === 0, `${real.misaligned} misaligned, ${real.scoreDiffs} score differences`);
  check(`all four policies are exercised (${Object.entries(real.byKind).map(([k, v]) => `${k} ${v}`).join(', ')})`, ['smart', 'always', 'never', 'naive'].every((k) => (real.byKind[k] || 0) > 2000));
  console.log(`  decision match: ${real.decisions} decisions in ${real.games} games (${Object.entries(real.byKind).map(([k, v]) => `${k} ${v}`).join(', ')}), ${real.mismatches} mismatches, ${real.corner} in the random corner`);
  // sabotage: other policies must disagree somewhere, or the fixture could not tell the bots apart
  const crossed = replay((kind) => ({ smart: 'always-grab', always: 'never-grab', never: 'medium', naive: 'medium' }[kind] || null), 40);
  check('the fixture separates the policies (shifted bots disagree often)', crossed.mismatches > 500, `${crossed.mismatches} mismatches`);
  const easyVsPython = replay((kind) => (kind === 'smart' ? 'easy' : null), 40);
  check('the fixture catches a different bot (Easy v Python smart)', easyVsPython.mismatches > 300, `${easyVsPython.mismatches} mismatches`);
}

mark('python-match');
// ---------- 4. Medium behaviour on hand-built positions ----------
{
  const act = (level, state, rng = { s: 3 }) => getBot(level).chooseAction(viewFor(state, state.toAct), rng);
  // A void seat 3 with a losing Jumbuck and a camp card: Yellow led, seat 2 trumps with Jumbuck 12.
  const voidTable = (trooperInThisTrick) => {
    const s = position({
      players: 4,
      hands: [['yellow-9', 'yellow-1'], trooperInThisTrick ? ['trooper-1', 'yellow-2'] : ['yellow-3', 'yellow-2'], ['jumbuck-12', 'green-1'], ['blue-2', 'jumbuck-3']],
      line: trooperInThisTrick ? [] : ['trooper-1'],
      leader: 0,
    });
    play(s, 'yellow-9', trooperInThisTrick ? 'T' : 'yellow-3', 'jumbuck-12');
    return s;
  };
  {
    const early = voidTable(false);
    check('a Trooper came before the trick: a void seat sheds its losing Jumbuck (evidence)', early.toAct === 3 && act('medium', early).card === 'jumbuck-3');
    const same = voidTable(true);
    check('D5: a Trooper played in THIS trick does not count (the line at the start was 0): it discards a camp card instead', same.toAct === 3 && viewFor(same, 3).trooperLine === 1 && act('medium', same).card === 'blue-2');
  }
  {
    // The random corner: void, only a losing Jumbuck and Troopers it does not want, line 0 at the start of the trick.
    // Two identical Troopers: the pick must still be an action the engine offers (the lowest-numbered Trooper).
    const s = position({ players: 4, hands: [['yellow-9', 'yellow-1'], ['yellow-3', 'yellow-2'], ['jumbuck-12', 'green-1'], ['jumbuck-2', 'trooper-1', 'trooper-2']], leader: 0 });
    play(s, 'yellow-9', 'yellow-3', 'jumbuck-12');
    const picked = new Set();
    let drew = true;
    let legalAll = true;
    for (let i = 0; i < 60; i++) {
      const rng = { s: i + 1 };
      const view = viewFor(s, 3);
      const a = getBot('medium').chooseAction(view, rng);
      picked.add(a.card);
      if (rng.s === i + 1) drew = false;
      if (!legalActionsFromView(view).some((x) => x.type === a.type && x.card === a.card)) legalAll = false;
    }
    check('the random corner draws from the bot rng, always proposes an offered action, and both options turn up', s.toAct === 3 && drew && legalAll && picked.has('jumbuck-2') && picked.has('trooper-1') && picked.size === 2, [...picked].join());
  }
  {
    // Trooper timing, own hand clean and a rival holding a sheep: the third Trooper (the one that ends the hand) is wanted.
    check('wantsTrooper: the third only when my hand is clean and a rival holds a sheep', wantsTrooper('smart', 2, 3, 0, 1) && !wantsTrooper('smart', 2, 3, 1, 5) && !wantsTrooper('smart', 2, 3, 0, 0));
    check('wantsTrooper: earlier ones when rivals hold more sheep than me; early always; never never', wantsTrooper('smart', 0, 3, 0, 1) && !wantsTrooper('smart', 1, 3, 1, 1) && wantsTrooper('early', 0, 3, 5, 0) && !wantsTrooper('never', 2, 3, 0, 4));
    check('wantsGrab: smart grabs only when mine + troopers <= 1 and 3+ cards are left; always / never ignore both', wantsGrab('smart', 0, 1, 5) && wantsGrab('smart', 1, 0, 3) && !wantsGrab('smart', 1, 1, 5) && !wantsGrab('smart', 0, 0, 2) && wantsGrab('always', 4, 3, 1) && !wantsGrab('never', 0, 0, 9));
    // In a real position: seat 0 wins with a Trooper-free trick and holds no sheep, drinking jumbuck-1.
    const s = position({ players: 3, hands: [['yellow-9', 'red-2', 'red-3', 'blue-1'], ['yellow-1', 'green-2', 'green-3', 'blue-2'], ['yellow-2', 'green-4', 'green-5', 'blue-3']], leader: 0, drinking: ['jumbuck-1'] });
    play(s, 'yellow-9', 'yellow-1', 'yellow-2');
    check('grab step: Medium grabs with no sheep, no Troopers and cards to spare; never-grab leaves; always-grab grabs',
      s.phase === 'grab' && act('medium', s).type === 'grab' && act('never-grab', s).type === 'leave' && act('always-grab', s).type === 'grab');
    const t = position({ players: 3, hands: [['yellow-9', 'red-2', 'red-3', 'blue-1', 'jumbuck-5', 'jumbuck-6'], ['yellow-1', 'green-2', 'green-3', 'blue-2', 'jumbuck-8'], ['yellow-2', 'green-4', 'green-5', 'blue-3', 'jumbuck-7']], leader: 0, drinking: ['jumbuck-1'] });
    play(t, 'yellow-9', 'yellow-1', 'yellow-2');
    check('grab step: Medium leaves when it already holds two sheep; always-grab and naive still grab', t.phase === 'grab' && act('medium', t).type === 'leave' && act('always-grab', t).type === 'grab' && act('naive', t).type === 'grab');
    // Two drinking sheep (V4): the strongest trump is taken.
    const d = position({ players: 3, hands: [['yellow-9', 'red-2', 'red-3', 'blue-1'], ['yellow-1', 'green-2', 'green-3', 'blue-2'], ['yellow-2', 'green-4', 'green-5', 'blue-3']], leader: 0, rules: { DRINKING: '2' }, drinking: ['jumbuck-3', 'jumbuck-9'] });
    play(d, 'yellow-9', 'yellow-1', 'yellow-2');
    const da = act('medium', d);
    check('two drinking sheep (V4): Medium grabs the higher Jumbuck', d.phase === 'grab' && da.type === 'grab' && da.card === 'jumbuck-9', JSON.stringify(da));
  }
  {
    // Leading: no sheep and a 9 or better: lead it; with a sheep: the highest card of the shortest suit.
    const a = position({ players: 3, hands: [['yellow-9', 'yellow-2', 'red-3', 'red-4', 'blue-1'], ['green-1', 'green-2', 'green-3', 'blue-5', 'blue-6'], ['yellow-1', 'yellow-3', 'red-1', 'red-2', 'blue-7']], leader: 0 });
    check('leading with a 9: lead the 9', act('medium', a).card === 'yellow-9');
    const others = [['green-1', 'green-2', 'green-3', 'blue-5', 'blue-6'], ['yellow-1', 'yellow-3', 'red-1', 'red-2', 'blue-7']];
    const b = position({ players: 3, hands: [['yellow-1', 'yellow-2', 'yellow-7', 'red-3', 'red-4', 'blue-1', 'blue-2', 'blue-5'], ...others], leader: 0 });
    check('leading with nothing high and no sheep: the lowest card of the shortest suit', act('medium', b).card === 'red-3');
    const c = position({ players: 3, hands: [['yellow-1', 'yellow-2', 'yellow-7', 'red-3', 'red-4', 'blue-1', 'blue-2', 'blue-5', 'jumbuck-2'], ...others], leader: 0 });
    check('leading with a sheep: the highest card of the shortest suit (void it fast)', act('medium', c).card === 'red-4');
  }
  {
    // Hidden tucker bag (V7): the estimate of rival sheep comes from looks, and the bot answers keep / return.
    const g = createGame({ seed: 'hid', players: 3, rules: { THIRD_TWIST: 'hidden' }, firstDealer: 0 });
    let guard = 0;
    while (g.phase !== 'grab' && g.toAct !== null && guard++ < 200) applyAction(g, getBot('easy').chooseAction(viewFor(g, g.toAct), { s: guard }), { silent: true });
    const v = viewFor(g, g.toAct);
    const a = getBot('medium').chooseAction(v, { s: 1 });
    check('hidden tucker bag: Medium answers the look with keep or return', g.phase === 'grab' && (a.type === 'keep' || a.type === 'return'), JSON.stringify(a));
    check('hidden tucker bag: the rival-sheep estimate is a finite number from public looks', Number.isFinite(estimateOthersSheep(v)) && estimateOthersSheep(v) >= 0);
  }
}

mark('medium-positions');
// ---------- 5. Hard sanity ----------
{
  // The third Trooper has come and seat 0 wins the trick: a grabbed sheep is caught at the full price, so leave it.
  const state = position({
    players: 3,
    hands: [['yellow-9', 'yellow-5', 'red-1', 'blue-1'], ['yellow-3', 'trooper-3', 'red-2', 'blue-2'], ['yellow-4', 'green-1', 'green-2', 'blue-3']],
    line: ['trooper-1', 'trooper-2'],
    leader: 0,
    drinking: ['jumbuck-1'],
  });
  play(state, 'yellow-9', 'T', 'yellow-4');
  const view = viewFor(state, 0);
  const choice = searchAction(view, makeRng('sanity'), {}).action;
  check('Hard leaves the sheep when the hand is ending (a grab would be caught at price 3)', state.phase === 'grab' && choice.type === 'leave', JSON.stringify(choice));
  check('searching leaves the view untouched', JSON.stringify(view) === JSON.stringify(viewFor(state, 0)));

  // Only the view is read: a state whose hidden cards differ gives the same view, and that is all a bot receives.
  const g = createGame({ seed: 'blind', players: 4 });
  const h = JSON.parse(JSON.stringify(g));
  const other = (g.toAct + 1) % 4;
  h.hands[other] = [...h.hands[other]].reverse();
  h.out = [...h.out].reverse();
  check('a bot is given only viewFor(): hidden hands and the camp cards out do not appear in it', JSON.stringify(viewFor(g, g.toAct)) === JSON.stringify(viewFor(h, g.toAct)));
  const frozen = (o) => { Object.freeze(o); for (const v of Object.values(o)) if (v && typeof v === 'object' && !Object.isFrozen(v)) frozen(v); return o; };
  let threw = '';
  try {
    const fv = frozen(viewFor(g, g.toAct));
    for (const level of ['easy', 'medium', 'always-grab', 'never-grab', 'naive', 'hard']) getBot(level).chooseAction(fv, { s: 3 });
  } catch (e) { threw = e.message; }
  check('every bot works on a deeply frozen view (never writes to it)', threw === '', threw);
  check('samplesFor shrinks the world count as candidates grow, within bounds', samplesFor(2) === Math.min(HARD_SAMPLES, Math.floor(HARD_MAX_ROLLOUTS / 2)) && samplesFor(12) >= HARD_MIN_SAMPLES && samplesFor(12) <= HARD_SAMPLES && samplesFor(2) >= samplesFor(12));
}

// the Web Worker entry (src/ui/bot-worker.js) answers for every level, Hard included (a stand-in for the worker global)
{
  const sent = [];
  globalThis.self = { postMessage: (m) => sent.push(m) };
  await import('../src/ui/bot-worker.js');
  const g = createGame({ seed: 'worker-path', players: 5 });
  const view = viewFor(g, g.toAct);
  for (const [id, level] of [[1, 'medium'], [2, 'hard'], [3, 'naive']]) globalThis.self.onmessage({ data: { id, level, view, rng: { s: 99 } } });
  globalThis.self.onmessage({ data: { id: 4, level: 'no-such-level', view, rng: { s: 99 } } });
  const legalNow = legalActionsFromView(view);
  check('the worker entry answers medium, hard and naive with legal actions and an advanced or intact rng', sent.slice(0, 3).every((m) => m.action && legalNow.some((a) => a.type === m.action.type && a.card === m.action.card) && m.rng && Number.isInteger(m.rng.s)) && sent[1].rng.s !== 99, JSON.stringify(sent.slice(0, 3)));
  check('the worker entry reports an unknown level as an error, not a crash', sent[3] && typeof sent[3].error === 'string');
  delete globalThis.self;
}

mark('hard-sanity');
// ---------- 6 and 7: collect the parallel jobs ----------
{
  const t0 = Date.now();
  const sweepChecks = (label, r, perCount) => {
    check(`${label}: ${r.games} games (${perCount} per player count) finish`, r.unfinished === 0, `${r.unfinished} unfinished`);
    check(`${label}: every proposal is a legal action from the view`, r.illegal === 0, `${r.illegal} illegal`);
    check(`${label}: zero refused actions`, r.refusals === 0, `${r.refusals}`);
    check(`${label}: the view is never mutated`, r.mutated === 0, `${r.mutated}`);
  };
  for (const [level, p] of jobs.legal) sweepChecks(`${level} (all seats)`, await p, 500);
  {
    const parts = await Promise.all(jobs.legalHard);
    const sum = parts.reduce((a, r) => ({ games: a.games + r.games, refusals: a.refusals + r.refusals, illegal: a.illegal + r.illegal, mutated: a.mutated + r.mutated, unfinished: a.unfinished + r.unfinished }), { games: 0, refusals: 0, illegal: 0, mutated: 0, unfinished: 0 });
    sweepChecks(FULL ? 'hard (one seat, real budget)' : 'hard (one seat, reduced search budget)', sum, FULL ? 500 : 60);
  }
  {
    const parts = await Promise.all(jobs.legalHardAll);
    const sum = parts.reduce((a, r) => ({ games: a.games + r.games, refusals: a.refusals + r.refusals, illegal: a.illegal + r.illegal, mutated: a.mutated + r.mutated, unfinished: a.unfinished + r.unfinished }), { games: 0, refusals: 0, illegal: 0, mutated: 0, unfinished: 0 });
    sweepChecks(FULL ? 'hard (all seats, real budget)' : 'hard (all seats, real budget, 2p and 5p)', sum, FULL ? 6 : 1);
  }

  let games = 0; let bad = 0; const notes = [];
  for (const p of variantJobs) { const r = await p; games += r.games; bad += r.bad; notes.push(...r.notes); }
  check(`${games} games under ${ruleSets.length} rule sets (every non-default variant value plus combinations; Medium, the archetypes, Hard, Easy) play legally to the end`, bad === 0, `${bad} bad: ${notes.slice(0, 3).join('; ')}`);

  // strength
  const row = (label, r) => console.log(`  ${label.padEnd(22)} ${r.n}p  win ${(100 * r.rate).toFixed(1)}% (base ${(100 * r.base).toFixed(1)}%)  n=${String(r.games).padStart(4)}  z=${r.z.toFixed(1).padStart(5)}  margin over best rival ${r.margin >= 0 ? '+' : ''}${r.margin.toFixed(2)}`);
  console.log('  strength (strong seat rotated; win = 1/winners for a shared win; z vs the 1/N base rate):');
  for (const [n, p] of jobs.strengthMedium) {
    const [easy, med] = (await p).map((r) => summarise([r]));
    const hard = summarise(await jobs.strengthHard[n - 2][1]);
    row('Easy v Easy (control)', easy); row('Medium v Easy', med); row(FULL ? 'Hard v Medium' : 'Hard(24 worlds) v Medium', hard);
    check(`${n}p: Easy v Easy is at the base rate (|z| < 3.5)`, Math.abs(easy.z) < 3.5, `z=${easy.z.toFixed(2)}`);
    check(`${n}p: one Medium v Easy opponents wins clearly more than 1/${n} (z >= 3)`, med.z >= 3 && med.rate > easy.rate, `${(100 * med.rate).toFixed(1)}%, z=${med.z.toFixed(2)}`);
    check(`${n}p: one Hard v Medium opponents wins clearly more than 1/${n} (z >= ${HARD_Z})`, hard.z >= HARD_Z, `${(100 * hard.rate).toFixed(1)}%, z=${hard.z.toFixed(2)}`);
    check(`${n}p: ordering Easy < Medium < Hard (Easy at base, Medium above it, Hard above its share against Medium opponents)`, easy.rate < med.rate && hard.rate > hard.base, `easy ${easy.rate.toFixed(3)} medium ${med.rate.toFixed(3)} hard ${hard.rate.toFixed(3)}`);
  }
  console.log(`  [parallel jobs finished ${((Date.now() - t0) / 1000).toFixed(1)} s after the main-thread checks; ${CONCURRENCY} worker thread(s)]`);
}

mark('jobs');
// ---------- 8. Hard timing at 5 players (alone on the machine) ----------
{
  const times = [];
  for (let gi = 0; gi < (FULL ? 12 : 5); gi++) {
    const seed = deriveSeed('timing', gi);
    const state = createGame({ seed, players: 5 });
    const rngs = Array.from({ length: 5 }, (_, s) => makeRng(deriveSeed(seed, 'bot', s)));
    while (state.toAct !== null) {
      const seat = state.toAct;
      const view = viewFor(state, seat);
      let act;
      if (seat === gi % 5 && legalActionsFromView(view).length > 1) {
        const t0 = now();
        act = getBot('hard').chooseAction(view, rngs[seat]);
        times.push(now() - t0);
      } else act = getBot('medium').chooseAction(view, rngs[seat]);
      applyAction(state, act, { silent: true });
    }
  }
  times.sort((a, b) => a - b);
  const q = (p) => times[Math.min(times.length - 1, Math.floor(p * times.length))];
  console.log(`  Hard at 5 players: ${times.length} decisions, median ${q(0.5).toFixed(1)} ms, p95 ${q(0.95).toFixed(1)} ms, max ${q(1).toFixed(1)} ms (samples <= ${HARD_SAMPLES}, rollout budget ${HARD_MAX_ROLLOUTS})`);
  check('Hard decides in under 250 ms at p95 (5 players, Node)', q(0.95) < 250, `p95 ${q(0.95).toFixed(1)} ms`);
  check('Hard decides in under 250 ms at the median (5 players, Node)', q(0.5) < 250, `median ${q(0.5).toFixed(1)} ms`);
}

mark('timing');
console.log(`  stages (s since start): ${stage.join(', ')}`);
console.log(`  bots suite took ${((Date.now() - startedAt) / 1000).toFixed(1)} s${FULL ? ' (--full)' : ''}`);
done();
