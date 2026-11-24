// RETIRED 23/11/2026: not run by `npm test` (see run-all.mjs). It replays Python-simulator games recorded under the old three-card
// Trooper rules, which the engine no longer plays. Kept for the record of the v1 rules; it fails against the current engine by design.
// conformance.mjs - replays games recorded from the Python simulator's engine and requires the
// same legal options at every decision, forced plays, trick winners, Jumbuck wins, grab steps
// (offered exactly when the Python offered one, taking the same sheep), end reasons, trooper
// lines, tricks won, sheep banked, sheep caught, grabs, hand scores, longest runs, totals and
// top-scoring seats.
// Fixtures: tests/fixtures/python-conformance.json (standard rules at 2-5 players, plus
// JUMBUCKS 9 and 6 at 2 players; the generator script is not part of this repo). Deals where
// the Python differs from these rules (a Jumbuck offered in a lead position after a forced
// Trooper lead; a trick of Troopers only) were left out by the generator.
// The Python has no dealer: its leader of hand h is (h + 1) mod n, i.e. firstDealer = 0.
// Semantics: PERMANENTLY GREEN. Exit 1 on any mismatch.

import { readFileSync } from 'node:fs';
import { createGame, applyAction, getValidActions, isTrooper } from '../src/engine/index.js';
import { suite } from './lib.mjs';

const { check, done } = suite('conformance');
const data = JSON.parse(readFileSync(new URL('./fixtures/python-conformance.json', import.meta.url), 'utf8'));
const SUIT = { Y: 'yellow', G: 'green', R: 'red', B: 'blue', J: 'jumbuck', T: 'trooper' };
const LETTER = Object.fromEntries(Object.entries(SUIT).map(([k, v]) => [v, k]));
const card = (code) => `${SUIT[code[0]]}-${code.slice(1)}`;
const cards = (text) => (text ? text.split(' ').map(card) : []);
const kind = (c) => (isTrooper(c) ? 'T' : `${LETTER[c.slice(0, c.indexOf('-'))]}${c.slice(c.indexOf('-') + 1)}`);
const kindOfCode = (code) => (code[0] === 'T' ? 'T' : code);

let games = 0;
let deals = 0;
let decisions = 0;
let autos = 0;
let grabsReplayed = 0;
let mismatches = 0;
const ends = { troopers: 0, out: 0 };
for (const set of data.sets) {
  let setBad = 0;
  set.games.forEach((fx, i) => {
    const label = `${set.name} #${i} (${fx.n}p)`;
    const problems = [];
    const say = (p) => { if (problems.length < 4) problems.push(p); };
    try {
      const n = fx.n;
      const g = createGame({ seed: 0, players: n, rules: set.rules, firstDealer: 0, deals: fx.hands.map((h) => ({ hands: h.deal.map(cards), pile: cards(h.pile) })) });
      fx.hands.forEach((h, hi) => {
        if (g.handNo !== hi || g.phase === 'over') { say(`hand ${hi}: not started (hand ${g.handNo}, ${g.phase})`); return; }
        const plays = h.plays.split(' ');
        const legal = h.legal.split('|');
        const grabs = h.grabs ? h.grabs.split(' ') : [];
        let k = 0;
        let gi = 0;
        let guard = 0;
        while (g.handNo === hi && g.phase !== 'over' && guard++ < 1000) {
          let events;
          if (g.phase === 'grab') {
            if (gi >= grabs.length) { say(`hand ${hi}: grab step offered after trick ${g.trickNo} but python offered none`); return; }
            const gcode = grabs[gi++];
            if (gcode === '-') events = applyAction(g, { type: 'leave' });
            else {
              if (g.drinking[0] !== card(gcode)) say(`hand ${hi}: drinking ${g.drinking[0]} vs python grab ${gcode}`);
              events = applyAction(g, { type: 'grab', card: card(gcode) });
            }
            grabsReplayed++;
          } else {
            if (k >= plays.length) { say(`hand ${hi}: engine wants play ${k + 1}, python had ${plays.length}`); return; }
            const mine = [...new Set(getValidActions(g).map((a) => kind(a.card)))].sort().join(',');
            if (mine !== legal[k]) say(`hand ${hi} play ${k + 1}: legal ${mine} vs python ${legal[k]}`);
            const want = card(plays[k]);
            const c = isTrooper(want) ? g.hands[g.toAct].find(isTrooper) : want;
            if (!c) { say(`hand ${hi} play ${k + 1}: seat ${g.toAct} holds no Trooper`); return; }
            events = applyAction(g, { type: 'play', card: c });
            decisions++;
            k++;
          }
          // Forced plays the engine applied itself (after a card or after a grab decision).
          for (const ev of events) {
            if (ev.type !== 'card-played' || !ev.auto || ev.handNo !== hi) continue;
            if (kind(ev.card) !== kindOfCode(plays[k] || '?')) say(`hand ${hi} play ${k + 1}: engine auto-played ${ev.card}, python ${plays[k]}`);
            if ((legal[k] || '').split(',').length !== 1) say(`hand ${hi} play ${k + 1}: auto-played but python had ${legal[k]}`);
            autos++;
            k++;
          }
        }
        if (k !== plays.length) say(`hand ${hi}: replayed ${k} of ${plays.length} plays`);
        if (gi !== grabs.length) say(`hand ${hi}: ${gi} grab steps, python ${grabs.length}`);
        const rec = g.handLog[hi];
        if (!rec) { say(`hand ${hi}: no hand record`); return; }
        const winners = rec.tricks.map((t) => (t.winner === null ? '-' : String(t.winner))).join('');
        const jw = rec.tricks.map((t) => (t.byJumbuck ? '1' : '0')).join('');
        if (winners !== h.winners) say(`hand ${hi}: trick winners ${winners} vs python ${h.winners}`);
        if (jw !== h.jumbuckWins) say(`hand ${hi}: jumbuck wins ${jw} vs python ${h.jumbuckWins}`);
        if (rec.endReason !== h.end) say(`hand ${hi}: end ${rec.endReason} vs python ${h.end}`);
        if (rec.trooperLine !== h.trooperLine) say(`hand ${hi}: trooper line ${rec.trooperLine} vs python ${h.trooperLine}`);
        for (const [mineKey, pyKey] of [['tricksWon', 'tricksWon'], ['sheepBanked', 'sheepBanked'], ['sheepCaught', 'sheepCaught'], ['grabs', 'grabCounts'], ['scores', 'scores']]) {
          if (rec[mineKey].join() !== h[pyKey].join()) say(`hand ${hi}: ${mineKey} ${rec[mineKey]} vs python ${h[pyKey]}`);
        }
        if (rec.longestRun !== h.longestRun) say(`hand ${hi}: longest run ${rec.longestRun} vs python ${h.longestRun}`);
        if (rec.tricksPlayed !== h.tricksPlayed) say(`hand ${hi}: tricks played ${rec.tricksPlayed} vs python ${h.tricksPlayed}`);
        if (rec.tricksWonByJumbuck !== h.jumbuckTricks) say(`hand ${hi}: tricks won by a jumbuck ${rec.tricksWonByJumbuck} vs python ${h.jumbuckTricks}`);
        ends[rec.endReason]++;
        deals++;
      });
      if (g.phase !== 'over') say('game not over after the recorded hands');
      else {
        if (g.result.totals.join() !== fx.totals.join()) say(`totals ${g.result.totals} vs python ${fx.totals}`);
        if (g.result.tiedOnTotal.join() !== fx.winners.join()) say(`top seats ${g.result.tiedOnTotal} vs python ${fx.winners}`);
      }
    } catch (e) {
      say(`threw: ${e.message}`);
    }
    games++;
    if (problems.length) { mismatches++; setBad++; }
    check(label, problems.length === 0, problems.join('; '));
  });
  console.log(`  ${set.name}: ${set.games.length} games, ${setBad} mismatches`);
}
check('fixtures present (>= 100 games, >= 300 deals, every player count)', games >= 100 && deals >= 300
  && [2, 3, 4, 5].every((n) => data.sets[0].games.some((g) => g.n === n)), `${games} games, ${deals} deals`);
check('fixtures cover both hand ends', ends.troopers > 0 && ends.out > 0, JSON.stringify(ends));
console.log(`  ${decisions} decisions replayed, ${autos} forced plays matched, ${grabsReplayed} grab steps; hand ends ${JSON.stringify(ends)}; generator skipped ${JSON.stringify(data.skipped)}`);
console.log(`conformance: ${games} games (${deals} deals) replayed, ${mismatches} mismatches`);
done();
