// stats-node.mjs - local stats store, CSV/JSON export, the stats summary, the analytics parameter
// whitelist and the bug-report snapshot, all in Node (fake localStorage, stubbed window.gtag).
// Semantics: PERMANENTLY GREEN. Exit 1 on any failure. Run: node tests/stats-node.mjs

import { suite } from './lib.mjs';
import { createController } from '../src/ui/controller.js';
import { botLevels } from '../src/bots/index.js';
import { VARIANTS } from '../src/engine/index.js';
import {
  createStatsStore, createRecorder, toCsv, toJson, csvCell, CSV_COLUMNS, summarise, exportFilename, gameToRow,
  STORE_KEY, MAX_GAMES, STORE_VERSION, EDITION, normaliseRecord,
} from '../src/ui/stats-store.js';
import { statsHtml } from '../src/ui/stats-view.js';
import * as analytics from '../src/ui/analytics.js';
import { buildReport, logAction, logEvent, _resetLogs, archiveReport, loadArchive, ARCHIVE_MAX, BUG_REPORT_EMAIL } from '../src/ui/bug-report.js';

const { check, done } = suite('stats-node');

// ---------- helpers ----------
function fakeStorage() {
  const m = new Map();
  return { m, getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => { m.set(k, String(v)); }, removeItem: (k) => { m.delete(k); } };
}
const throwing = () => { throw new Error('blocked'); };

/** Minimal RFC 4180 parser for the round trip. */
function parseCsv(text) {
  const rows = [];
  let row = []; let cell = ''; let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(cell); cell = ''; } else if (c === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; } else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

const offered = new Set(botLevels().filter((l) => l.offered !== false).map((l) => l.id));
const lvl = (l) => (offered.has(l) ? l : 'easy');

/** Plays the game out: bots by runBots(), humans take the first legal action. Stops early after `stopAfterTricks`. */
function drive(ctl, stopAfterTricks = Infinity) {
  for (let guard = 0; guard < 5000 && !ctl.isFinished(); guard++) {
    if (ctl.state.measures.tricks >= stopAfterTricks) return;
    if (ctl.isBotTurn()) ctl.stepBot();
    else ctl.play(ctl.legalActions()[0]);
  }
}

/**
 * A mirror of main.js (sessionInfo + fireEventHooks): same hooks, same info shape, driven from the
 * controller. seats: [{ type, name }]. Returns the controller.
 */
function runSession({ seats, rules = {}, seed, stopAfterTricks }, hooks) {
  const ctl = createController({ seats, rules, seed });
  const startedAt = Date.now();
  const info = () => ({
    seed: ctl.seed, players: ctl.seats.length, seats: ctl.seats.map((s) => ({ type: s.type, name: s.name })), names: [...ctl.names],
    humanSeats: [...ctl.humanSeats], rules: { ...ctl.state.rules }, rulesCode: ctl.state.rulesCode, handNo: ctl.state.handNo, startedAt, state: ctl.state,
  });
  let ended = false;
  ctl.subscribe(() => {
    const i = info();
    for (const ev of ctl.lastEvents) {
      if (ev.type === 'trick-won') hooks.onTrickEnd({ ...i, event: ev });
      else if (ev.type === 'hand-ended') hooks.onHandEnd({ ...i, event: ev, record: ctl.state.handLog[ev.handNo] });
      else if (ev.type === 'game-over' && !ended) { ended = true; hooks.onGameEnd({ ...i, result: ev, durationMs: Date.now() - startedAt }); }
    }
  });
  hooks.onGameStart(info());
  drive(ctl, stopAfterTricks);
  ctl.abandon = () => hooks.onGameAbandoned(info());
  return ctl;
}

const NONE = { onGameStart() {}, onTrickEnd() {}, onHandEnd() {}, onGameEnd() {}, onGameAbandoned() {} };

const VAR = { PENALTY: 'flat-2', BANK: '2' };
const VAR_CODE = 'pen-flat-2+bank-2';
const sumOf = (a) => a.reduce((x, y) => x + y, 0);

// ---------- store: append, cap, blocked storage ----------
{
  const st = fakeStorage();
  const store = createStatsStore(() => st);
  const rec = createRecorder(store);
  const hooks = { ...NONE, onGameStart: (i) => rec.gameStart(i), onGameEnd: (i) => rec.gameEnd(i) };
  runSession({ seats: [{ type: 'human', name: 'Zed' }, { type: lvl('medium') }, { type: 'easy' }, { type: 'easy' }], seed: 5 }, hooks);
  runSession({ seats: [{ type: 'easy' }, { type: 'easy' }, { type: 'easy' }], seed: 6, rules: VAR }, hooks);
  runSession({ seats: [{ type: 'human' }, { type: 'easy' }, { type: 'easy' }, { type: 'easy' }, { type: 'easy' }], seed: 7, rules: { THIRD_TWIST: 'hidden' } }, hooks);
  runSession({ seats: [{ type: 'easy' }, { type: 'easy' }], seed: 8, rules: { JUMBUCKS: '9' } }, hooks);
  const data = store.load();
  check('store: four games appended', data.games.length === 4, String(data.games.length));
  const [a, b, c, d2] = data.games;
  check('store: record header (edition 2: the 1s are the Troopers)', a.v === 1 && a.edition === 2 && b.edition === 2 && a.players === 4 && a.seed === '5' && !Number.isNaN(Date.parse(a.date)) && typeof a.id === 'string');
  check('store: standard game is rules_code std with the full rules object', a.rules_code === 'std' && Object.keys(a.rules).length === VARIANTS.length && a.rules.PENALTY === 'per-trooper' && a.rules.BANK === '1');
  check('store: variant game has its code and rules', b.rules_code === VAR_CODE && b.rules.PENALTY === 'flat-2' && b.rules.BANK === '2');
  check('store: hidden twist and 2p jumbuck count have their codes', c.rules_code === 'twist-hidden' && c.players === 5 && d2.players === 2 && d2.rules_code === 'jumb-9', `${c.rules_code} ${d2.rules_code}`);
  check('store: seats hold type, level, seat index; name only for a typed human name', a.seats.length === 4 && a.seats[0].type === 'human' && a.seats[0].level === null && a.seats[0].name === 'Zed' && a.seats[1].type === 'bot' && a.seats[1].level === lvl('medium') && a.seats[1].name === undefined && a.seats.every((s, i) => s.seat === i) && c.seats[0].name === undefined);
  check('store: one hand per player, one score row per hand, one score per seat', a.hands === 4 && c.hands === 5 && d2.hands === 2 && a.hand_scores.length === a.hands && a.hand_scores.every((h) => h.length === 4));
  check('store: totals equal the summed hand scores', a.totals.every((t, s) => t === a.hand_scores.reduce((x, h) => x + h[s], 0)) && b.totals.every((t, s) => t === b.hand_scores.reduce((x, h) => x + h[s], 0)));
  check('store: per-hand breakdown', a.hand_log.length === a.hands && a.hand_log.every((h, i) => ['troopers', 'out'].includes(h.end_reason) && h.tricks_won.length === 4 && h.sheep_banked.length === 4 && h.sheep_caught.length === 4 && h.scores.join() === a.hand_scores[i].join() && h.trooper_line >= 0 && h.trooper_line <= 4 && h.penalty >= 1 && h.penalty <= 4 && h.penalty === Math.max(1, h.trooper_line) && h.tricks >= 1));
  check('store: hand scores follow tricks + bank x value - caught x penalty', [a, b].every((g) => g.hand_log.every((h) => h.scores.every((x, s) => x === h.tricks_won[s] + h.sheep_banked[s] * Number(g.rules.BANK) - h.sheep_caught[s] * h.penalty))));
  check('store: ranking, winners and winning score agree', a.ranking.length === 4 && a.winners.every((s) => a.totals[s] === a.winning_score) && a.winning_score === Math.max(...a.totals) && a.ranking.filter((r) => r.rank === 1).length >= a.winners.length && a.ranking.every((r) => r.caught === a.caught[r.seat]));
  check('store: tricks and jumbuck tricks', a.tricks === sumOf(a.hand_log.map((h) => sumOf(h.tricks_won))) && a.jumbuck_tricks === sumOf(a.hand_log.map((h) => h.jumbuck_tricks)) && a.jumbuck_tricks <= a.tricks);
  check('store: sheep caught and grabbed', a.sheep_caught === sumOf(a.caught) && a.sheep_caught === sumOf(a.hand_log.map((h) => sumOf(h.sheep_caught))) && a.sheep_grabbed === sumOf(a.hand_log.map((h) => h.sheep_grabbed)) && a.sheep_grabbed >= 0);
  check('store: hands ended by a line of three or more and by running out add up', a.trooper_ends + a.out_ends === a.hands && a.trooper_ends === a.hand_log.filter((h) => h.end_reason === 'troopers').length && b.trooper_ends + b.out_ends === b.hands);
  check('store: margin and tie flags are consistent', a.margin >= 0 && (!a.tied_on_total || a.margin === 0) && (!a.tiebreak_used || a.tied_on_total));
  check('store: duration recorded', Number.isInteger(a.seconds) && a.seconds >= 0);
  check('store: stored under the versioned key', st.m.has(STORE_KEY) && JSON.parse(st.m.get(STORE_KEY)).v === 1 && STORE_KEY === 'waltzing-matilda-stats-v1');

  // cap
  const big = fakeStorage();
  const capStore = createStatsStore(() => big);
  for (let i = 0; i < MAX_GAMES + 25; i++) capStore.addGame({ ...a, seconds: i });
  const loaded = capStore.load();
  check('store: capped at MAX_GAMES, oldest dropped', loaded.games.length === MAX_GAMES && loaded.games[0].seconds === 25 && loaded.games[MAX_GAMES - 1].seconds === MAX_GAMES + 24);

  // summary
  const sum = summarise(data.games);
  check('summary: totals add up', sum.total === 4 && sum.allTotal === 4);
  check('summary: seat kinds add up to every seat played', Object.values(sum.byKind).reduce((x, k) => x + k.seats, 0) === 4 + 3 + 5 + 2);
  check('summary: seat position counts add up', sum.bySeat.reduce((x, p) => x + p.seats, 0) === 14 && sum.bySeat[0].seats === 4 && sum.bySeat[4].seats === 1);
  check('summary: wins by kind equal winners over games', Object.values(sum.byKind).reduce((x, k) => x + k.wins, 0) === data.games.reduce((x, g) => x + g.winners.length, 0));
  check('summary: split by player count', Object.keys(sum.byPlayers).join() === '2,3,4,5' && sum.byPlayers[4].games === 1 && sum.byPlayers[4].hands === 16);
  const allScores = data.games.flatMap((g) => g.hand_scores.flat());
  check('summary: average score per hand matches the records', Math.abs(sum.avgScorePerHand - allScores.reduce((x, y) => x + y, 0) / allScores.length) < 1e-9);
  check('summary: sheep and trooper totals match the records', sum.sheep.hands === 4 + 3 + 5 + 2 && sum.sheep.trooperEnds === data.games.reduce((x, g) => x + g.trooper_ends, 0) && sum.sheep.caught === data.games.reduce((x, g) => x + g.sheep_caught, 0) && sum.sheep.grabbed === data.games.reduce((x, g) => x + g.sheep_grabbed, 0));
  check('summary: by-rules table has a row per code with counts', sum.byRules.length === 4 && sum.byRules[0].code === 'std' && sum.byRules.reduce((x, r) => x + r.games, 0) === 4);
  const only = summarise(data.games, VAR_CODE);
  check('summary: filter by rules_code keeps only those games, by-rules stays whole', only.total === 1 && only.allTotal === 4 && only.byRules.length === 4 && only.byPlayers[3].games === 1);
  check('summary: human v bot-level rows', sum.humanVs[lvl('medium')].games >= 1 && sum.humanVs.easy.games >= 1);
  const html = statsHtml(data);
  check('view: stats html names every rules code and the section headings', ['std', VAR_CODE, 'twist-hidden', 'jumb-9', 'Win rate by seat type', 'Win rate by seat position', 'Scores by player count', 'Sheep and Troopers', 'Ties and the tiebreak'].every((t) => html.includes(t)));
  check('view: filter select offered with 2+ codes; filtered view says so', html.includes('data-action="stats-filter"') && statsHtml(data, VAR_CODE).includes(`under ${VAR_CODE}`));
  check('view: empty state and corrupt records', /No games recorded yet/.test(statsHtml({ games: [] })) && /No games recorded yet/.test(statsHtml({ games: [null, 3, {}] })));
  check('view: a typed name never appears in the stats screen', !html.includes('Zed'));

  // exports
  const csv = toCsv(data.games);
  const rows = parseCsv(csv);
  const col = (name) => CSV_COLUMNS.indexOf(name);
  check('csv: header then one row per game', rows.length === 5 && rows[0].join(',') === CSV_COLUMNS.join(','));
  check('csv: every row has the header width', rows.every((r) => r.length === CSV_COLUMNS.length));
  check('csv: has a rule column per variant and rules_code', VARIANTS.every((v) => col(`rule_${v.name.toLowerCase()}`) > 0) && rows[2][col('rules_code')] === VAR_CODE && rows[2][col('rule_penalty')] === 'flat-2' && rows[2][col('rule_bank')] === '2');
  check('csv: values round-trip', rows[1][col('players')] === '4' && rows[1][col('seed')] === '5' && rows[1][col('seat1_type')] === 'human' && rows[1][col('seat1_name')] === 'Zed' && rows[1][col('seat2_type')] === lvl('medium') && rows[1][col('seat5_type')] === '' && Number(rows[1][col('winning_score')]) === a.winning_score && Number(rows[1][col('tricks')]) === a.tricks);
  check('csv: sheep, trooper ends and totals', Number(rows[1][col('sheep_caught')]) === a.sheep_caught && Number(rows[1][col('sheep_grabbed')]) === a.sheep_grabbed && Number(rows[1][col('trooper_ends')]) === a.trooper_ends && rows[1][col('totals')] === a.totals.join(' ') && rows[1][col('caught_by_seat')] === a.caught.join(' ') && rows[1][col('hand_scores')].split('|').length === 4 && rows[3][col('hand_scores')].split('|').length === 5 && rows[1][col('hand_end_reasons')].split(' ').length === 4);
  check('csv: winners are 1-based seats', rows[1][col('winner_seats')] === a.winners.map((s) => s + 1).join(' '));
  check('csv: LF only (no CR)', !csv.includes('\r'));
  check('csv: quoting', csvCell('a,b') === '"a,b"' && csvCell('say "hi"') === '"say ""hi"""' && csvCell('x\ny') === '"x\ny"' && csvCell(null) === '' && csvCell(3) === '3');
  check('csv: awkward value survives parse', parseCsv(toCsv([{ ...a, seats: [{ seat: 0, type: 'human', level: null, name: 'a,"b"\nc' }, ...a.seats.slice(1)] }]))[1][col('seat1_name')] === 'a,"b"\nc');
  check('csv: gameToRow width matches', gameToRow(a).length === CSV_COLUMNS.length);
  const json = JSON.parse(toJson(data));
  check('json: valid, has every record and the schema', json.schema === 1 && json.game === 'waltzing-matilda' && json.games.length === 4 && JSON.stringify(json.games) === JSON.stringify(data.games));
  check('filename: waltzing-matilda-stats-YYYY-MM-DD', exportFilename('csv', new Date(2026, 10, 4)) === 'waltzing-matilda-stats-2026-11-04.csv');

  // clear
  store.clear();
  check('store: clear empties', store.load().games.length === 0 && !st.m.has(STORE_KEY));
}

// ---------- E42: edition scheme for records from the old three-Trooper rules ----------
{
  // A record as the old build wrote it: no `edition`, rules_code 'std'. Take a real new record as the template and strip the edition.
  const tmpl = (() => {
    const st = fakeStorage();
    const store = createStatsStore(() => st);
    const rec = createRecorder(store);
    runSession({ seats: [{ type: 'human', name: 'Old' }, { type: 'easy' }, { type: 'easy' }], seed: 31 }, { ...NONE, onGameStart: (i) => rec.gameStart(i), onGameEnd: (i) => rec.gameEnd(i) });
    return store.load().games[0];
  })();
  const oldRec = (extra = {}) => { const o = JSON.parse(JSON.stringify(tmpl)); delete o.edition; return { ...o, ...extra }; };
  const st = fakeStorage();
  st.setItem(STORE_KEY, JSON.stringify({ v: 1, games: [oldRec({ id: 'old1', seed: 'o1' }), oldRec({ id: 'old2', seed: 'o2', rules_code: 'pen-flat-2', rules: { ...tmpl.rules, PENALTY: 'flat-2', TROOPER_PLAY: 'void' } })] }));
  const store = createStatsStore(() => st);
  const loaded = store.load();
  check('E42 old records load: still present, edition 1, labelled v1-std / v1-pen-flat-2 (no edition field in storage before)', loaded.games.length === 2 && loaded.games.every((g) => g.edition === 1) && loaded.games[0].rules_code === 'v1-std' && loaded.games[1].rules_code === 'v1-pen-flat-2');
  check('E42 STORE_VERSION is NOT bumped and the key is unchanged (a bump would make load() return empty and the next save overwrite the history)', STORE_VERSION === 1 && STORE_KEY === 'waltzing-matilda-stats-v1' && EDITION === 2);
  check('E42 loading twice gives the same labels (idempotent: no v1-v1-)', JSON.stringify(store.load().games) === JSON.stringify(loaded.games) && normaliseRecord(normaliseRecord({ ...oldRec() })).rules_code === 'v1-std');
  const rec = createRecorder(store);
  runSession({ seats: [{ type: 'human' }, { type: 'easy' }, { type: 'easy' }], seed: 32 }, { ...NONE, onGameStart: (i) => rec.gameStart(i), onGameEnd: (i) => rec.gameEnd(i) });
  const after = store.load();
  check('E42 add a game and reload: the old records are still there under v1- codes; the new record is std, edition 2', after.games.length === 3 && after.games[0].id === 'old1' && after.games[0].rules_code === 'v1-std' && after.games[1].rules_code === 'v1-pen-flat-2'
    && after.games[2].rules_code === 'std' && after.games[2].edition === 2 && after.games.slice(0, 2).every((g) => g.edition === 1));
  check('E42 the file in storage still has v 1 and keeps every old game after the save', JSON.parse(st.m.get(STORE_KEY)).v === 1 && JSON.parse(st.m.get(STORE_KEY)).games.length === 3);
  const sum = summarise(after.games);
  check('E42 the "all" summary covers edition 2 only (1 game), while allTotal counts what is stored (3) and the old games are counted apart', sum.total === 1 && sum.currentTotal === 1 && sum.allTotal === 3 && sum.oldTotal === 2 && sum.byPlayers[3].games === 1);
  check('E42 the old games stay as their own rows in the by-rules table, std first', sum.byRules.map((r) => r.code).join() === 'std,v1-std,v1-pen-flat-2' && sum.byRules.every((r) => r.games === 1) && sum.codes.length === 3);
  const oldOnly = summarise(after.games, 'v1-std');
  check('E42 the old rows can be chosen as a filter: v1-std gives the one old std game, and its sheep totals are its own', oldOnly.total === 1 && oldOnly.allTotal === 3 && oldOnly.sheep.hands === tmpl.hands);
  check('E42 summarise() on raw old records (never through load) labels them too', summarise([oldRec(), oldRec()], 'all').total === 0 && summarise([oldRec(), oldRec()], 'v1-std').total === 2);
  check('E42 old records export to CSV without throwing, with the v1- code', (() => { const rows = parseCsv(toCsv(after.games)); return rows.length === 4 && rows[1][CSV_COLUMNS.indexOf('rules_code')] === 'v1-std' && rows[3][CSV_COLUMNS.indexOf('rules_code')] === 'std'; })());
  check('E42 the stats html still renders (does not throw) with old and new records; its old-rules wording is for the UI work', (() => { try { return typeof statsHtml(after) === 'string'; } catch { return false; } })());
}

// ---------- store: blocked / throwing storage ----------
{
  const bad = createStatsStore(throwing);
  let ok = true;
  try {
    ok = bad.addGame({ x: 1 }) === false && bad.load().games.length === 0 && bad.clear() === false;
  } catch { ok = false; }
  check('blocked storage: nothing throws, store forgets', ok);
  const nul = createStatsStore(() => null);
  check('null storage tolerated', nul.addGame({}) === false && nul.load().games.length === 0);
  const half = fakeStorage();
  half.setItem = () => { throw new Error('QuotaExceededError'); };
  check('quota error tolerated', createStatsStore(() => half).addGame({}) === false);
  const corrupt = fakeStorage();
  corrupt.setItem(STORE_KEY, '{not json');
  check('corrupt data reads as empty and can be overwritten', createStatsStore(() => corrupt).load().games.length === 0 && createStatsStore(() => corrupt).addGame({ a: 1 }) === true);
  const wrongVer = fakeStorage();
  wrongVer.setItem(STORE_KEY, JSON.stringify({ v: 99, games: [{}] }));
  check('unknown schema version ignored', createStatsStore(() => wrongVer).load().games.length === 0);

  // a whole session with throwing storage still plays to the end
  const rec = createRecorder(bad);
  const ctl = runSession({ seats: [{ type: 'easy' }, { type: 'easy' }, { type: 'easy' }], seed: 3 }, { ...NONE, onGameStart: (i) => rec.gameStart(i), onGameEnd: (i) => rec.gameEnd(i) });
  check('blocked storage: game still finishes', ctl.isFinished());
}

// ---------- analytics ----------
{
  const calls = [];
  globalThis.window = { gtag: (...a) => calls.push(a), addEventListener() {} };
  analytics._reset();
  const hooks = {
    onGameStart: (i) => analytics.trackGameStart(i), onTrickEnd: (i) => analytics.trackTrickEnd(i), onHandEnd: (i) => analytics.trackHandEnd(i),
    onGameEnd: (i) => analytics.trackGameEnd(i), onGameAbandoned: () => analytics.trackGameAbandoned(),
  };
  const g1 = runSession({ seats: [{ type: 'human', name: 'Secret Name' }, { type: lvl('medium') }, { type: 'easy' }, { type: 'easy' }], seed: 11 }, hooks);
  const g2 = runSession({ seats: [{ type: 'easy' }, { type: 'easy' }, { type: 'easy' }], seed: 12, rules: { BANK: '2' } }, hooks);
  analytics.trackStatsViewed(); analytics.trackStatsExported(); analytics.trackRulesOpened();
  analytics.trackVariantChanged({ name: 'BANK', value: '2', players: 4, rulesCode: 'bank-2' });
  const names = calls.map((c) => c[1]);
  check('analytics: every call is an event with an object', calls.every((c) => c[0] === 'event' && c[2] && typeof c[2] === 'object'));
  for (const n of ['game_start', 'hand_end', 'game_end', 'stats_viewed', 'stats_exported', 'rules_opened', 'variant_changed']) check(`analytics: ${n} fired`, names.includes(n));
  check('analytics: every event name is known', names.every((n) => analytics.EVENT_NAMES.includes(n)));
  const allKeys = new Set(calls.flatMap((c) => Object.keys(c[2])));
  check('analytics: params are a subset of the whitelist', [...allKeys].every((k) => analytics.ALLOWED_PARAMS.includes(k)), [...allKeys].join(','));
  check('analytics: whitelist is the 16 Daruma names plus 3 new', analytics.ALLOWED_PARAMS.length === 19 && ['sheep_caught', 'sheep_grabbed', 'trooper_end'].every((k) => analytics.ALLOWED_PARAMS.includes(k)));
  check('analytics: values are numbers or short tokens only', calls.every((c) => Object.values(c[2]).every((v) => typeof v === 'number' || /^[A-Za-z0-9_,.+-]{1,60}$/.test(v))));
  check('analytics: typed name never sent', !JSON.stringify(calls).includes('Secret'));

  const gs = calls.filter((c) => c[1] === 'game_start').map((c) => c[2]);
  check('analytics: game_start params', gs[0].game_name === 'waltzing-matilda' && gs[0].player_count === 4 && gs[0].human_players === 1 && gs[0].bot_players === 3 && gs[0].bot_levels === [lvl('medium'), 'easy', 'easy'].sort().join(',') && gs[0].rules_code === 'e2-std', JSON.stringify(gs[0]));
  check('analytics: game_start carries rules_code and "none" humans reads right', gs[1].rules_code === 'e2-bank-2' && gs[1].human_players === 0 && gs[1].bot_levels === 'easy,easy,easy');
  const he = calls.filter((c) => c[1] === 'hand_end').map((c) => c[2]);
  check('analytics: one hand_end per hand, numbered from 1', he.filter((h) => h.player_count === 4).map((h) => h.hand_number).join() === '1,2,3,4' && he.filter((h) => h.player_count === 3).length === 3);
  check('analytics: hand_end carries tricks, trooper_end, sheep and a duration', he.every((h) => h.tricks >= 1 && /^(yes|no)$/.test(h.trooper_end) && Number.isInteger(h.sheep_caught) && h.sheep_caught >= 0 && Number.isInteger(h.sheep_grabbed) && Number.isInteger(h.duration_seconds)));
  const s1 = g1.state; const r1 = s1.result;
  const h4 = he.filter((h) => h.player_count === 4);
  check('analytics: hand_end matches the hand records', h4.every((h, i) => h.trooper_end === (s1.handLog[i].endReason === 'troopers' ? 'yes' : 'no') && h.sheep_caught === sumOf(s1.handLog[i].sheepCaught) && h.sheep_grabbed === s1.handLog[i].sheepGrabbed && h.tricks === s1.handLog[i].tricks.length));
  const ge = calls.filter((c) => c[1] === 'game_end').map((c) => c[2]);
  check('analytics: game_end fires once per game', ge.length === 2);
  const wk = r1.shared ? 'shared' : (r1.winners[0] === 0 ? 'human' : ge[0].winner_seat_type);
  check('analytics: game_end result summary matches the game', ge[0].winning_score === r1.winningScore && ge[0].winning_margin === r1.margin && ge[0].tiebreak_used === (r1.tiebreakUsed ? 'yes' : 'no') && ge[0].winner_seat_type === wk && ge[0].tricks === s1.measures.tricks && ge[0].hands === 4 && Number.isInteger(ge[0].duration_seconds), JSON.stringify(ge[0]));
  check('analytics: game_end sheep totals match the measures', ge[0].sheep_caught === s1.measures.sheepCaught && ge[0].sheep_grabbed === s1.measures.sheepGrabbed && ge[0].sheep_caught === h4.reduce((x, h) => x + h.sheep_caught, 0));
  check('analytics: human_rank is the best human rank; absent with no humans', ge[0].human_rank === r1.ranking.find((r) => r.seat === 0).rank && ge[1].human_rank === undefined);
  check('analytics: trump_trick_pct is the share of tricks won by a Jumbuck', ge[0].trump_trick_pct === Math.round((100 * s1.measures.jumbuckTricks) / s1.measures.tricks) && ge[0].trump_trick_pct >= 0 && ge[0].trump_trick_pct <= 100);
  check('analytics: winner_seat_type is a seat kind or shared', ge.every((g) => ['human', 'easy', 'medium', 'hard', 'shared'].includes(g.winner_seat_type)), ge.map((g) => g.winner_seat_type).join());
  check('analytics: other events carry no result params', calls.filter((c) => c[1] !== 'game_end').every((c) => Object.keys(c[2]).every((k) => !['winner_seat_type', 'winning_score', 'winning_margin', 'tiebreak_used', 'human_rank', 'trump_trick_pct'].includes(k))));
  check('analytics: trooper_end only on hand_end', calls.filter((c) => c[1] !== 'hand_end').every((c) => !('trooper_end' in c[2])));
  const ve = calls.find((c) => c[1] === 'variant_changed')[2];
  check('analytics: variant_changed sends only game, player count and the code', JSON.stringify(Object.keys(ve).sort()) === JSON.stringify(['game_name', 'player_count', 'rules_code']) && ve.rules_code === 'e2-bank-2');
  check('analytics: stats events carry only the game name', ['stats_viewed', 'stats_exported', 'rules_opened'].every((n) => JSON.stringify(calls.find((c) => c[1] === n)[2]) === '{"game_name":"waltzing-matilda"}'));
  check('analytics: the variant game finished', g2.isFinished());
  check('analytics: every rules_code sent (start, hand_end, game_end, variant_changed) is an e2- code, so reports never blend editions',
    calls.filter((c) => c[2].rules_code !== undefined).length >= 4 && calls.every((c) => c[2].rules_code === undefined || /^e2-/.test(c[2].rules_code)) && analytics.editionCode('pen-flat-2+bank-2') === 'e2-pen-flat-2+bank-2' && analytics.editionCode() === 'e2-std'
    && analytics.clean({ rules_code: analytics.editionCode('pen-third-4+bank-2+jumb-6+end-all-clear+twist-hidden') }).rules_code === 'e2-pen-third-4+bank-2+jumb-6+end-all-clear+twist-hidden');
  check('analytics: ALLOWED_PARAMS is unchanged (19 names)', analytics.ALLOWED_PARAMS.length === 19);

  // the whitelist is enforced in code: unknown keys and non-token values are dropped
  calls.length = 0;
  analytics.trackGameStart({ players: 4, seats: [{ type: 'human', name: 'Bob Smith' }, { type: 'easy' }], rulesCode: 'std', seed: 99, winnerName: 'Bob', email: 'a@b.c' });
  check('analytics: extra info keys never reach gtag', calls.every((c) => Object.keys(c[2]).every((k) => analytics.ALLOWED_PARAMS.includes(k))) && !JSON.stringify(calls).includes('Bob'));
  const dirty = analytics.clean({ game_name: 'waltzing-matilda', rules_code: 'a sentence with spaces', bot_levels: { x: 1 }, tricks: NaN, hands: 3, name: 'Bob', player_count: '4', sheep_caught: 2, trooper_end: 'yes' });
  check('analytics: clean() drops free text, objects, NaN and unknown keys', JSON.stringify(dirty) === '{"game_name":"waltzing-matilda","player_count":"4","hands":3,"sheep_caught":2,"trooper_end":"yes"}', JSON.stringify(dirty));

  // abandonment: through the hook, and through pagehide
  analytics._reset(); calls.length = 0;
  const g3 = runSession({ seats: [{ type: 'human' }, { type: 'easy' }, { type: 'easy' }], seed: 13, stopAfterTricks: 12 }, hooks);
  g3.abandon();
  const ab = calls.find((c) => c[1] === 'game_abandoned');
  check('analytics: abandoning a running game fires game_abandoned', !!ab);
  check('analytics: abandoned carries usage and progress only', ab && ab[2].tricks >= 12 && ab[2].hands >= 0 && ab[2].player_count === 3 && ab[2].human_players === 1 && Object.keys(ab[2]).every((k) => analytics.ALLOWED_PARAMS.includes(k) && !['winning_score', 'winner_seat_type', 'sheep_caught', 'trooper_end'].includes(k)), JSON.stringify(ab && ab[2]));
  calls.length = 0;
  g3.abandon();
  check('analytics: abandonment fires once', calls.length === 0);
  let pagehide = null;
  globalThis.window = { gtag: (...a) => calls.push(a), addEventListener: (n, f) => { if (n === 'pagehide') pagehide = f; } };
  analytics.installAbandonTracking();
  analytics._reset(); calls.length = 0;
  analytics.trackGameStart({ players: 3, seats: [{ type: 'human' }, { type: 'easy' }, { type: 'easy' }], rulesCode: 'std' });
  pagehide();
  const pb = calls.find((c) => c[1] === 'game_abandoned');
  check('analytics: pagehide mid-game fires game_abandoned with the beacon directive only extra', !!pb && pb[2].transport_type === 'beacon' && Object.keys(pb[2]).filter((k) => !analytics.ALLOWED_PARAMS.includes(k)).join() === 'transport_type');
  analytics._reset(); calls.length = 0;
  runSession({ seats: [{ type: 'easy' }, { type: 'easy' }, { type: 'easy' }], seed: 14 }, hooks);
  const ended = calls.filter((c) => c[1] === 'game_end').length;
  calls.length = 0;
  pagehide();
  check('analytics: a finished game is not abandoned afterwards', ended === 1 && calls.length === 0);

  // no gtag: silent
  globalThis.window = {};
  let threw = false;
  try { analytics.trackGameStart({ players: 3, seats: [] }); analytics.trackGameEnd({}); analytics.trackStatsViewed(); analytics.trackVariantChanged({}); } catch { threw = true; }
  check('analytics: no gtag is a silent no-op', !threw);
  globalThis.window = { gtag() { throw new Error('boom'); } };
  try { analytics.trackGameStart({ players: 3, seats: [] }); analytics.trackStatsViewed(); } catch { threw = true; }
  check('analytics: a throwing gtag never reaches the caller', !threw);
  delete globalThis.window;
}

// ---------- bug report ----------
{
  _resetLogs();
  const st = fakeStorage();
  globalThis.localStorage = st;
  globalThis.window = { innerWidth: 800, innerHeight: 600, devicePixelRatio: 2 };
  globalThis.location = { href: 'http://x/?seed=1' };
  Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'test-agent' }, configurable: true });

  const ctl = createController({ seats: [{ type: 'human' }, { type: 'easy' }, { type: 'easy' }], seed: 21, rules: { BANK: '2' } });
  ctl.runBots();
  ctl.play(ctl.legalActions()[0]);
  const before = JSON.stringify(ctl.state);
  for (let i = 0; i < 70; i++) logAction({ seat: 0, card: 'red-1', n: i });
  logEvent('refused-click', 'x');
  const r = buildReport({ ctl, screen: 'game' }, { title: 'Stuck', happened: 'it hung', expected: 'it moves' });
  check('bug: state not mutated', JSON.stringify(ctl.state) === before);
  check('bug: valid JSON round trip', JSON.stringify(JSON.parse(JSON.stringify(r))) === JSON.stringify(r));
  check('bug: header fields', r.schemaVersion === 1 && /^matilda-\d{8}-\d{6}-[a-z0-9]+$/.test(r.id) && !Number.isNaN(Date.parse(r.timestamp)));
  check('bug: environment', r.environment.url === 'http://x/?seed=1' && r.environment.userAgent === 'test-agent' && r.environment.viewport.width === 800 && r.environment.devicePixelRatio === 2);
  check('bug: player words', r.player.title === 'Stuck' && r.player.whatHappened === 'it hung' && r.player.whatIExpected === 'it moves');
  check('bug: full game state included', r.game && r.game.kind === 'game' && r.game.hands && r.game.tricks && r.game.rulesCode === 'bank-2');
  check('bug: controller seats, seed and rules', r.controller.seats[0].type === 'human' && r.controller.seed === 21 && r.controller.rulesCode === 'bank-2' && r.controller.rules.BANK === '2');
  const d = r.diagnostics;
  check('bug: diagnostics for the human seat', d && d.seat === 0 && d.cards.length === r.game.hands[0].length && Array.isArray(d.legalCards) && Array.isArray(d.legalActions));
  check('bug: a block reason for each illegal card, null for each legal one', d.cards.every((c) => (d.legalCards.includes(c.card) ? c.blockReason === null : typeof c.blockReason === 'string')));
  check('bug: action log capped at 60, newest kept', r.actionLog.length === 60 && r.actionLog[59].n === 69);
  check('bug: event log has the refusal', r.eventLog.some((e) => e.kind === 'refused-click'));
  check('bug: mailto address is the contact address', BUG_REPORT_EMAIL === 'info@wombatgamefactory.com');
  const none = buildReport({ ctl: null, screen: 'landing' }, {});
  check('bug: works on the landing page (no game)', none.game === null && none.diagnostics === null && none.schemaVersion === 1);
  const broken = buildReport({ ctl: { get state() { throw new Error('x'); } } }, {});
  check('bug: a failing section becomes an error, not a throw', broken && broken.schemaVersion === 1 && broken.game && broken.game.error);

  // the grab step reports its actions too
  const g = createController({ seats: [{ type: 'human' }, { type: 'easy' }, { type: 'easy' }], seed: 23 });
  let grabReport = null;
  for (let guard = 0; guard < 3000 && !g.isFinished(); guard++) {
    if (g.isBotTurn()) g.stepBot();
    else {
      if (g.state.phase === 'grab' && !grabReport) grabReport = buildReport({ ctl: g, screen: 'game' }, {});
      g.play(g.legalActions()[0]);
    }
  }
  check('bug: a report taken at the grab step lists the grab actions', !!grabReport && grabReport.diagnostics.legalActions.length >= 1 && grabReport.diagnostics.legalActions.every((a) => ['grab', 'leave', 'keep', 'return'].includes(a.type)) && grabReport.diagnostics.legalCards.length === 0);

  // a finished game still reports
  const fin = createController({ seats: [{ type: 'easy' }, { type: 'easy' }, { type: 'easy' }], seed: 22 });
  fin.runBots();
  const fr = buildReport({ ctl: fin, screen: 'game' }, {});
  check('bug: a finished game still gives diagnostics', fr.game.phase === 'over' && fr.diagnostics && !fr.diagnostics.error && fr.diagnostics.legalCards.length === 0);

  for (let i = 0; i < ARCHIVE_MAX + 5; i++) archiveReport({ ...none, id: `r${i}` });
  const arch = loadArchive();
  check('bug: archive capped at 20, oldest evicted', arch.length === ARCHIVE_MAX && arch[0].id === 'r5');
  globalThis.localStorage = { getItem: throwing, setItem: throwing, removeItem: throwing };
  check('bug: archive tolerates blocked storage', archiveReport(none) === false && loadArchive().length === 0);
  delete globalThis.localStorage; delete globalThis.window; delete globalThis.location;
}

done();
