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
  startGame, applyAction, getValidActions, describeEvent, makeRng, rngPick, VARIANTS, DEFAULT_RULES, fullDeck, cardFace, viewFor,
} from '../src/engine/index.js';

const { check, done } = suite('ui-node');
const BAD = /undefined|NaN|\[object/;

// ---------- art ids against the manifest ----------
{
  const manifest = JSON.parse(fs.readFileSync(new URL('../assets/manifest.json', import.meta.url), 'utf8'));
  const ids = new Set(manifest.assets.map((a) => a.id));
  check('assets: every built-in art id is in the manifest', builtInIds().every((id) => ids.has(id)), builtInIds().filter((id) => !ids.has(id)).join(','));
  check('assets: all 55 cards resolve to a face in the manifest', fullDeck().every((c) => ids.has(cardFace(c))));
  check('assets: the three Troopers share one face', cardFace('trooper-1') === 'card-trooper' && cardFace('trooper-3') === 'card-trooper');
  check('assets: the files named by the manifest exist', manifest.assets.every((a) => fs.existsSync(new URL(`../assets/${a.file}`, import.meta.url))));
  check('assets: every manifest id the UI needs has a built-in entry', ['hero-wide', 'key-art-main', 'card-back', 'billabong', 'tucker-bag', 'tricks-pile', 'table-texture', 'favicon', 'avatar-1', 'avatar-5', 'badge-yellow', 'badge-trooper', 'icon-trooper'].every((id) => builtInIds().includes(id)));
  useManifest(manifest);
  check('assets: assetUrl resolves a face and a badge', assetUrl('card-yellow-7') === 'assets/cards/card-yellow-7.webp' && assetUrl('badge-blue') === 'assets/badge-blue.webp');
  check('assets: a Trooper card image uses the shared face', /card-trooper\.webp/.test(cardImg('trooper-2')));
  check('assets: an unknown id gives a text chip, not a broken image', /asset-chip/.test(img('nope', { label: 'Nope' })) && !/<img/.test(img('nope')));
}

// ---------- sentences ----------
{
  const names = ['Mia', 'Sam', 'Ann', 'Bo'];
  // Mia leads Red 7. Sam has no Red and trumps with Jumbuck 4 (hand held via position), wins banking the Jumbuck.
  const g = position({
    hands: [['red-7', 'red-1', 'yellow-1'], ['jumbuck-4', 'blue-2', 'yellow-2'], ['red-2', 'blue-3', 'yellow-3'], ['red-9', 'blue-4', 'yellow-4']],
    leader: 0, line: ['trooper-1'],
  });
  const ev = play(g, 'red-7', 'jumbuck-4', 'red-2', 'red-9');
  const won = ev.find((e) => e.type === 'trick-won');
  const s = trickSentence(g.tricks[0], won, names);
  check('sentence: a trump win names the void, the trump and the sheep banked', /^Mia led Red 7; Sam had no Red and trumped with Jumbuck 4 and wins, banking 1 sheep; Ann followed with Red 2; Bo followed with Red 9\.$/.test(s), s);
  check('banner: says who won with what and the sheep banked', winnerBanner({ winner: 1, card: 'jumbuck-4', jumbucks: 2, byJumbuck: true }, names) === 'Sam wins with Jumbuck 4 (trump), banking 2 sheep');
  check('banner: a Trooper-only trick has no winner', /nobody wins/.test(winnerBanner({ winner: null }, names)));
}
{
  const names = ['You', 'Sam', 'Ann'];
  const g = position({ players: 3, hands: [['red-9', 'red-1'], ['trooper-1', 'blue-3'], ['red-3', 'red-4']], leader: 0, line: [] });
  const ev = play(g, 'red-9', 'T', 'red-3');
  const won = ev.find((e) => e.type === 'trick-won');
  const s = trickSentence(g.tricks[0], won, names);
  check('sentence: second person for You, a Trooper counts the line', /^You led Red 9 and win; Sam played a Trooper \(1 on the line\); Ann followed with Red 3\.$/.test(s), s);
  const g2 = position({ players: 2, hands: [['trooper-1', 'trooper-2'], ['trooper-3']], leader: 0, line: [] });
  const ev2 = play(g2, 'T');
  const w2 = ev2.find((e) => e.type === 'trick-won');
  check('sentence: a trick of Troopers only', w2 && w2.winner === null && /Nothing but Troopers, so nobody wins the trick\.$/.test(trickSentence(g2.handLog[0].tricks[0], w2, ['A', 'B'])));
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
  let cardChecks = 0; let mutated = 0; let finalMismatch = 0; let openMismatch = 0; let troopers = 0; let leads = 0; let grabChecks = 0; let grabMismatch = 0; let grabEnds = 0;
  const configs = [{}, { DRINKING: '2' }, { TROOPER_PLAY: 'void' }, { THIRD_TWIST: 'hidden' }];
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
          if (pv.kind === 'trooper') troopers++;
          if (pv.kind === 'lead') leads++;
          cardChecks++;
          const copy = JSON.parse(before);
          const events = applyAction(copy, a);
          const trickN = state.trick ? state.trick.n : state.trickNo + 1;
          const won = events.find((e) => e.type === 'trick-won' && e.handNo === state.handNo && e.trickNo === trickN);
          if (pv.final) {
            if (!won || (won.winner === state.toAct) !== pv.wins || won.winner !== pv.winnerSeat) finalMismatch++;
          } else if (won || (pv.kind !== 'trooper' && pv.remaining < 1)) openMismatch++;
        }
        applyAction(state, rngPick(rng, getValidActions(state)));
      }
    }
  }
  check('hints: clone-and-apply never mutates the state', mutated === 0);
  check('hints: a decided trick agrees with the engine (winner)', cardChecks > 1000 && finalMismatch === 0, `${cardChecks} checks, ${finalMismatch} mismatches`);
  check('hints: an open trick has plays still to come, Troopers and leads are classed', openMismatch === 0 && troopers > 50 && leads > 100, `${openMismatch} open mismatches, ${troopers} troopers, ${leads} leads`);
  check('hints: a grab option agrees with the engine on whether the hand ends', grabChecks > 100 && grabMismatch === 0, `${grabChecks} checks, ${grabMismatch} mismatches, ${grabEnds} ending`);
}
{
  // A grab on the hand's last trick (the third Trooper): the sheep would be caught at once.
  const g = position({
    hands: [['red-9', 'yellow-1'], ['trooper-3', 'blue-1'], ['red-2', 'blue-2'], ['red-3', 'blue-3']],
    leader: 0, line: ['trooper-1', 'trooper-2'], drinking: ['jumbuck-5'], pile: ['jumbuck-6'],
  });
  const before = JSON.stringify(g);
  const pvT = previewCard(g, 'red-9');
  play(g, 'red-9');
  const tp = previewCard(g, 'trooper-3');
  check('hints: the third Trooper says it ends the hand', tp && tp.kind === 'trooper' && tp.thirdEnds && tp.line === 3 && /third Trooper: the hand ends after this trick/.test(previewText(tp, ['A', 'B', 'C', 'D'])), JSON.stringify(tp));
  check('hints: a lead is classed as a lead', pvT && pvT.kind === 'lead');
  play(g, 'T', 'red-2', 'red-3');
  check('grab step: phase grab, seat 0 decides', g.phase === 'grab' && g.toAct === 0);
  const grab = previewGrab(g, { type: 'grab', card: 'jumbuck-5' });
  const leave = previewGrab(g, { type: 'leave' });
  check('grab hint: grabbing on the last trick is caught at once and costs 3', grab.ends && grab.caughtOwn.includes('jumbuck-5') && grab.endPrice === 3, JSON.stringify(grab));
  check('grab hint: the warning says the hand is ending', /This hand is ending/.test(grabWarning([grab, leave])) && /will be caught, and it costs you 3 points/.test(grabHintText(grab)), grabHintText(grab));
  check('grab hint: leaving ends the hand with nobody caught for it', leave.ends && leave.caughtOwn.length === 0 && /hand ends now/.test(grabHintText(leave)));
  void before;
}
{
  // A mid-hand grab: no warning, the price now is spelled out.
  const g = position({ hands: [['red-9', 'yellow-1', 'blue-1'], ['red-2', 'blue-2', 'blue-3'], ['red-3', 'blue-4', 'blue-5'], ['red-4', 'blue-6', 'blue-7']], leader: 0, line: ['trooper-1'], drinking: ['jumbuck-5'], pile: ['jumbuck-6'] });
  play(g, 'red-9', 'red-2', 'red-3', 'red-4');
  const grab = previewGrab(g, { type: 'grab', card: 'jumbuck-5' });
  check('grab hint: a mid-hand grab is not ending and names the price now', !grab.ends && grab.price === 1 && grabWarning([grab]) === '' && /costs 1 point now/.test(grabHintText(grab)), grabHintText(grab));
}

// ---------- the table model: events land exactly on the live state ----------
{
  const CONFIGS = [
    { rules: {} }, { rules: { DRINKING: '2' } }, { rules: { TROOPER_PLAY: 'void' } }, { rules: { HAND_END: 'all-clear' } },
    { rules: { THIRD_TWIST: 'hidden' } }, { rules: { PENALTY: 'third-4', BANK: '2' } }, { rules: { DRINKING: '2', HAND_END: 'all-clear' } },
  ];
  let actions = 0; let drift = 0; let firstDrift = ''; let framesBad = 0; let modals = 0; let handEnds = 0; let decided = 0; let tricks = 0; let games = 0; let grabFrames = 0; let troopFrames = 0; let grabs = 0;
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
            if (frames.length) board = frames[frames.length - 1].board;
            const live = boardFromState(state, humans);
            if (!sameBoard(board, live)) { drift++; if (!firstDrift) firstDrift = `${JSON.stringify(cfg.rules)} seed ${seed} p${players}: ${diffKeys(board, live)}`; board = live; }
            for (const f of frames) {
              if (f.hold === Infinity && !f.modal) framesBad++;
              if (f.modal) modals++;
              if (f.kind === 'decided') { decided++; if (!f.board.trick || !f.board.banner || f.board.trick.winner === undefined) framesBad++; }
              if (f.kind === 'resolve') { tricks++; if (!f.log || !/\.$/.test(f.log)) framesBad++; }
              if (f.kind === 'grab') grabFrames++;
              if (f.kind === 'trooper') troopFrames++;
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
  check('board: frames are well formed (a decided beat per trick, one modal per hand end, grab and Trooper frames)', framesBad === 0 && modals === handEnds && handEnds > 100 && decided === tricks && tricks > 1000 && grabFrames > 100 && troopFrames > 100 && grabs > 50, `bad ${framesBad}, modals ${modals}, hand ends ${handEnds}, decided ${decided}, tricks ${tricks}, grab ${grabFrames}, trooper ${troopFrames}, grabbed ${grabs}`);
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
        if (endFrame.board.line < 1 && events.find((e) => e.type === 'hand-ended').endReason === 'troopers') ok = false;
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
  check('landing: the rule book link points at the v4 PDF and the file exists', RULEBOOK_URL === 'rules/waltzing-matilda-rule-book-v4.pdf' && html.includes(`href="${RULEBOOK_URL}"`) && fs.existsSync(new URL(`../${RULEBOOK_URL}`, import.meta.url)));
  check('landing: the watch-the-bots hint', /Set every seat to a bot to watch a game/.test(html));
  check('landing: seats for 2 to 5 players, names editable', [0, 1, 2, 3, 4].every((i) => html.includes(`name="type${i}"`) && html.includes(`name="name${i}"`)) && ['2', '3', '4', '5'].every((n) => html.includes(`name="players" value="${n}"`)));
  check('landing: credits and no email', /Game design: Dean Morris/.test(html) && !/@/.test(html.replace(/<svg[\s\S]*?<\/svg>/g, '')));
  check('landing: How to play covers the theft, the troopers and the reckoning', ['The theft', 'The troopers', 'The reckoning'].every((t) => howToPlayHtml().includes(t)) && !BAD.test(html));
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
  let blocked = 0; let blockedWithReason = 0; let hinted = 0; let legalSeen = 0; let guard = 0; let htmlBad = 0; let turns = 0; let grabScreens = 0; let grabButtons = 0; let troopersShown = 0;
  while (!ctl.isFinished() && guard++ < 4000) {
    ctl.runBots();
    if (ctl.isFinished()) break;
    const board = boardFromState(ctl.state, ctl.humanSeats);
    const vm = makeVm({ ctl, ui, board, log: [{ text: 'x', kind: 'info' }] });
    turns++;
    if (ctl.state.phase === 'play') {
      for (const c of vm.hand) {
        if (vm.reasons.get(c)) { blocked++; if (/must follow|Lead a camp|must lead/.test(vm.reasons.get(c))) blockedWithReason++; } else { legalSeen++; if (vm.hints.get(c)) hinted++; }
        if (c.startsWith('trooper-')) troopersShown++;
      }
    } else {
      grabScreens++;
      const gb = handBoxHtml(vm);
      if (/data-action="decide"/.test(gb) && /Leave it drinking/.test(gb) && /The risk:/.test(gb)) grabButtons++;
      if (!vm.grabHints.length || vm.grabHints.some((h) => !h)) htmlBad++;
    }
    const out = [tableHtml(vm), handBoxHtml(vm), sideHtml(vm), statusHtml(vm), trooperHtml(vm), billabongHtml(vm)].join('');
    if (BAD.test(out)) htmlBad++;
    if (!vm.myTurn || !vm.hand.length) htmlBad++;
    ctl.play(rngPick(rng, ctl.legalActions()));
  }
  check('lone human: illegal cards carry a reason, legal cards a hint', blocked > 5 && blockedWithReason === blocked && hinted === legalSeen, `${blocked} blocked, ${hinted}/${legalSeen} hinted`);
  check('lone human: the grab step shows Grab / Leave it buttons and the risk reminder', grabScreens >= 3 && grabButtons === grabScreens, `${grabButtons}/${grabScreens}`);
  check('screens render without undefined/NaN at every human decision', htmlBad === 0 && turns > 30, `${htmlBad} bad in ${turns}`);
  check('lone human: Troopers appear in the hand', troopersShown > 0);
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
  check('prompt: holding the suit led you must follow, or play a Trooper', /Red was led\. You hold Red, so you must follow suit, or play a Trooper instead\./.test(turnPrompt(mkv(['red-4', 'red-6', 'trooper-1', 'blue-1'], 'red'))));
  check('prompt: the Trooper option vanishes under the playtest rule', /so you must follow suit\.$/.test(turnPrompt(mkv(['red-4', 'red-6', 'trooper-1', 'blue-1'], 'red', { TROOPER_PLAY: 'void' }))));
  check('prompt: void with a Jumbuck says it is trump', /no Red\. Play anything\. A Jumbuck is trump/.test(turnPrompt(mkv(['jumbuck-4', 'blue-2'], 'red'))));
  check('prompt: void and no Jumbuck says you cannot win', /cannot win this trick/.test(turnPrompt(mkv(['blue-2', 'blue-3'], 'red'))));
  check('prompt: a Trooper lead leaves the suit open', /Trooper was led, so no suit is set yet/.test(turnPrompt(mkv(['blue-2', 'red-3'], null))));
  check('waiting text: a bot deciding about the jumbuck', /deciding about the drinking jumbuck/.test(waitingText({ phase: 'grab', toAct: 1 }, ['You', 'Bot'], ['human', 'easy'])));
  check('turn prompt in the grab step names the drinking jumbuck', /Grab Jumbuck 5 into your tucker bag/.test(turnPrompt({ phase: 'grab', rules: DEFAULT_RULES, drinking: ['jumbuck-5'], peek: null })));
  void viewFor;
}

done();
