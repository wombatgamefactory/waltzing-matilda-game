// ui-node.mjs - Node-level checks of the UI's pure parts: the table model and its frames (the
// event reducer must land exactly on the live state after every action, in every variant), the
// sentences, the clone-and-apply hints (cards and grab options), the landing/setup builders
// (Playtest rules generated from VARIANTS), the art ids against the manifest, and the
// pass-and-play hand-hiding rules.
// Semantics: PERMANENTLY GREEN. Exit 1 on any failure. Run: node tests/ui-node.mjs

import fs from 'node:fs';
import { suite, position, play } from './lib.mjs';
import { createController } from '../src/ui/controller.js';
import { boardFromState, reduceBoard, buildFrames, sameBoard } from '../src/ui/board.js';
import { trickSentence, tiebreakText, turnPrompt, previewText, winnerBanner, tiedGroups, grabHintText, grabWarning, waitingText } from '../src/ui/text.js';
import { previewCard, previewGrab } from '../src/ui/preview.js';
import { makeVm } from '../src/ui/viewmodel.js';
import { tableHtml, handBoxHtml, sideHtml, coverHtml, handSummaryHtml, gameEndHtml, statusHtml, trooperHtml, billabongHtml } from '../src/ui/components.js';
import { landingHtml, howToPlayHtml, rulesPanelHtml, seatTypeOptions, uniqueNames, DEFAULT_SETUP, RULEBOOK_URL, LEVELS, safeCode } from '../src/ui/landing.js';
import { useManifest, assetUrl, builtInIds, img, cardImg } from '../src/ui/assets.js';
import { botLevels } from '../src/bots/index.js';
import {
  startGame, applyAction, getValidActions, describeEvent, makeRng, rngPick, VARIANTS, DEFAULT_RULES, fullDeck, cardFace, viewFor, isTrooper,
} from '../src/engine/index.js';

const { check, done } = suite('ui-node');
const BAD = /undefined|NaN|\[object/;

// ---------- art ids against the manifest ----------
{
  const manifest = JSON.parse(fs.readFileSync(new URL('../assets/manifest.json', import.meta.url), 'utf8'));
  const ids = new Set(manifest.assets.map((a) => a.id));
  check('assets: every built-in art id is in the manifest', builtInIds().every((id) => ids.has(id)), builtInIds().filter((id) => !ids.has(id)).join(','));
  check('assets: all 52 cards resolve to a face in the manifest', fullDeck().length === 52 && fullDeck().every((c) => ids.has(cardFace(c))));
  check('assets: each of the four 1s has its own Trooper face, reached only through cardFace()', ['yellow', 'green', 'red', 'blue'].every((s) => cardFace(`${s}-1`) === `card-${s}-1-trooper-v2` && ids.has(`card-${s}-1-trooper-v2`)) && cardFace('jumbuck-1') === 'card-jumbuck-1' && cardFace('yellow-10') === 'card-yellow-10');
  check('assets: no card-trooper entry is left, and the violet Jumbuck back is listed and built in', !ids.has('card-trooper') && !builtInIds().includes('card-trooper') && ids.has('card-back-jumbuck') && builtInIds().includes('card-back-jumbuck'));
  check('assets: the files named by the manifest exist', manifest.assets.every((a) => fs.existsSync(new URL(`../assets/${a.file}`, import.meta.url))));
  check('assets: every manifest id the UI needs has a built-in entry', ['hero-wide', 'key-art-main', 'card-back', 'billabong', 'tucker-bag', 'tricks-pile', 'table-texture', 'favicon', 'avatar-1', 'avatar-5', 'badge-yellow', 'badge-trooper', 'icon-trooper'].every((id) => builtInIds().includes(id)));
  useManifest(manifest);
  check('assets: assetUrl resolves a face and a badge', assetUrl('card-yellow-7') === 'assets/cards/card-yellow-7.webp' && assetUrl('badge-blue') === 'assets/badge-blue.webp');
  check('assets: a Trooper 1 image uses its own face; a plain card does not', /card-red-1-trooper-v2\.webp/.test(cardImg('red-1')) && /card-red-2\.webp/.test(cardImg('red-2')) && !/trooper/.test(cardImg('red-2')));
  check('assets: the Billabong pile uses the violet Jumbuck back', /card-back-jumbuck\.webp/.test(billabongHtml({ board: { hidden: false, pileCount: 5, drinking: [] } })));
  check('assets: an unknown id gives a text chip, not a broken image', /asset-chip/.test(img('nope', { label: 'Nope' })) && !/<img/.test(img('nope')));
}

// ---------- sentences ----------
{
  const names = ['Mia', 'Sam', 'Ann', 'Bo'];
  // Mia leads Red 7. Sam has no Red and trumps with Jumbuck 4 (hand held via position), wins banking the Jumbuck.
  const g = position({
    hands: [['red-7', 'red-1', 'yellow-1'], ['jumbuck-4', 'blue-2', 'yellow-2'], ['red-2', 'blue-3', 'yellow-3'], ['red-9', 'blue-4', 'yellow-4']],
    leader: 0, line: ['blue-1'],
  });
  const ev = play(g, 'red-7', 'jumbuck-4', 'red-2', 'red-9');
  const won = ev.find((e) => e.type === 'trick-won');
  const s = trickSentence(g.tricks[0], won, names);
  check('sentence: a trump win names the void, the trump and the sheep banked', /^Mia led Red 7; Sam had no Red and trumped with Jumbuck 4 and wins, banking 1 sheep; Ann followed with Red 2; Bo followed with Red 9\.$/.test(s), s);
  check('banner: says who won with what and the sheep banked', winnerBanner({ winner: 1, card: 'jumbuck-4', jumbucks: 2, byJumbuck: true }, names) === 'Sam wins with Jumbuck 4 (trump), banking 2 sheep');
  check('banner: a winning 1 is named as a Trooper and the line arrival is announced', winnerBanner({ winner: 0, card: 'red-1', jumbucks: 0, byJumbuck: false, troopers: 2, line: 3 }, names) === 'Mia wins with Red 1 (a Trooper). 2 Troopers go to the line: 3 on the line');
  check('banner: a trick with no 1 says nothing of the line', !/line/.test(winnerBanner({ winner: 1, card: 'red-9', jumbucks: 0, byJumbuck: false, troopers: 0, line: 2 }, names)));
}
{
  const names = ['You', 'Sam', 'Ann'];
  const g = position({ players: 3, hands: [['red-9', 'red-1'], ['green-1', 'blue-3'], ['red-3', 'red-4']], leader: 0, line: [] });
  const ev = play(g, 'red-9', 'green-1', 'red-3');
  const won = ev.find((e) => e.type === 'trick-won');
  const s = trickSentence(g.tricks[0], won, names);
  check('sentence: second person for You; a thrown 1 is marked a Trooper and joins the line after the trick', /^You led Red 9 and win; Sam had no Red and threw Green 1 \(a Trooper\); Ann followed with Red 3\. A Trooper goes to the line: 1 on the line\.$/.test(s), s);
  const g2 = position({ players: 2, hands: [['yellow-1', 'yellow-2'], ['red-1']], leader: 0, line: [] });
  const ev2 = play(g2, 'yellow-1');
  const w2 = ev2.find((e) => e.type === 'trick-won');
  const s2 = trickSentence(g2.tricks[0], w2, ['A', 'B']);
  check('sentence: a led 1 can win, and two 1s in one trick both go to the line', w2 && w2.winner === 0 && w2.card === 'yellow-1' && w2.line === 2 && /^A led Yellow 1 \(a Trooper\) and wins; B had no Yellow and threw Red 1 \(a Trooper\)\. 2 Troopers go to the line: 2 on the line\.$/.test(s2), s2);
}
{
  const names = ['Ann', 'Bo', 'Cy'];
  const mk = (tied, winners, shared, used, lastHand) => ({ tiedOnTotal: tied, winners, shared, tiebreakUsed: used, winningScore: 14, lastHand, caught: [0, 0, 0], ranking: [] });
  const t1 = tiebreakText(mk([0, 1], [1], false, true, [3, 6, 0]), names);
  check('tiebreak text: most points in the last hand decides, tied players only', /^Ann and Bo tied on 14\. Tiebreak: most points in the last hand\. Points in the last hand: Ann 3, Bo 6\. Bo wins\.$/.test(t1), t1);
  const t2 = tiebreakText(mk([0, 1], [0, 1], true, false, [4, 4, 0]), names);
  check('tiebreak text: a shared win says shared', /Still level, so the win is shared\.$/.test(t2), t2);
  const t3 = tiebreakText(mk([0, 1, 2], [0, 1], true, true, [5, 5, 2]), names);
  check('tiebreak text: a three-way tie with two level on the last hand shares between those two', /^Ann, Bo and Cy tied on 14\. Tiebreak: most points in the last hand\. Points in the last hand: Ann 5, Bo 5, Cy 2\. Ann and Bo share the win\.$/.test(t3), t3);
  check('tiebreak text: no tie at the top says nothing', tiebreakText(mk([0], [0], false, false, [3, 2, 1]), names) === '');
  check('tied groups: only groups of two or more', JSON.stringify(tiedGroups({ ranking: [{ seat: 0, total: 9 }, { seat: 1, total: 9 }, { seat: 2, total: 4 }] })) === '[[0,1]]');
}

// ---------- clone-and-apply hints: cards and grab options ----------
{
  let cardChecks = 0; let mutated = 0; let finalMismatch = 0; let openMismatch = 0; let troopers = 0; let trooperWins = 0; let trooperLineBad = 0; let trooperEndsBad = 0; let leads = 0; let grabChecks = 0; let grabMismatch = 0; let grabEnds = 0;
  const configs = [{}, { DRINKING: '2' }, { HAND_END: 'all-clear' }, { THIRD_TWIST: 'hidden' }];
  for (const rules of configs) {
    for (let seed = 1; seed <= 12; seed++) {
      const players = 2 + (seed % 4);
      const { state } = startGame({ seed, players, rules });
      const rng = makeRng(`p${seed}`);
      while (state.phase !== 'over') {
        const before = JSON.stringify(state);
        for (const a of getValidActions(state)) {
          if (state.phase === 'grab') {
            const gh = previewGrab(state, a);
            if (JSON.stringify(state) !== before) mutated++;
            const copy = JSON.parse(before);
            const events = applyAction(copy, a);
            const ended = events.find((e) => e.type === 'hand-ended');
            grabChecks++;
            if (!gh || gh.ends !== !!ended) grabMismatch++;
            if (gh && gh.ends) grabEnds++;
            continue;
          }
          const pv = previewCard(state, a.card);
          if (JSON.stringify(state) !== before) mutated++;
          if (!pv) continue;
          if (!!pv.trooper !== isTrooper(a.card)) finalMismatch++;
          if (pv.trooper) { troopers++; if (pv.wins) trooperWins++; }
          if (pv.kind === 'lead') leads++;
          cardChecks++;
          const copy = JSON.parse(before);
          // The hint stops after this card (no hidden forced replies), so compare with an engine run that does too:
          // a hint that auto-played an opponent's forced card would claim a decided trick here and count as a mismatch.
          copy.manualSeats = Array.from({ length: copy.n }, (_, i) => i);
          const events = applyAction(copy, a);
          const trickN = state.trick ? state.trick.n : state.trickNo + 1;
          const won = events.find((e) => e.type === 'trick-won' && e.handNo === state.handNo && e.trickNo === trickN);
          if (pv.final) {
            if (!won || (won.winner === state.toAct) !== pv.wins || won.winner !== pv.winnerSeat) finalMismatch++;
            if (won && pv.trooper && (pv.line !== won.line || pv.ends !== (won.line >= state.params.troopersToEnd))) trooperLineBad++;
          } else if (won || pv.remaining < 1) openMismatch++;
          else if (pv.trooper && pv.line < state.line.length + 1) trooperLineBad++;
          if (pv.trooper) {
            const ended = events.find((e) => e.type === 'hand-ended');
            if (ended && ended.endReason === 'troopers' && !pv.ends) trooperEndsBad++;
          }
        }
        applyAction(state, rngPick(rng, getValidActions(state)));
      }
    }
  }
  check('hints: clone-and-apply never mutates the state', mutated === 0);
  check('hints: a decided trick agrees with the engine (winner)', cardChecks > 1000 && finalMismatch === 0, `${cardChecks} checks, ${finalMismatch} mismatches`);
  check('hints: an open trick has plays still to come, and leads are classed', openMismatch === 0 && leads > 100, `${openMismatch} open mismatches, ${leads} leads`);
  check('hints: a 1 is flagged as a Trooper, can win, and its projected line and "ends the hand" agree with the engine', troopers > 50 && trooperWins > 5 && trooperLineBad === 0 && trooperEndsBad === 0, `${troopers} troopers, ${trooperWins} winning, ${trooperLineBad} line mismatches, ${trooperEndsBad} end mismatches`);
  check('hints: a grab option agrees with the engine on whether the hand ends', grabChecks > 100 && grabMismatch === 0, `${grabChecks} checks, ${grabMismatch} mismatches, ${grabEnds} ending`);
}
{
  // QA v2 B1: a hint never shows an opponent's unplayed card, even when their reply is forced.
  // 2 players; the bot's only Yellow is the 9, so its reply to a Yellow lead is forced.
  const g = position({ players: 2, hands: [['yellow-5', 'yellow-6', 'yellow-7'], ['yellow-9', 'red-2', 'red-3']], leader: 0, line: [] });
  const pv = previewCard(g, 'yellow-5');
  const txt = previewText(pv, ['You', 'Easy bot 2']);
  check('hints: a forced opponent reply is not played in the hint (lead stays open, the 9 is never named)', pv && pv.kind === 'lead' && !pv.final && pv.remaining === 1 && !/Yellow 9/.test(txt) && !/loses/.test(txt), txt);
}
{
  // A grab on the hand's last trick (a third Trooper from a player void in the suit): the sheep would be caught at once.
  const g = position({
    hands: [['red-9', 'yellow-5'], ['blue-1', 'blue-2'], ['red-2', 'blue-3'], ['red-3', 'blue-4']],
    leader: 0, line: ['yellow-1', 'green-1'], drinking: ['jumbuck-5'], pile: ['jumbuck-6'],
  });
  const pvT = previewCard(g, 'red-9');
  play(g, 'red-9');
  const tp = previewCard(g, 'blue-1');
  const tpText = previewText(tp, ['A', 'B', 'C', 'D']);
  check('hints: a third 1 says it ends the hand and what a caught sheep costs', tp && tp.kind === 'follow' && tp.trooper && tp.ends && tp.line === 3 && tp.limit === 3 && tp.price === 3 && /It is a Trooper: it goes to the line when the trick ends and would be the third\. That ends the hand after this trick, and every sheep still in a hand is caught for 3 points each\./.test(tpText) && !/third Trooper/.test(tpText), tpText);
  check('hints: a lead is classed as a lead', pvT && pvT.kind === 'lead' && !pvT.trooper);
  const plain = previewCard(g, 'blue-2');
  check('hints: a plain card carries no Trooper note', plain && !plain.trooper && !/Trooper/.test(previewText(plain, ['A', 'B', 'C', 'D'])));
  play(g, 'blue-1', 'red-2', 'red-3');
  check('grab step: phase grab, seat 0 decides', g.phase === 'grab' && g.toAct === 0);
  const grab = previewGrab(g, { type: 'grab', card: 'jumbuck-5' });
  const leave = previewGrab(g, { type: 'leave' });
  check('grab hint: grabbing on the last trick is caught at once and costs 3', grab.ends && grab.caughtOwn.includes('jumbuck-5') && grab.endPrice === 3, JSON.stringify(grab));
  check('grab hint: the warning says the hand is ending', /This hand is ending/.test(grabWarning([grab, leave])) && /will be caught, and it costs you 3 points/.test(grabHintText(grab)), grabHintText(grab));
  check('grab hint: leaving ends the hand with nobody caught for it', leave.ends && leave.caughtOwn.length === 0 && /hand ends now/.test(grabHintText(leave)));
}
{
  // Two 1s in one trick make a line of 4, and a 1 can win the trick: the winner's grab is caught at 4 a sheep.
  const g = position({
    hands: [['yellow-1', 'yellow-9'], ['red-1', 'red-5'], ['blue-4', 'blue-5'], ['green-4', 'green-5']],
    leader: 0, line: ['blue-1', 'green-1'], drinking: ['jumbuck-5'], pile: ['jumbuck-6'],
  });
  const lead = previewCard(g, 'yellow-1');
  check('hints: leading a 1 is a lead and a Trooper', lead && lead.kind === 'lead' && lead.trooper && /you would lead Yellow/.test(previewText(lead, ['A', 'B', 'C', 'D'])) && /It is a Trooper/.test(previewText(lead, ['A', 'B', 'C', 'D'])));
  play(g, 'yellow-1');
  const second = previewCard(g, 'red-1');
  check('hints: the second 1 would make a line of 4', second && second.trooper && second.line === 4 && second.ends && second.price === 4 && /makes 4 Troopers on the line/.test(previewText(second, ['A', 'B', 'C', 'D'])), JSON.stringify(second));
  const ev = play(g, 'red-1', 'blue-4', 'green-4');
  const won = ev.find((e) => e.type === 'trick-won');
  check('a led 1 wins its trick, both 1s reach the line (4), and none is in a won pile', won.winner === 0 && won.card === 'yellow-1' && won.troopers === 2 && won.line === 4 && g.line.length === 4 && !g.won.flat().some(isTrooper), JSON.stringify(won));
  const grab = previewGrab(g, { type: 'grab', card: 'jumbuck-5' });
  check('grab hint: on a line of 4 a grabbed sheep costs 4', g.phase === 'grab' && grab.ends && grab.endPrice === 4 && /costs you 4 points/.test(grabHintText(grab)), grabHintText(grab));
}
{
  // A mid-hand grab: no warning, the price now is spelled out.
  const g = position({ hands: [['red-9', 'yellow-1', 'blue-1'], ['red-2', 'blue-2', 'blue-3'], ['red-3', 'blue-4', 'blue-5'], ['red-4', 'blue-6', 'blue-7']], leader: 0, line: ['green-1'], drinking: ['jumbuck-5'], pile: ['jumbuck-6'] });
  play(g, 'red-9', 'red-2', 'red-3', 'red-4');
  const grab = previewGrab(g, { type: 'grab', card: 'jumbuck-5' });
  check('grab hint: a mid-hand grab is not ending and names the price now', !grab.ends && grab.price === 1 && grabWarning([grab]) === '' && /costs 1 point now/.test(grabHintText(grab)), grabHintText(grab));
}

// ---------- the table model: events land exactly on the live state ----------
{
  const CONFIGS = [
    { rules: {} }, { rules: { DRINKING: '2' } }, { rules: { PENALTY: 'flat-2' } }, { rules: { HAND_END: 'all-clear' } },
    { rules: { THIRD_TWIST: 'hidden' } }, { rules: { PENALTY: 'third-4', BANK: '2' } }, { rules: { DRINKING: '2', HAND_END: 'all-clear' } },
  ];
  let actions = 0; let drift = 0; let firstDrift = ''; let framesBad = 0; let modals = 0; let handEnds = 0; let decided = 0; let tricks = 0; let games = 0; let grabFrames = 0; let troopFrames = 0; let lineMoves = 0; let lineBad = 0; let grabs = 0;
  for (const cfg of CONFIGS) {
    for (let seed = 1; seed <= 10; seed++) {
      for (const players of [2, 3, 4, 5]) {
        for (const humans of [[0], [0, 2], []]) {
          if (humans.some((h) => h >= players)) continue;
          if (!(seed <= 3 || humans.length === 1)) continue;
          let started;
          try { started = startGame({ seed: seed * 7 + players, players, rules: cfg.rules }); } catch { continue; }
          games++;
          const state = started.state;
          const names = Array.from({ length: players }, (_, i) => `P${i + 1}`);
          let board = boardFromState(state, humans);
          const rng = makeRng(`b${seed}${players}`);
          while (state.phase !== 'over') {
            const action = rngPick(rng, getValidActions(state));
            const events = applyAction(state, action);
            const ctx = { names, describe: describeEvent, trickText: trickSentence, liveHands: (s) => state.hands[s] };
            const frames = buildFrames(board, events, ctx);
            actions++;
            let prevLine = board.line;
            if (frames.length) board = frames[frames.length - 1].board;
            const live = boardFromState(state, humans);
            if (!sameBoard(board, live)) { drift++; if (!firstDrift) firstDrift = `${JSON.stringify(cfg.rules)} seed ${seed} p${players}: ${diffKeys(board, live)}`; board = live; }
            for (const f of frames) {
              // The line moves only when a trick ends (its 1s join it) or a hand is dealt (it empties): never on a card-played frame.
              if (f.board.line !== prevLine) { if (f.kind === 'resolve' || f.kind === 'deal') lineMoves++; else lineBad++; }
              if (f.kind === 'resolve' && f.board.lineCards.length !== f.board.line) lineBad++;
              prevLine = f.board.line;
              if (f.hold === Infinity && !f.modal) framesBad++;
              if (f.modal) modals++;
              if (f.kind === 'decided') { decided++; if (!f.board.trick || !f.board.banner || f.board.trick.winner === undefined) framesBad++; }
              if (f.kind === 'resolve') { tricks++; if (!f.log || !/\.$/.test(f.log)) framesBad++; }
              if (f.kind === 'grab') grabFrames++;
              if (f.kind === 'resolve' && f.board.fx && f.board.fx.troopersAdded > 0) troopFrames++;
              if (f.kind === 'grabbed') { grabs++; if (!f.board.fx || !f.board.fx.grab) framesBad++; }
            }
            const he = events.filter((e) => e.type === 'hand-ended').length;
            handEnds += he;
            if (frames.filter((f) => f.modal).length !== he) framesBad++;
            if (events.some((e) => e.type === 'trick-won' && !frames.some((f) => f.kind === 'decided'))) framesBad++;
          }
        }
      }
    }
  }
  check('board: walking the events lands exactly on the live state, every action, every variant', drift === 0, `${actions} actions in ${games} games, ${drift} drifts, first: ${firstDrift}`);
  check('board: frames are well formed (a decided beat per trick, one modal per hand end, a line that moves with the trick, grab frames)', framesBad === 0 && lineBad === 0 && lineMoves > 100 && modals === handEnds && handEnds > 100 && decided === tricks && tricks > 1000 && grabFrames > 100 && troopFrames > 100 && grabs > 50, `bad ${framesBad}, modals ${modals}, hand ends ${handEnds}, decided ${decided}, tricks ${tricks}, grab ${grabFrames}, trooper tricks ${troopFrames}, line moves ${lineMoves}, line bad ${lineBad}, grabbed ${grabs}`);
}
function diffKeys(a, b) {
  const keys = Object.keys(a).filter((k) => !['fx', 'last', 'banner'].includes(k) && JSON.stringify(a[k]) !== JSON.stringify(b[k]));
  return keys.map((k) => `${k}: ${JSON.stringify(a[k])} vs ${JSON.stringify(b[k])}`).join(' | ');
}
{
  // The last trick of a hand plays itself and the grab step can sit between it and the hand end: the
  // frames must show the trick, the grab decision (or none), the reckoning, and then the new deal.
  let seen = 0; let ok = true;
  for (let seed = 1; seed <= 8; seed++) {
    const { state } = startGame({ seed, players: 4 });
    let board = boardFromState(state, [0]);
    const rng = makeRng(`z${seed}`);
    while (state.phase !== 'over') {
      const action = rngPick(rng, getValidActions(state));
      const events = applyAction(state, action);
      const frames = buildFrames(board, events, { names: ['A', 'B', 'C', 'D'], describe: describeEvent, trickText: trickSentence, liveHands: (s) => state.hands[s] });
      if (frames.length) board = frames[frames.length - 1].board;
      if (events.some((e) => e.type === 'hand-ended')) {
        seen++;
        const kinds = frames.map((f) => f.kind);
        const iEnd = kinds.indexOf('hand-end');
        const iNext = kinds.indexOf('deal');
        if (!(state.phase === 'over' ? iNext === -1 : iNext > iEnd)) ok = false;
        const endFrame = frames[iEnd];
        if (endFrame.board.line < 3 && events.find((e) => e.type === 'hand-ended').endReason === 'troopers') ok = false;
      }
    }
  }
  check('board: a hand end shows the reckoning before the next deal, with the line as it stood', seen >= 20 && ok, `${seen} hand ends`);
  // The trick stays on the table while the winner decides about the grab.
  const g = position({ hands: [['red-9', 'yellow-1'], ['red-2', 'blue-2'], ['red-3', 'blue-3'], ['red-4', 'blue-4']], leader: 0, line: [], drinking: ['jumbuck-5'], pile: ['jumbuck-6'] });
  const b0 = boardFromState(g, [0]);
  const evs = play(g, 'red-9', 'red-2', 'red-3', 'red-4');
  const fr = buildFrames(b0, evs, { names: ['A', 'B', 'C', 'D'], describe: describeEvent, trickText: trickSentence, liveHands: (s) => g.hands[s] });
  const last = fr[fr.length - 1].board;
  check('board: with a grab pending the trick stays on the table, winner marked', g.phase === 'grab' && last.phase === 'grab' && last.trick && last.trick.winner === 0 && last.toAct === 0 && sameBoard(last, boardFromState(g, [0])));
}

// ---------- landing and setup ----------
{
  const levels = botLevels();
  const html = landingHtml(levels, DEFAULT_SETUP, '');
  check('landing: the hook, the strapline and the stat strip', html.includes("Trumps aren't dealt. They're the squatter's sheep, and you steal them by winning tricks. Play them before the troopers come, or be caught with a jumbuck in your tucker bag.") && /2-5<\/b><span>Players[\s\S]*20-30<\/b><span>Minutes[\s\S]*10\+<\/b><span>Ages/.test(html));
  check('landing: the rule book link points at the v8 PDF and the file exists', RULEBOOK_URL === 'rules/waltzing-matilda-rule-book-v8.pdf' && html.includes(`href="${RULEBOOK_URL}"`) && fs.existsSync(new URL(`../${RULEBOOK_URL}`, import.meta.url)));
  check('landing: the watch-the-bots hint', /Set every seat to a bot to watch a game/.test(html));
  check('landing: seats for 2 to 5 players, names editable', [0, 1, 2, 3, 4].every((i) => html.includes(`name="type${i}"`) && html.includes(`name="name${i}"`)) && ['2', '3', '4', '5'].every((n) => html.includes(`name="players" value="${n}"`)));
  check('landing: credits and no email', /Game design: Dean Morris/.test(html) && !/@/.test(html.replace(/<svg[\s\S]*?<\/svg>/g, '')));
  check('landing: How to play covers the theft, the Troopers and the reckoning', ['The theft', 'The Troopers', 'The reckoning'].every((t) => howToPlayHtml().includes(t)) && !BAD.test(html));
  const how = howToPlayHtml();
  check('landing: How to play teaches the 1s-are-Troopers rules and none of the old ones', /The 1 of each suit is a <b>Trooper<\/b>/.test(how) && /<b>third Trooper<\/b> rides up/.test(how) && /Rare exception: if another 1 lands in the same trick as the third Trooper, both count, and each caught sheep costs 4\./.test(how) && !/three or more|reach four|instead of|never wins|any time|55 cards|three <b>Troopers|All three Troopers/.test(how) && !/one, two, three/.test(how));
  const rules = rulesPanelHtml(DEFAULT_SETUP);
  check('rules panel: one row per VARIANTS entry with every value and its description', VARIANTS.every((v) => rules.includes(`name="rule-${v.name}"`) && v.values.every((x) => rules.includes(`value="${x}"`)) && rules.includes(v.label)));
  check('rules panel: collapsed, with a Standard rules reset', /<details class="rules"/.test(rules) && !/<details class="rules"[^>]* open/.test(rules) && /data-action="reset-rules"/.test(rules));
  check('rules panel: the 2-player-only switch is flagged', /data-rule="JUMBUCKS" data-only-for="2"/.test(rules));
  check('setup: standard rules code is std; a change is not', safeCode(DEFAULT_SETUP) === 'std' && safeCode({ players: 4, rules: { ...DEFAULT_RULES, BANK: '2' } }) === 'bank-2' && safeCode({ players: 2, rules: { ...DEFAULT_RULES, JUMBUCKS: '6' } }) === 'jumb-6' && safeCode({ players: 4, rules: { ...DEFAULT_RULES, JUMBUCKS: '6' } }) === 'std');
  const only = seatTypeOptions([{ id: 'easy', label: 'Easy', offered: true }], 'easy');
  check('setup: a bot level the registry lacks is shown but disabled', /value="medium" disabled/.test(only) && /value="hard" disabled/.test(only) && !/value="easy" disabled/.test(only) && LEVELS.length === 3);
  const all = seatTypeOptions(['easy', 'medium', 'hard'].map((id) => ({ id, label: id, offered: true })), 'hard');
  check('setup: with all three levels registered none is disabled', !/disabled/.test(all) && /value="hard" selected/.test(all));
  const withSim = seatTypeOptions([{ id: 'easy', label: 'Easy', offered: true }, { id: 'naive', label: 'Naive', offered: false }], 'easy');
  check('setup: simulator-only archetypes never appear in the menu', !/naive/.test(withSim));
  check('setup: duplicate typed names are made unique', JSON.stringify(uniqueNames(['Sam', '', 'sam', 'Sam'])) === '["Sam","","sam 2","Sam 3"]');
  check('setup: "Play forced cards for me" is unchecked by default and read back', DEFAULT_SETUP.autoPlayForced === false && !/name="autoPlayForced"[^>]*checked/.test(html) && /name="autoPlayForced"[^>]*checked/.test(landingHtml(levels, { ...DEFAULT_SETUP, autoPlayForced: true })));
}

// ---------- pass-and-play: hands stay hidden ----------
{
  const ctl = createController({ seats: [{ type: 'human', name: 'Ann' }, { type: 'human', name: 'Bo' }, { type: 'easy' }, { type: 'human', name: 'Cy' }], seed: 'pp-ui' });
  const ui = { frame: null, modal: null, selected: null, note: '', panels: {} };
  const rng = makeRng('pp-ui');
  let leaks = 0; let covers = 0; let handsShown = 0; let grabCovers = 0; let guard = 0; let wrongShown = 0;
  while (!ctl.isFinished() && guard++ < 4000) {
    ctl.runBots();
    if (ctl.isFinished()) break;
    const board = boardFromState(ctl.state, ctl.humanSeats);
    if (ctl.needsHandoff()) {
      covers++;
      if (ctl.state.phase === 'grab') grabCovers++;
      const html = coverHtml({ names: ctl.names }, ctl.state.toAct, ctl.state.phase);
      if (/data-card|cardimg|class="hand|data-type/.test(html)) leaks++;
      const vm = makeVm({ ctl, ui, board, log: [] });
      if (vm.hand !== null) leaks++;
      ctl.reveal(ctl.state.toAct);
      continue;
    }
    const vm = makeVm({ ctl, ui, board, log: [] });
    if (vm.hand !== null) { handsShown++; if (vm.shown !== ctl.state.toAct || !ctl.isHumanTurn()) wrongShown++; }
    const replay = makeVm({ ctl, ui: { ...ui, frame: { board } }, board, log: [] });
    if (replay.hand !== null) leaks++;
    const hb = handBoxHtml(replay);
    if (/data-card|data-type/.test(hb)) leaks++;
    ctl.play(rngPick(rng, ctl.legalActions()));
  }
  check('pass-and-play: a cover before every human decision, grab decisions included', ctl.isFinished() && covers >= 30 && grabCovers >= 3, `${covers} covers, ${grabCovers} on a grab`);
  check('pass-and-play: no card in a cover and no hand outside its owner\'s own decision', leaks === 0 && wrongShown === 0 && handsShown > 30, `${leaks} leaks, ${wrongShown} wrong, ${handsShown} shown`);
}

// ---------- a lone human: reasons, hints, grab step, screens ----------
{
  const ctl = createController({ seats: [{ type: 'human' }, { type: 'easy' }, { type: 'easy' }, { type: 'easy' }], seed: 31, autoPlayForced: false });
  const ui = { frame: null, modal: null, selected: null, note: '', panels: {} };
  const rng = makeRng('lone');
  let blocked = 0; let blockedWithReason = 0; let hinted = 0; let legalSeen = 0; let guard = 0; let htmlBad = 0; let turns = 0; let grabScreens = 0; let grabButtons = 0; let troopersShown = 0; let sawMark = false;
  while (!ctl.isFinished() && guard++ < 4000) {
    ctl.runBots();
    if (ctl.isFinished()) break;
    const board = boardFromState(ctl.state, ctl.humanSeats);
    const vm = makeVm({ ctl, ui, board, log: [{ text: 'x', kind: 'info' }] });
    turns++;
    if (ctl.state.phase === 'play') {
      for (const c of vm.hand) {
        if (vm.reasons.get(c)) { blocked++; if (/must follow|Lead a camp|must lead/.test(vm.reasons.get(c))) blockedWithReason++; } else { legalSeen++; if (vm.hints.get(c)) hinted++; }
        if (isTrooper(c)) troopersShown++;
      }
    } else {
      grabScreens++;
      const gb = handBoxHtml(vm);
      if (/data-action="decide"/.test(gb) && /Leave it drinking/.test(gb) && /The risk:/.test(gb)) grabButtons++;
      if (!vm.grabHints.length || vm.grabHints.some((h) => !h)) htmlBad++;
    }
    if (ctl.state.phase === 'play' && vm.hand.some(isTrooper) && /is-trooper/.test(handBoxHtml(vm)) && /a Trooper \(goes to the line/.test(handBoxHtml(vm))) sawMark = true;
    const out = [tableHtml(vm), handBoxHtml(vm), sideHtml(vm), statusHtml(vm), trooperHtml(vm), billabongHtml(vm)].join('');
    if (BAD.test(out)) htmlBad++;
    if (!vm.myTurn || !vm.hand.length) htmlBad++;
    ctl.play(rngPick(rng, ctl.legalActions()));
  }
  check('lone human: illegal cards carry a reason, legal cards a hint', blocked > 5 && blockedWithReason === blocked && hinted === legalSeen, `${blocked} blocked, ${hinted}/${legalSeen} hinted`);
  check('lone human: the grab step shows Grab / Leave it buttons and the risk reminder', grabScreens >= 3 && grabButtons === grabScreens, `${grabButtons}/${grabScreens}`);
  check('screens render without undefined/NaN at every human decision', htmlBad === 0 && turns > 20, `${htmlBad} bad in ${turns}`);
  check('lone human: 1s appear in the hand as Troopers (class is-trooper, spoken as a Trooper)', troopersShown > 0 && sawMark);
  const end = createController({ seats: [{ type: 'easy' }, { type: 'easy' }, { type: 'easy' }], seed: 8 });
  end.runBots();
  const board = boardFromState(end.state, []);
  const vm = makeVm({ ctl: end, ui, board, log: [] });
  const html = gameEndHtml(vm);
  check('end screen: ranking rows with seat badges, caught counts, play again', /<ol class="ranking"/.test(html) && /badge/.test(html) && /sheep caught/.test(html) && /data-action="again"/.test(html) && !BAD.test(html));
  const rec = end.state.handLog[0];
  const reck = handSummaryHtml(vm, { handNo: 0, event: { handNo: 0, endReason: rec.endReason, trooperLine: rec.trooperLine, penaltyPerSheep: rec.penaltyPerSheep, bankValue: rec.bankValue, tricksWon: rec.tricksWon, sheepBanked: rec.sheepBanked, sheepCaught: rec.sheepCaught, caughtCards: rec.caughtCards, scores: rec.scores, totals: rec.scores } });
  check('the reckoning: names the quote, the price and one row per player', /Whose is that jumbuck you've got in your tucker bag\?/.test(reck) && (reck.match(/<tr class/g) || []).length === 3 && /The reckoning/.test(reck) && !BAD.test(reck));
}
{
  // Prompts say what is forced.
  const ctl = createController({ seats: [{ type: 'human' }, { type: 'easy' }, { type: 'easy' }], seed: 5 });
  ctl.runBots();
  const v0 = ctl.view(0);
  check('prompt: a lead explains the camp-card rule', ctl.state.trick === null ? /You lead/.test(turnPrompt(v0)) && /camp card/.test(turnPrompt(v0)) : true);
  const mkv = (hand, led, rules = {}) => ({ phase: 'play', seat: 0, hand, rules: { ...DEFAULT_RULES, ...rules }, trick: { ledSuit: led, plays: [], seats: [0, 1, 2] }, drinking: [], peek: null, handCounts: [3, 3, 3] });
  check('prompt: holding the suit led you must follow, and a 1 of that suit is flagged as a Trooper', /Red was led\. You hold Red, so you must follow suit\. Your Red 1 is a Trooper: playing it adds to the line\./.test(turnPrompt(mkv(['red-4', 'red-6', 'red-1', 'blue-1'], 'red'))) && !/instead/.test(turnPrompt(mkv(['red-4', 'red-6', 'red-1', 'blue-1'], 'red'))));
  check('prompt: a lone 1 of the suit led is the only card, and says it goes to the line', /^Red was led\. Red 1 \(a Trooper\) is the only card you can play\. It goes to the Trooper line when the trick ends\.$/.test(turnPrompt({ ...mkv(['red-1', 'blue-1'], 'red'), toAct: 0 })), turnPrompt({ ...mkv(['red-1', 'blue-1'], 'red'), toAct: 0 }));
  check('prompt: void with a Jumbuck says it is trump', /no Red\. Play anything\. A Jumbuck is trump/.test(turnPrompt(mkv(['jumbuck-4', 'blue-2'], 'red'))));
  check('prompt: void and no Jumbuck says you cannot win', /cannot win this trick/.test(turnPrompt(mkv(['blue-2', 'blue-3'], 'red'))));
  check('prompt: a lead says a 1 is a Trooper; no suit is ever left open', /^You lead\. Play a camp card/.test(turnPrompt(mkv(['blue-2', 'red-1'], null))) && /Your 1s are Troopers/.test(turnPrompt(mkv(['blue-2', 'red-1'], null))) && !/Your 1s/.test(turnPrompt(mkv(['blue-2', 'red-3'], null))) && !/no suit is set/.test(turnPrompt(mkv(['blue-2', 'red-1'], null))));
  check('waiting text: a bot deciding about the jumbuck', /deciding about the drinking jumbuck/.test(waitingText({ phase: 'grab', toAct: 1 }, ['You', 'Bot'], ['human', 'easy'])));
  check('turn prompt in the grab step names the drinking jumbuck', /Grab Jumbuck 5 into your tucker bag/.test(turnPrompt({ phase: 'grab', rules: DEFAULT_RULES, drinking: ['jumbuck-5'], peek: null })));
  void viewFor;
}

done();
