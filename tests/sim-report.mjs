// sim-report.mjs - summarises one or more sim.mjs JSON files (several = side-by-side columns).
//
//   node tests/sim-report.mjs tests/tmp/a.json [tests/tmp/b.json ...] [--detail]
//   node tests/sim-report.mjs tests/tmp/js.json --vs=path/to/python.json     (cross-check, z-tests of differences)
//
// Per file: win rate by bot and by seat (Wilson 95% CI; a shared win counts 1/winners), score mean/sd, margin 1st-2nd,
// tie and tiebreak rates, and the reference hand measures (tricks per hand, tricks won by a Jumbuck,
// hands ended by the third Trooper, sheep grabbed, hands where someone is caught, hand-strength link, longest run).
// Definitions:
//   "tie for 1st"  = two or more players on the top total BEFORE any tiebreak (the Python sim's "tied games").
//   "shared"       = still tied after the tiebreak (level on the last hand's score too).
//   win % (tiebreak) is the game's rule: a tied total is split by most points in the last hand, then shared 1/winners.
//   win % (no tiebreak) shares every tie on the top total: this is what the Python sim and the reference measures count,
//   so the cross-check uses it.
// Everything is recomputed from the totals (`tot`) and the hands' scores (`h[].s`; sheep caught `ca` is information only), so a Python-made file in the same format
// works too (the Python cross-check script writes one).

import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export function wilson(k, n, z = 1.96) {
  if (n <= 0) return [0, 0];
  const p = k / n; const d = 1 + (z * z) / n;
  const c = (p + (z * z) / (2 * n)) / d;
  const h = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / d;
  return [Math.max(0, c - h), Math.min(1, c + h)];
}
export const pct = (x, d = 1) => (x * 100).toFixed(d);
export const ci = (k, n) => { const [lo, hi] = wilson(k, n); return `${pct(k / n)} [${pct(lo)}, ${pct(hi)}]`; };
const sum = (xs) => xs.reduce((s, x) => s + x, 0);
const mean = (xs) => (xs.length ? sum(xs) / xs.length : NaN);
const sd = (xs) => { const m = mean(xs); return Math.sqrt(sum(xs.map((x) => (x - m) ** 2)) / Math.max(1, xs.length - 1)); };
const mci = (xs) => (1.96 * sd(xs)) / Math.sqrt(xs.length);
export const pm = (xs, d = 2) => `${mean(xs).toFixed(d)} ±${mci(xs).toFixed(d)}`;
/** Pearson correlation. */
export function corr(x, y) {
  const mx = mean(x); const my = mean(y);
  let a = 0; let b = 0; let c = 0;
  for (let i = 0; i < x.length; i++) { a += (x[i] - mx) * (y[i] - my); b += (x[i] - mx) ** 2; c += (y[i] - my) ** 2; }
  return a / Math.sqrt(b * c);
}
/** Two-sample z of the difference of means of two arrays (0/1 arrays give a difference of proportions). */
export function diffZ(xs, ys) {
  const se = Math.sqrt(sd(xs) ** 2 / xs.length + sd(ys) ** 2 / ys.length);
  return se === 0 ? 0 : (mean(xs) - mean(ys)) / se;
}

// ---------- tiebreak: recomputed from the totals and the last hand's scores ----------
/** Winners of one game under the standard tiebreak (R9.2: most points in the last hand) and with none. */
export function winnersOf(g) {
  const top = Math.max(...g.tot);
  const tied = g.tot.map((t, s) => (t === top ? s : -1)).filter((s) => s >= 0);
  const last = g.h[g.h.length - 1].s;
  const most = Math.max(...tied.map((s) => last[s]));
  return { tied, noTb: tied, withTb: tied.filter((s) => last[s] === most) };
}

// ---------- summary ----------
export function summarise(data) {
  const gs = data.games; const N = gs.length;
  const n = data.meta.players;
  const W = gs.map(winnersOf);
  const credit = (list, s) => (list.includes(s) ? 1 / list.length : 0);
  const levels = [...new Set(gs.flatMap((g) => g.lv))].sort();

  const bySeat = Array.from({ length: n }, (_, s) => ({ seat: s, k: sum(gs.map((g, i) => credit(W[i].withTb, s))), n: N }));
  const byOffset = Array.from({ length: n }, (_, o) => ({ off: o, k: sum(gs.map((g, i) => credit(W[i].withTb, (g.fd + o) % n))), n: N }));
  const byLevel = levels.map((lv) => {
    const cred = []; const cred0 = []; const scores = []; const perHand = []; const caught = [];
    gs.forEach((g, i) => {
      for (let s = 0; s < n; s++) {
        if (g.lv[s] !== lv) continue;
        cred.push(credit(W[i].withTb, s)); cred0.push(credit(W[i].noTb, s)); scores.push(g.tot[s]); caught.push(g.ca[s]);
        for (const h of g.h) perHand.push(h.s[s]);
      }
    });
    return { lv, cred, cred0, k: sum(cred), k0: sum(cred0), n: cred.length, base: 1 / n, mean: mean(scores), perHand: mean(perHand), caught: mean(caught) };
  });
  const exp = N / n;
  const chi = sum(bySeat.map((b) => ((b.k - exp) ** 2) / exp));

  const hands = gs.flatMap((g) => g.h);
  const H = hands.length;
  const totals = gs.flatMap((g) => g.tot);
  const finals = gs.map((g) => Math.max(...g.tot));
  const margins = gs.map((g) => { const t = [...g.tot].sort((a, b) => b - a); return t[0] - t[1]; });
  const handScores = hands.flatMap((h) => h.s);
  const caughtSheep = hands.map((h) => sum(h.ct));
  const callers = hands.filter((h) => h.e === 't');
  const penalties = hands.filter((h) => sum(h.ct) > 0).map((h) => h.pen);
  const trickCount = sum(hands.map((h) => h.tp));
  const stX = hands.flatMap((h) => h.st); const stY = hands.flatMap((h) => h.s);
  return {
    N, n, H, W, bySeat, byOffset, byLevel, chi, levels,
    handScores, totals, finals, margins,
    tricksPerHand: hands.map((h) => h.tp),
    jumbuckShare: trickCount ? sum(hands.map((h) => h.jt)) / trickCount : NaN,
    jumbuckTrickArr: hands.map((h) => (h.tp ? h.jt / h.tp : 0)),
    endT: hands.map((h) => (h.e === 't' ? 1 : 0)),
    grabsPerHand: hands.map((h) => h.sg),
    caughtPerHand: caughtSheep,
    anyCaught: hands.map((h) => (sum(h.ct) > 0 ? 1 : 0)),
    anyCaughtAtThird: callers.map((h) => (sum(h.ct) > 0 ? 1 : 0)),
    meanPenaltyWhenCaught: mean(penalties),
    runPerHand: hands.map((h) => h.run),
    noWinnerPerHand: hands.map((h) => h.nw),
    pileEmpty: hands.map((h) => (h.pl === 0 ? 1 : 0)),
    strengthCorr: corr(stX, stY),
    tiedArr: W.map((w) => (w.tied.length > 1 ? 1 : 0)),
    tbArr: W.map((w) => (w.withTb.length < w.tied.length ? 1 : 0)),
    sharedArr: W.map((w) => (w.withTb.length > 1 ? 1 : 0)),
    tieFirst: W.filter((w) => w.tied.length > 1).length,
    tbDecided: W.filter((w) => w.withTb.length < w.tied.length).length,
    shared: W.filter((w) => w.withTb.length > 1).length,
    avgHandsPerGame: H / N,
    callersN: callers.length,
  };
}

// ---------- output ----------
export function table(headers, rows) {
  const widths = headers.map((h, i) => Math.max(String(h).length, ...rows.map((r) => String(r[i]).length)));
  const fmt = (r) => '| ' + r.map((c, i) => String(c).padEnd(widths[i])).join(' | ') + ' |';
  return [fmt(headers), '| ' + widths.map((w) => '-'.repeat(w)).join(' | ') + ' |', ...rows.map(fmt)].join('\n');
}

export function labelOf(data) {
  const m = data.meta;
  const v = Object.entries(m.variants || {}).map(([k, x]) => `${k}=${x}`).join(' ');
  const c = Object.entries(m.consts || {}).map(([k, x]) => `${k}=${x}`).join(' ');
  return `${m.players}p ${m.seats.join(',')}${m.rotate ? '' : ' (fixed seats)'}${m.jitter ? ` j${m.jitter}` : ''}${v ? ` ${v}` : ''}${c ? ` ${c}` : ''}`;
}

const asProp = (arr) => ci(sum(arr), arr.length);

export function report(files, { detail = false } = {}) {
  const loaded = files.map((f) => ({ f, data: JSON.parse(readFileSync(f, 'utf8')) }));
  const S = loaded.map((x) => ({ x, s: summarise(x.data) }));
  const out = [];
  const cols = ['', ...S.map(({ x }, i) => `[${i + 1}] ${labelOf(x.data)}`)];
  const row = (name, f) => [name, ...S.map(({ s }) => f(s))];
  out.push('== Summary ==');
  out.push(table(cols, [
    row('games', (s) => String(s.N)),
    row('tricks per hand (with a winner)', (s) => pm(s.tricksPerHand, 1)),
    row('tricks won by a Jumbuck %, pooled', (s) => pct(s.jumbuckShare, 0)),
    row('hands ended by the third Trooper %  [CI]', (s) => asProp(s.endT)),
    row('sheep grabbed per hand', (s) => pm(s.grabsPerHand, 1)),
    row('hands where someone is caught %  [CI]', (s) => asProp(s.anyCaught)),
    row('sheep caught per hand', (s) => pm(s.caughtPerHand, 2)),
    row('price per caught sheep (mean, hands with a catch)', (s) => s.meanPenaltyWhenCaught.toFixed(2)),
    row('Billabong emptied in a hand %', (s) => asProp(s.pileEmpty)),
    row('tricks of Troopers only, per hand', (s) => pm(s.noWinnerPerHand, 2)),
    row('longest run of tricks by one player', (s) => pm(s.runPerHand, 2)),
    row('hand strength v hand score (r)', (s) => s.strengthCorr.toFixed(2)),
    row('score per hand, mean ±95%', (s) => pm(s.handScores)),
    row('final total (mean, sd)', (s) => `${mean(s.totals).toFixed(1)} (${sd(s.totals).toFixed(1)})`),
    row('winner total, mean', (s) => mean(s.finals).toFixed(1)),
    row('margin 1st-2nd, mean ±95%', (s) => pm(s.margins)),
    row('tie for 1st on total %  [CI]', (s) => asProp(s.tiedArr)),
    row('tiebreak decided %  [CI]', (s) => asProp(s.tbArr)),
    row('still shared after tiebreak %  [CI]', (s) => asProp(s.sharedArr)),
    row('seat chi-square (df n-1)', (s) => s.chi.toFixed(1)),
  ]));

  for (const { x, s } of S) {
    out.push('', `== [${S.findIndex((q) => q.x === x) + 1}] ${labelOf(x.data)} ==`);
    out.push('Win % by bot (base rate = 1/n; "tiebreak" = the game rule; "no tiebreak" shares every tie, as the Python sim does):');
    out.push(table(['bot', 'seat-games', 'win % tiebreak [95% CI]', 'win % no tiebreak [95% CI]', 'base %', 'score/hand', 'final total', 'sheep caught/game'],
      s.byLevel.map((b) => [b.lv, b.n, ci(b.k, b.n), ci(b.k0, b.n), pct(b.base), b.perHand.toFixed(2), b.mean.toFixed(2), b.caught.toFixed(2)])));
    if (detail || s.byLevel.length === 1 || !x.data.meta.rotate) {
      out.push('', 'Win % by seat number:');
      out.push(table(['seat', 'win % [95% CI]'], s.bySeat.map((b) => [b.seat, ci(b.k, b.n)])));
      out.push('', 'Win % by position after the first dealer (0 = dealer of hand 1, 1 = first leader):');
      out.push(table(['offset', 'win % [95% CI]'], s.byOffset.map((b) => [b.off, ci(b.k, b.n)])));
    }
  }
  return out.join('\n');
}

// ---------- cross-check against a second file (the Python sim) ----------
const LEVEL_ALIAS = { smart: 'medium' };
/**
 * Side-by-side table of every reference measure, with the z of the difference.
 * |z| < 1.96 = "within CI" (the difference is not distinguishable from noise at 95%).
 */
export function crossCheck(jsFile, pyFile) {
  const a = summarise(JSON.parse(readFileSync(jsFile, 'utf8')));
  const b = summarise(JSON.parse(readFileSync(pyFile, 'utf8')));
  const rows = [];
  const add = (name, xs, ys, kind) => {
    const z = diffZ(xs, ys);
    const f = kind === 'pct' ? (arr) => `${pct(mean(arr), 1)}%` : (arr) => mean(arr).toFixed(2);
    rows.push([name, f(xs), f(ys), z.toFixed(2), Math.abs(z) < 1.96 ? 'within CI' : 'DIFFERS']);
  };
  add('tricks per hand', a.tricksPerHand, b.tricksPerHand, 'num');
  add('tricks won by a Jumbuck (per-hand mean of the share)', a.jumbuckTrickArr, b.jumbuckTrickArr, 'pct');
  add('hands ended by the third Trooper', a.endT, b.endT, 'pct');
  add('sheep grabbed per hand', a.grabsPerHand, b.grabsPerHand, 'num');
  add('hands where someone is caught', a.anyCaught, b.anyCaught, 'pct');
  add('sheep caught per hand', a.caughtPerHand, b.caughtPerHand, 'num');
  add('longest run of tricks', a.runPerHand, b.runPerHand, 'num');
  add('tied games (tie for 1st on total)', a.tiedArr, b.tiedArr, 'pct');
  for (const lv of a.levels) {
    const lb = b.levels.find((l) => (LEVEL_ALIAS[l] || l) === lv || l === lv);
    const bl = b.byLevel.find((l) => l.lv === lb);
    const al = a.byLevel.find((l) => l.lv === lv);
    if (bl && al) add(`win % per seat: ${lv}`, al.cred0, bl.cred0, 'pct');
  }
  const head = ['measure', `JS (${a.N} games)`, `Python (${b.N} games)`, 'z of difference', 'verdict'];
  return `${table(head, rows)}\n\nHand strength v hand score: JS r = ${a.strengthCorr.toFixed(2)}, Python r = ${b.strengthCorr.toFixed(2)} (reference: +0.18 to +0.23).`;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const files = process.argv.slice(2).filter((a) => !a.startsWith('--'));
  const vs = process.argv.find((a) => a.startsWith('--vs='));
  if (!files.length) { console.error('usage: node tests/sim-report.mjs file.json [file2.json ...] [--detail] [--vs=python.json]'); process.exit(2); }
  console.log(vs ? crossCheck(files[0], vs.slice(5)) : report(files, { detail: process.argv.includes('--detail') }));
}
