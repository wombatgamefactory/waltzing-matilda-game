// ui-browser.mjs - drives the real UI in headless Chromium: landing and setup, human v Easy (and every
// level that is registered), 2 / 3 / 4 / 5 players, bot v bot, pass-and-play (hands hidden, grab
// decisions included), games under non-standard rules, the grab and the Troopers on the line, the
// no-Worker fallback, reduced motion, phone widths and a clean console. Starts its own static server
// on a free port; needs Playwright, which is NOT a dependency of this repo: it is looked up as
// `playwright`, then in the global npm root, or from PLAYWRIGHT_PATH. Without it the suite prints
// SKIPPED (exit 0), or exits 1 with --require.
// Screenshots go to a fresh folder under the system temp folder (wm-ui-shots-XXXXXX; the path is printed).
// Run: node tests/ui-browser.mjs [--require]

import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { suite } from './lib.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// One folder per run: a fixed name would be overwritten by the next run, and on Windows an overwrite can
// fail while a virus scanner or indexer still holds the file from the last run.
const SHOTS = fs.mkdtempSync(path.join(os.tmpdir(), 'wm-ui-shots-'));
const { check, done } = suite('ui-browser');

async function loadPlaywright() {
  const tries = [() => import('playwright')];
  const dirs = [process.env.PLAYWRIGHT_PATH];
  try { dirs.push(path.join(execSync('npm root -g', { encoding: 'utf8' }).trim(), 'playwright')); } catch { /* none */ }
  for (const d of dirs.filter(Boolean)) tries.push(() => import(pathToFileURL(path.join(d, 'index.mjs')).href));
  for (const t of tries) {
    try { const m = await t(); return m.chromium || (m.default && m.default.chromium); } catch { /* next */ }
  }
  return null;
}

const chromium = await loadPlaywright();
if (!chromium) {
  console.log('ui-browser: SKIPPED (Playwright not found)');
  process.exit(process.argv.includes('--require') ? 1 : 0);
}

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.pdf': 'application/pdf' };
const server = http.createServer((req, res) => {
  const p = path.join(ROOT, decodeURIComponent(new URL(req.url, 'http://x').pathname));
  if (!p.startsWith(ROOT) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) {
    if (p.startsWith(ROOT) && fs.existsSync(path.join(p, 'index.html'))) { res.writeHead(200, { 'content-type': 'text/html' }); return fs.createReadStream(path.join(p, 'index.html')).pipe(res); }
    res.writeHead(404); return res.end('not found');
  }
  res.writeHead(200, { 'content-type': MIME[path.extname(p)] || 'application/octet-stream', 'cache-control': 'no-store' });
  fs.createReadStream(p).pipe(res);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const BASE = `http://127.0.0.1:${server.address().port}/`;

const browser = await chromium.launch();
const problems = [];
async function newPage(w = 1280, h = 900, opts = {}, init = null) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, ...opts });
  if (init) await ctx.addInitScript(init);
  const page = await ctx.newPage();
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') problems.push(`[${w}] ${m.type()}: ${m.text()}`); });
  page.on('pageerror', (e) => problems.push(`[${w}] pageerror: ${e.message}`));
  page.on('requestfailed', (r) => problems.push(`[${w}] request failed: ${r.url()}`));
  page.on('response', (r) => { if (r.status() >= 400) problems.push(`[${w}] HTTP ${r.status()} ${r.url()}`); });
  page.__touch = !!opts.hasTouch;
  return page;
}
// A screenshot is evidence for a human, never a pass/fail check: failing to take one must not end the run.
const shot = (page, name, full = true) => page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage: full }).catch((e) => console.log(`  (screenshot ${name} failed: ${String(e.message).slice(0, 80)})`));

/** A click that gives up after a few seconds and says so, instead of waiting out Playwright's 30 s default and throwing. */
async function tryClick(locator, opts = {}) {
  try { await locator.click({ timeout: 5000, ...opts }); return true; } catch { return false; }
}

/** Which bot levels the registry offers (read from the setup page itself). */
let levels = ['easy'];
{
  const page = await newPage();
  await page.goto(`${BASE}?seed=1`);
  await page.waitForSelector('#setup-form');
  levels = await page.$$eval('select[name=type1] option:not([disabled])', (o) => o.map((x) => x.value).filter((v) => v !== 'human'));
  await page.close();
}

console.log(`bot levels offered: ${levels.join(', ')}`);
async function setup(page, { players = 4, types = ['human', 'easy', 'easy', 'easy', 'easy'], names = [], rules = {}, q = 'seed=11', delay = 40 } = {}) {
  await page.goto(`${BASE}?botdelay=${delay}&${q}`);
  await page.waitForSelector('#setup-form');
  await page.check(`input[name=players][value="${players}"]`);
  for (let i = 0; i < players; i++) {
    await page.selectOption(`select[name=type${i}]`, types[i]);
    if (names[i]) await page.fill(`input[name=name${i}]`, names[i]);
  }
  if (Object.keys(rules).length) {
    await page.evaluate(() => { document.getElementById('rules-panel').open = true; });
    for (const [k, v] of Object.entries(rules)) await page.selectOption(`select[name="rule-${k}"]`, v);
  }
  await page.click('#start');
}

const overflow = (page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

/**
 * One human decision, whatever it is: a cover, a reckoning, the grab step (grab twice in three, so
 * sheep get caught) or a card (every fifth play a 1, a Trooper, if one may be played). Returns what it did.
 */
async function humanStep(page, stats) {
  if (await page.locator('.end--game').count()) return 'end';
  if (await page.locator('.cover').count()) {
    stats.covers++;
    if (await page.locator('.hand, .card, .cardimg, .table, .log__list, .grab').count()) stats.coverLeaks++;
    if (/won the trick/.test(await page.textContent('.cover__msg'))) stats.grabCovers++;
    await tryClick(page.locator('.cover .btn--primary'));
    return 'cover';
  }
  if (await page.locator('#continue').count()) { if (await tryClick(page.locator('#continue'))) stats.summaries++; return 'summary'; }
  if (await page.locator('.grab').count()) {
    stats.grabSteps++;
    if (await page.locator('.grab__warn').count()) stats.grabWarnings++;
    const grabBtn = page.locator('.grab .btn[data-type=grab], .grab .btn[data-type=keep]');
    const leaveBtn = page.locator('.grab .btn[data-type=leave], .grab .btn[data-type=return]');
    const wantGrab = stats.grabSteps % 3 !== 0;
    const target = wantGrab && await grabBtn.count() ? grabBtn.first() : leaveBtn.first();
    if (await tryClick(target)) { if (wantGrab) stats.grabbed++; else stats.left++; }
    return 'grab';
  }
  const legal = page.locator('.hand .card.is-legal');
  if (await legal.count()) {
    const blocked = page.locator('.hand .card.is-blocked');
    if (stats.illegalTried < 4 && await blocked.count()) {
      const title = await blocked.first().getAttribute('title');
      if (await tryClick(blocked.first(), { force: true })) {
        stats.illegalTried++;
        const note = await page.textContent('#note');
        if (title && /must follow|Lead a camp/.test(title) && title === note) stats.tooltipMatches++;
      }
    }
    if (await page.locator('.hand .card__hint').count()) stats.hints++;
    let target = legal.first();
    const trooper = page.locator('.hand .card.is-trooper.is-legal');
    stats.plays++;
    if (stats.plays % 5 === 0 && await trooper.count()) { target = trooper.first(); stats.trooperPlays++; }
    if (!(await tryClick(target))) { stats.plays--; return 'retry'; }
    if (page.__touch) await tryClick(page.locator('.hand .card.is-selected'), { timeout: 1500 });
    return 'card';
  }
  await page.waitForTimeout(30);
  return 'wait';
}

async function playHuman(page, limitMs = 170000) {
  const stats = { plays: 0, covers: 0, coverLeaks: 0, grabCovers: 0, summaries: 0, illegalTried: 0, tooltipMatches: 0, hints: 0, grabSteps: 0, grabbed: 0, left: 0, grabWarnings: 0, trooperPlays: 0 };
  const deadline = Date.now() + limitMs;
  while (Date.now() < deadline) {
    if ((await humanStep(page, stats)) === 'end') break;
  }
  return stats;
}

// ---------- landing ----------
{
  const page = await newPage();
  await page.goto(`${BASE}?seed=1`);
  await page.waitForSelector('#setup-form');
  check('landing: title', (await page.title()) === 'Waltzing Matilda');
  check('landing: the hook', (await page.textContent('.hero__hook')) === "Trumps aren't dealt. They're the squatter's sheep, and you steal them by winning tricks. Play them before the troopers come, or be caught with a jumbuck in your tucker bag.");
  check('landing: stat strip', /2-5[\s\S]*Players[\s\S]*20-30[\s\S]*Minutes[\s\S]*10\+[\s\S]*Ages/.test(await page.textContent('.stats')));
  const opts = await page.$$eval('select[name=type1] option', (o) => o.map((x) => x.value));
  check('landing: Human and the three bot levels are on the menu', ['human', 'easy', 'medium', 'hard'].every((v) => opts.includes(v)), opts.join(','));
  check('landing: Easy is selectable', levels.includes('easy'));
  check('landing: hint to watch bots', /Set every seat to a bot to watch a game/.test(await page.textContent('.hint')));
  check('landing: hero art loaded', await page.$eval('.hero__img', (i) => i.complete && i.naturalWidth > 100));
  const href = await page.getAttribute('a[data-action=rulebook]', 'href');
  const r = await page.request.get(BASE + href);
  check('landing: rule book PDF link works', href === 'rules/waltzing-matilda-rule-book-v8.pdf' && r.status() === 200 && (await r.body()).slice(0, 4).toString() === '%PDF');
  check('landing: Playtest rules collapsed, no note', !(await page.$eval('#rules-panel', (d) => d.open)) && !(await page.isVisible('#rules-note')));
  await page.evaluate(() => { document.getElementById('rules-panel').open = true; });
  const rows = await page.locator('.rule:visible').count();
  check('landing: one visible switch per VARIANTS row (5 at four players, the 2-player one hidden)', rows === 5, `${rows}`);
  await page.selectOption('select[name="rule-BANK"]', '2');
  check('landing: a non-standard switch shows the visible note', await page.isVisible('#rules-note') && /Non-standard rules are on \(bank-2\)/.test(await page.textContent('#rules-note')));
  await page.click('[data-action=reset-rules]');
  check('landing: Standard rules resets and clears the note', !(await page.isVisible('#rules-note')) && (await page.inputValue('select[name="rule-BANK"]')) === '1');
  await page.check('input[name=players][value="2"]');
  check('landing: 2 players shows 2 seats and the 2-player-only switch', (await page.locator('.seatform:visible').count()) === 2 && (await page.locator('.rule:visible').count()) === 6);
  await page.check('input[name=players][value="5"]');
  check('landing: 5 players shows 5 seats', (await page.locator('.seatform:visible').count()) === 5);
  const og = await page.$eval('meta[property="og:url"]', (m) => m.content);
  check('landing: og:url is the published address', og === 'https://www.wombatgamefactory.com/waltzing-matilda-game/', og);
  check('landing: the favicon is declared and loads', (await (await page.request.get(`${BASE}assets/favicon.png`)).status()) === 200 && (await page.getAttribute('link[rel=icon]', 'href')) === 'assets/favicon.png');
  await shot(page, 'landing-1280');
  await page.click('[data-action=open-rules]');
  check('landing: the How to play dialog opens', (await page.locator('.dialog').count()) === 1 && /The theft/.test(await page.textContent('.dialog')));
  await page.keyboard.press('Escape');
  check('landing: Escape closes the dialog', (await page.locator('.dialog').count()) === 0);
  await page.close();
}

// ---------- human v Easy, 4 players ----------
{
  const page = await newPage();
  await setup(page, { names: ['Mia'] });
  await page.waitForSelector('.hand .card.is-legal');
  check('4p: seats round the table with tricks, banked sheep and tucker bag readable for all', (await page.locator('.seat').count()) === 4 && (await page.locator('.seat .schip--tricks').count()) === 4 && (await page.locator('.seat .schip--bag').count()) === 4);
  check('4p: the Billabong, the face-up jumbuck, the pile and the trooper line are on the table', (await page.locator('.billabong__img').count()) === 1 && (await page.locator('.drink').count()) === 1 && (await page.locator('.billabong__count').count()) === 1 && (await page.locator('.tslot').count()) === 3);
  check('4p: the price of a caught sheep is stated', /A caught sheep costs 1 point now/.test(await page.textContent('.troopers__price')));
  check('4p: ten cards in the hand, sorted by suit', (await page.locator('.hand .card').count()) === 10 && (await page.locator('.hand .card.is-trooper').count()) <= 4);
  // cards in hand: a big number on every seat, no old "N in hand" line, no removed captions
  {
    const counts = await page.$$eval('.seat', (els) => els.map((e) => [Number(e.dataset.seat), e.querySelector('.seat__cardsnum') && e.querySelector('.seat__cardsnum').textContent]));
    check('4p: every seat shows its cards in hand as a number (10 each at the start), and your own matches the hand', counts.length === 4 && counts.every(([, t]) => t === '10') && Number(await page.textContent('.area-me .seat__cardsnum')) === (await page.locator('.hand .card').count()));
    check('4p: the number sits in the seat head beside the name, with the caption', (await page.locator('.seat__head .seat__cards small').allTextContents()).every((t) => /cards in hand/i.test(t)) && (await page.locator('.seat .held').count()) === 0);
    const fs = await page.$eval('.area-me .seat__cardsnum', (e) => parseFloat(getComputedStyle(e).fontSize));
    const fsChip = await page.$eval('.area-me .schip b', (e) => parseFloat(getComputedStyle(e).fontSize));
    check('4p: the cards-in-hand number is the biggest number on the seat panel', fs > fsChip * 1.6, `${fs} vs ${fsChip}`);
    const t = await page.textContent('.table');
    check('4p: no Billabong caption, no "N of 3" beside Trooper line, no "3 points if the third Trooper ends the hand"', !/is drinking\. The next trick winner/.test(t) && (await page.locator('.billabong__caption').count()) === 0 && !/Trooper line\s*\d of \d/.test(t) && !/if the third Trooper ends the hand/.test(t) && /A caught sheep costs/.test(t));
    check('4p: the Billabong and the trooper line keep an accessible label with the count', /drinking/.test(await page.getAttribute('.billabong', 'aria-label')) && /Trooper line: 0 of 3/.test(await page.getAttribute('.troopers', 'aria-label')));
  }
  await shot(page, 'start-1280');
  {
    await page.locator('.hand .card.is-legal').first().click();
    await page.waitForFunction(() => document.querySelector('.area-me .seat__cardsnum').textContent === '9', null, { timeout: 8000 }).catch(() => {});
    check('4p: playing a card lowers your cards-in-hand number', (await page.textContent('.area-me .seat__cardsnum')) === '9');
  }
  const s = await playHuman(page);
  check('4p: human plays, grabs and leaves, and the game ends', s.plays >= 15 && s.grabbed >= 2 && (await page.locator('.end--game').count()) === 1, JSON.stringify(s));
  check('4p: every hand end showed the reckoning (4)', s.summaries === 4, `${s.summaries}`);
  check('4p: the grab step is a clear Grab / Leave it choice with the risk', s.grabSteps >= 3 && s.left >= 1, JSON.stringify(s));
  check('4p: a Trooper was played from the hand', s.trooperPlays >= 1, `${s.trooperPlays}`);
  check('4p: illegal cards explain themselves (tooltip equals the note)', s.illegalTried > 0 && s.tooltipMatches === s.illegalTried, `${s.tooltipMatches}/${s.illegalTried}`);
  check('4p: legal cards carry a would-win hint', s.hints > 5);
  check('4p: end screen ranks everyone with seat badges and a winner', (await page.locator('.ranking .rank').count()) === 4 && (await page.locator('.ranking .badge').count()) === 4 && (await page.locator('.rank.is-winner').count()) >= 1);
  check('4p: the typed name is used', /Mia/.test(await page.textContent('.ranking')));
  check('4p: the log has trick lines and grab lines', (await page.locator('.log__item--trick').count()) > 20 && (await page.locator('.log__item--grab').count()) > 2, `${await page.locator('.log__item--trick').count()}`);
  // a grab on the very last trick may still be sliding when the end screen opens: give it its (at most 3 s) timeout
  await page.waitForFunction(() => !document.querySelector('.fx-ghost'), null, { timeout: 4000 }).catch(() => {});
  check('4p: no animation ghost is left behind', (await page.locator('.fx-ghost').count()) === 0);
  await shot(page, 'end-1280');
  check('4p: no horizontal scroll at the end', (await overflow(page)) <= 0);
  await page.click('.end--game [data-action=again]');
  await page.waitForSelector('.hand .card.is-legal');
  check('play again starts a new game with the same setup', (await page.locator('.seat').count()) === 4 && (await page.locator('.log__item--trick').count()) === 0);
  await page.close();
}

// ---------- a grab decision and a reckoning, screenshotted ----------
{
  let shotGrab = false; let shotReck = false; let warned = false;
  // The human may win no trick in a short game (hands now end as soon as the Troopers do), so try a few deals.
  for (let seed = 11; seed < 17 && !(shotGrab && shotReck); seed++) {
  const page = await newPage();
  await setup(page, { names: ['Mia'], q: `seed=${seed}`, delay: 40 });
  await page.waitForSelector('.hand .card.is-legal');
  const stats = { plays: 0, covers: 0, coverLeaks: 0, grabCovers: 0, summaries: 0, illegalTried: 9, tooltipMatches: 0, hints: 0, grabSteps: 0, grabbed: 0, left: 0, grabWarnings: 0, trooperPlays: 0 };
  const t0 = Date.now();
  while (Date.now() - t0 < 100000 && !(shotGrab && shotReck)) {
    if (!shotReck && await page.locator('#continue').count()) { await shot(page, 'reckoning-1280', false); shotReck = true; check('reckoning: a score row per player, the quote and the price', (await page.locator('.summary tbody tr').count()) === 4 && /tucker bag/.test(await page.textContent('.end--hand .quote')) && /costs \d points?/.test(await page.textContent('.end--hand .end__lead'))); }
    if (!shotGrab && await page.locator('.grab').count()) { await shot(page, 'grab-1280'); shotGrab = true; check('grab: two options (Grab and Leave it), each with its consequence', (await page.locator('.gopt').count()) === 2 && (await page.locator('.gopt__text').count()) === 2); }
    if ((await humanStep(page, stats)) === 'end') break;
  }
  await page.close();
  }
  void warned;
  check('screenshots of a grab decision and a reckoning were taken', shotGrab && shotReck);
}

// ---------- every registered level, and 2 / 3 / 5 players ----------
for (const level of levels.filter((l) => l !== 'easy')) {
  const page = await newPage();
  await setup(page, { players: 5, types: ['human', level, level, level, level], q: 'seed=5' });
  await page.waitForSelector('.hand .card.is-legal', { timeout: 60000 });
  await page.evaluate(() => { window.__gap = 0; let last = performance.now(); setInterval(() => { const n = performance.now(); window.__gap = Math.max(window.__gap, n - last); last = n; }, 16); });
  await playHuman(page);
  const gap = await page.evaluate(() => window.__gap);
  check(`5p human v 4 ${level}: game ends`, (await page.locator('.end--game').count()) === 1);
  check(`5p human v 4 ${level}: decisions run in a Web Worker`, (await page.evaluate(() => document.body.dataset.botMode)) === 'worker');
  check(`5p human v 4 ${level}: the main thread never stalls (longest gap < 250 ms)`, gap < 250, `${Math.round(gap)} ms`);
  await page.close();
}
{
  const page = await newPage();
  await setup(page, { players: 2, types: ['human', 'easy'], q: 'seed=3' });
  await page.waitForSelector('.hand .card.is-legal');
  check('2p: twelve cards, two seats', (await page.locator('.hand .card').count()) === 12 && (await page.locator('.seat').count()) === 2);
  await shot(page, 'start-2p-1280');
  await playHuman(page);
  check('2p: game ends after 2 hands', (await page.locator('.end--game').count()) === 1 && (await page.locator('.rank').count()) === 2);
  await page.close();
  const p3 = await newPage();
  await setup(p3, { players: 3, types: ['human', 'easy', 'easy'], q: 'seed=3' });
  await p3.waitForSelector('.hand .card.is-legal');
  const s3 = await playHuman(p3);
  check('3p: game ends after 3 hands', (await p3.locator('.end--game').count()) === 1 && s3.summaries === 3, `${s3.summaries} summaries`);
  await p3.close();
  const p5 = await newPage();
  await setup(p5, { players: 5, types: ['human', 'easy', 'easy', 'easy', 'easy'], q: 'seed=4' });
  await p5.waitForSelector('.hand .card.is-legal');
  check('5p: eight cards in hand and five seats', (await p5.locator('.hand .card').count()) === 8 && (await p5.locator('.seat').count()) === 5);
  check('5p: five cards-in-hand numbers (8, or 7 for a seat that has already played; yours matches the hand) and no seat name is cut', (await p5.locator('.seat__cardsnum').allTextContents()).every((t) => t === '8' || t === '7') && Number(await p5.textContent('.area-me .seat__cardsnum')) === (await p5.locator('.hand .card').count()) && await p5.$$eval('.seat__name', (els) => els.every((e) => e.scrollWidth <= e.clientWidth + 1 && e.getClientRects().length === 1 && e.getClientRects()[0].height < 24)));
  await shot(p5, 'start-5p-1280');
  const s5 = await playHuman(p5);
  check('5p: game ends after 5 hands', (await p5.locator('.end--game').count()) === 1 && s5.summaries === 5, `${s5.summaries}`);
  await p5.close();
}

// ---------- bot v bot, with and without Workers ----------
{
  const page = await newPage();
  await setup(page, { players: 3, types: ['easy', 'easy', 'easy'], q: 'seed=3' });
  await page.waitForSelector('.end--game', { timeout: 120000 });
  check('bot v bot: finishes by itself', (await page.locator('.rank').count()) === 3);
  check('bot v bot: no hand is shown', (await page.locator('.hand .card').count()) === 0);
  await page.close();
  const p2 = await newPage(1280, 900, {}, () => { delete window.Worker; });
  await setup(p2, { players: 3, types: ['easy', 'easy', 'easy'], q: 'seed=4' });
  await p2.waitForSelector('.end--game', { timeout: 120000 });
  check('no Worker: falls back to synchronous bots and still finishes', (await p2.evaluate(() => document.body.dataset.botMode)) === 'sync');
  await p2.close();
}

// ---------- pass and play ----------
{
  const page = await newPage();
  await setup(page, { players: 4, types: ['human', 'human', 'easy', 'human'], names: ['Ann', 'Bo', '', 'Cy'], q: 'seed=2' });
  await page.waitForSelector('.cover');
  check('pass-and-play: the first screen is a cover with no card or table in the DOM', (await page.locator('.card, .cardimg, .hand, .table').count()) === 0 && /Pass to (Ann|Bo|Cy)/.test(await page.textContent('.cover h2')));
  await shot(page, 'cover-1280');
  const s = await playHuman(page);
  check('pass-and-play: a cover before every human decision, grab decisions included, never a leak', s.covers >= 40 && s.coverLeaks === 0 && s.grabCovers >= 1, JSON.stringify(s));
  check('pass-and-play: the game ends with a ranking', (await page.locator('.rank').count()) === 4);
  await page.close();
  const p2 = await newPage();
  await setup(p2, { players: 2, types: ['human', 'human'], names: ['Ann', 'Bo'], q: 'seed=7' });
  await p2.waitForSelector('.cover');
  const s2 = await playHuman(p2);
  check('pass-and-play: two humans at two players', s2.covers >= 20 && s2.coverLeaks === 0 && (await p2.locator('.end--game').count()) === 1, JSON.stringify(s2));
  await p2.close();
}

// ---------- non-standard variants ----------
{
  const page = await newPage();
  await setup(page, { players: 3, types: ['human', 'easy', 'easy'], rules: { BANK: '2', PENALTY: 'flat-2', DRINKING: '2', HAND_END: 'all-clear' }, q: 'seed=6' });
  await page.waitForSelector('.hand .card.is-legal');
  check('variant: a visible flag says the rules are non-standard', /Non-standard rules: pen-flat-2\+bank-2\+drink-2\+end-all-clear/.test(await page.textContent('.rules-flag')));
  check('variant: two sheep drink at the Billabong and the price is flat', (await page.locator('.drink').count()) === 2 && /costs 2 points now/.test(await page.textContent('.troopers__price')));
  await playHuman(page);
  check('variant: the game ends and the end screen names the rules', (await page.locator('.end--game').count()) === 1 && /Non-standard rules were on/.test(await page.textContent('.end__rules')));
  await page.close();
  const h = await newPage();
  await setup(h, { players: 3, types: ['human', 'easy', 'easy'], rules: { THIRD_TWIST: 'hidden' }, q: 'seed=8' });
  await h.waitForSelector('.hand .card.is-legal');
  check('variant: hidden tucker bag shows no face-up jumbuck and a hidden count', (await h.locator('.drink').count()) === 0 && /hidden/i.test(await h.getAttribute('.billabong', 'aria-label')) && (await h.locator('.billabong__caption').count()) === 0);
  check('variant: hidden tucker bag keeps the other seats card counts hidden (?) and your own a number', (await h.locator('.seat:not(.area-me) .seat__cardsnum').allTextContents()).every((t) => t === '?') && /^\d+$/.test(await h.textContent('.area-me .seat__cardsnum')));
  const sh = await playHuman(h);
  check('variant: the hidden bag plays to the end with keep / return', (await h.locator('.end--game').count()) === 1 && sh.grabSteps >= 2, JSON.stringify(sh));
  await h.close();
  const two = await newPage();
  await setup(two, { players: 2, types: ['human', 'easy'], rules: { JUMBUCKS: '6', HAND_END: 'all-clear' }, q: 'seed=9' });
  await two.waitForSelector('.hand .card.is-legal');
  await playHuman(two);
  check('variant: two players with 6 jumbucks and all-clear plays to the end', (await two.locator('.end--game').count()) === 1);
  await two.close();
}

// ---------- motion ----------
{
  const page = await newPage(1280, 900);
  await setup(page, { q: 'seed=11', delay: 800 });
  await page.waitForSelector('.hand .card.is-legal');
  check('motion: cards transition by default', parseFloat(await page.$eval('.card', (e) => getComputedStyle(e).transitionDuration)) > 0);
  await page.close();
  const rm = await newPage(1280, 900, { reducedMotion: 'reduce' });
  await setup(rm, { q: 'seed=11', delay: 800 });
  await rm.waitForSelector('.hand .card.is-legal');
  check('motion: prefers-reduced-motion turns the transitions off', parseFloat(await rm.$eval('.card', (e) => getComputedStyle(e).transitionDuration)) === 0);
  await rm.close();
}

// ---------- the trick winner, the Troopers and the grab are shown ----------
{
  const page = await newPage(1280, 900);
  await setup(page, { players: 4, types: ['human', 'easy', 'easy', 'easy'], q: 'seed=11', delay: 800 });
  await page.waitForSelector('.hand .card.is-legal');
  let sawWinner = false; let sawArrive = false; let sawGhost = false; let sawBanner = false;
  const t0 = Date.now();
  while (Date.now() - t0 < 90000 && !(sawWinner && sawGhost && sawArrive)) {
    if (await page.locator('.tplay.is-winner').count()) sawWinner = true;
    if (await page.locator('.fx-arrive').count()) sawArrive = true;
    if (await page.locator('.fx-ghost').count()) sawGhost = true;
    if (await page.locator('.trick__msg.is-banner').count()) sawBanner = true;
    if (await page.locator('.grab').count()) { await tryClick(page.locator('.grab .btn[data-type=grab]').first()); continue; }
    if (await page.locator('#continue').count()) { await tryClick(page.locator('#continue')); continue; }
    const trooper = page.locator('.hand .card.is-trooper.is-legal');
    const legal = page.locator('.hand .card.is-legal');
    if (await trooper.count()) await tryClick(trooper.first());
    else if (await legal.count()) await tryClick(legal.first());
    else await page.waitForTimeout(30);
  }
  check('animation: the trick winner is marked with a banner, the sheep slides to the tucker bag, a Trooper arrives on the line', sawWinner && sawBanner && sawGhost && sawArrive, `winner ${sawWinner} banner ${sawBanner} ghost ${sawGhost} arrive ${sawArrive}`);
  await page.close();
}

// ---------- responsive ----------
for (const [w, h] of [[1440, 900], [1024, 800], [390, 844]]) {
  for (const n of [2, 3, 4, 5]) {
    const page = await newPage(w, h, w < 700 ? { hasTouch: true, isMobile: true } : {});
    await page.goto(`${BASE}?seed=1`);
    await page.waitForSelector('#setup-form');
    if (n === 4) {
      check(`responsive ${w}px: landing has no horizontal scroll`, (await overflow(page)) <= 0);
      await shot(page, `landing-${w}`);
    }
    await setup(page, { players: n, types: ['human', 'medium', 'easy', 'easy', 'easy'].map((t) => (t === 'medium' && !levels.includes('medium') ? 'easy' : t)), q: 'seed=9' });
    await page.waitForSelector('.hand .card.is-legal');
    check(`responsive ${w}px ${n}p: first screen has no horizontal scroll`, (await overflow(page)) <= 0);
    if (n === 4) await shot(page, `start-${w}`);
    const stats = { plays: 0, covers: 0, coverLeaks: 0, grabCovers: 0, summaries: 0, illegalTried: 9, tooltipMatches: 0, hints: 0, grabSteps: 0, grabbed: 0, left: 0, grabWarnings: 0, trooperPlays: 0 };
    let grabShot = false;
    for (let i = 0; i < 30 && stats.plays < 6; i++) {
      if (!grabShot && n === 4 && await page.locator('.grab').count()) { await shot(page, `grab-${w}`); grabShot = true; }
      await humanStep(page, stats);
    }
    const box = await page.$eval('.table', (e) => { const r = e.getBoundingClientRect(); return [r.left, r.right]; });
    check(`responsive ${w}px ${n}p: mid-game has no horizontal scroll, table fits with gutters`, (await overflow(page)) <= 0 && box[0] >= 0 && box[1] <= w, JSON.stringify(box));
    await shot(page, `play-${n}p-${w}`);
    if ((w === 390 && n === 4) || (w === 1024 && n === 5) || (w === 1440 && n === 2)) {
      const s = await playHuman(page);
      check(`responsive ${w}px ${n}p: the whole game plays and ends without sideways scroll`, (await page.locator('.end--game').count()) === 1 && (await overflow(page)) <= 0, JSON.stringify(s));
      if (n === 4) await shot(page, `end-${w}`);
    }
    await page.close();
  }
}

// ---------- keyboard ----------
{
  const page = await newPage();
  await setup(page, { q: 'seed=11' });
  await page.waitForSelector('.hand .card.is-legal');
  await page.focus('.hand .card.is-legal');
  check('keyboard: focusing a card shows its hint', (await page.textContent('#preview')).length > 10);
  await page.keyboard.press('ArrowRight');
  check('keyboard: arrow keys move along the hand', await page.evaluate(() => document.activeElement.classList.contains('card')));
  await page.close();
}

const real = problems.filter((p) => !/fonts\.(googleapis|gstatic)\.com/.test(p)); // web fonts are optional, with fallbacks
check('console is clean (no errors, warnings, failed requests)', real.length === 0, real.slice(0, 5).join(' || '));

await browser.close();
server.close();
console.log(`screenshots: ${SHOTS}`);
done();
