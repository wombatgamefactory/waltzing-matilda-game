// landing.js - the landing page, which is also the setup screen (a sell sheet with a form in it),
// plus the How to play text that the in-game Rules dialog reuses. Pure string builders and two small
// form helpers; main.js owns the wiring.

import { VARIANTS, DEFAULT_RULES, SUIT_NAMES, SUIT_ICONS, SUITS, rulesCode, resolveVariants } from '../engine/index.js';
import { assetUrl, img, badgeImg, esc } from './assets.js';

export const RULEBOOK_URL = 'rules/waltzing-matilda-rule-book-v8.pdf';
export const MAX_SEATS = 5;
export const PLAYER_COUNTS = [2, 3, 4, 5];

/** The bot levels offered, in menu order. A level that is not registered is shown but disabled. */
export const LEVELS = [
  { id: 'easy', label: 'Easy' },
  { id: 'medium', label: 'Medium' },
  { id: 'hard', label: 'Hard' },
];

export const DEFAULT_SETUP = {
  players: 4,
  seats: [
    { type: 'human', name: '' }, { type: 'easy', name: '' }, { type: 'easy', name: '' }, { type: 'easy', name: '' }, { type: 'easy', name: '' },
  ],
  rules: { ...DEFAULT_RULES },
  autoPlayForced: false, // off by default so new players see, and click, the only card they may play
};

const ICON_PLAYERS = '<svg viewBox="0 0 40 40" aria-hidden="true"><circle cx="13" cy="12" r="6" fill="#E3B13E"/><path d="M3 34c0-7 4.5-12 10-12s10 5 10 12z" fill="#E3B13E"/><circle cx="28" cy="12" r="6" fill="#C8673F"/><path d="M18 34c0-7 4.5-12 10-12s10 5 10 12z" fill="#C8673F"/></svg>';
const ICON_TIME = '<svg viewBox="0 0 40 40" aria-hidden="true"><circle cx="20" cy="20" r="15" fill="none" stroke="#E3B13E" stroke-width="3"/><path d="M20 10v10l7 4" stroke="#C8673F" stroke-width="3.2" stroke-linecap="round" fill="none"/></svg>';
const ICON_AGE = '<svg viewBox="0 0 40 40" aria-hidden="true"><rect x="7" y="5" width="20" height="28" rx="3" fill="#E3B13E" transform="rotate(-10 17 19)"/><rect x="14" y="8" width="20" height="28" rx="3" fill="#C8673F" stroke="#3A2210" stroke-width="1.5" transform="rotate(8 24 22)"/></svg>';

// ---------- How to play ----------

export function howToPlayHtml() {
  const kinds = [...SUITS, 'jumbuck'];
  const suits = kinds.map((k) => `<li>${badgeImg(k, 'how__badge')}<span>${esc(SUIT_NAMES[k])} <small>${esc(SUIT_ICONS[k])}</small></span></li>`).join('');
  return `<div class="how">
    <p class="how__lead">Trumps are not dealt. They are the squatter's sheep, and you steal them by winning tricks. Play them before the troopers come, or be caught with a jumbuck in your tucker bag.</p>
    <ol class="how__steps">
      <li><h3>The cards</h3><p>Four camp suits numbered 1 to 10, twelve <b>Jumbucks</b> (the trump suit, 1 to 12) (52 cards in all). The 1 of each suit is a <b>Trooper</b>. The Jumbucks wait face down on the <b>Billabong</b> with the top one turned up: a jumbuck has come down to drink. Nobody is dealt a Jumbuck.</p>
        <ul class="how__suits" aria-label="The suits">${suits}</ul></li>
      <li><h3>The deal</h3><p>Each player is dealt 12 cards (2 or 3 players), 10 (4 players) or 8 (5 players), at random from the 40 camp cards. With 2 or 3 players some camp cards stay out, unseen. Everyone deals once, so a game is one hand per player.</p></li>
      <li><h3>Lead and follow</h3><p>The player left of the dealer leads a camp card. You may lead a Jumbuck only if that is all you hold. A 1 can be led like any camp card. Everyone else <b>must follow suit</b> if they can. If they cannot, they may play anything.</p></li>
      <li><h3>The Troopers</h3><p>A 1 is a <b>Trooper</b>, but it is also an ordinary card of its suit: you must follow suit with it like any card, and it can win a trick if it is the highest card of the suit led. You may play a 1 on another suit only when you cannot follow. When the trick is over, every 1 played in it (whoever played it, and whether or not it won) goes on the <b>Trooper line</b> beside the Billabong. From the second Trooper on, each one raises the price of every sheep caught in someone's hand.</p></li>
      <li><h3>Win the trick</h3><p>The highest Jumbuck wins, so a Jumbuck played when you cannot follow is a trump. With no Jumbuck, the highest card of the suit led wins.</p></li>
      <li><h3>The theft</h3><p>The winner may <b>grab the drinking jumbuck</b> into their hand (everyone sees who took it), and the next one is turned up. The winner leads the next trick.</p></li>
      <li><h3>The reckoning</h3><p>The hand ends after the trick in which the <b>third Trooper</b> rides up, or when any player has no cards left after a trick. You score <b>+1</b> per trick won and <b>+1</b> per Jumbuck in the tricks you won. Every Jumbuck still in your hand is <b>caught</b>: it costs you 1 point for each Trooper on the line (at least 1; 3 if the third Trooper ended the hand). Rare exception: if another 1 lands in the same trick as the third Trooper, both count, and each caught sheep costs 4.</p></li>
      <li><h3>Winning</h3><p>The highest total after every player has dealt wins. If totals are tied, the tied player with the most points in the last hand wins; if that is level too, the win is shared.</p></li>
    </ol>
    <p class="how__link"><a href="${RULEBOOK_URL}" target="_blank" rel="noopener" data-action="rulebook">Read the full rule book (PDF)</a></p>
  </div>`;
}

// ---------- the page ----------

function heroHtml() {
  const wide = assetUrl('hero-wide');
  const source = wide ? `<source media="(min-width: 700px)" srcset="${wide}">` : '';
  const fallback = img('key-art-main', { alt: 'Waltzing Matilda: the jolly swagman by the billabong with a jumbuck in his tucker bag, and the squatter and three troopers riding up.', cls: 'hero__img', label: 'Waltzing Matilda', w: 1000, h: 747 });
  return `<div class="hero__art"><picture>${source}${fallback}</picture></div>`;
}

/** Options for a seat's type select. `levels` is botLevels() (what the registry offers). */
export function seatTypeOptions(levels, selected) {
  const offered = levels.filter((l) => l.offered !== false);
  const have = new Set(offered.map((l) => l.id));
  const known = new Set(LEVELS.map((l) => l.id));
  const extra = offered.filter((l) => !known.has(l.id)).map((l) => ({ id: l.id, label: l.label }));
  const opts = [{ id: 'human', label: 'Human', ok: true }, ...[...LEVELS, ...extra].map((l) => ({ id: l.id, label: `${l.label} bot`, ok: have.has(l.id) }))];
  return opts.map((o) => `<option value="${o.id}"${o.id === selected ? ' selected' : ''}${o.ok ? '' : ' disabled'}>${esc(o.label)}${o.ok ? '' : ' (not available yet)'}</option>`).join('');
}

function seatFieldset(i, levels, setup) {
  const seat = setup.seats[i];
  const type = have(levels, seat.type) ? seat.type : 'easy';
  return `<fieldset class="seatform" data-seat="${i}"${i >= setup.players ? ' hidden' : ''}>
      <legend>Seat ${i + 1}</legend>
      <label class="field"><span>Player</span><select name="type${i}">${seatTypeOptions(levels, type)}</select></label>
      <label class="field"><span>Name <small>(optional)</small></span><input name="name${i}" type="text" maxlength="16" autocomplete="off" value="${esc(seat.name)}" placeholder="${i === 0 ? 'You' : `Seat ${i + 1}`}"></label>
    </fieldset>`;
}

function have(levels, id) {
  return id === 'human' || levels.some((l) => l.id === id && l.offered !== false);
}

/** The "Playtest rules" panel, generated from the engine's VARIANTS table. */
export function rulesPanelHtml(setup) {
  const rows = VARIANTS.map((v) => {
    const opts = v.values.map((x) => `<option value="${esc(x)}"${setup.rules[v.name] === x ? ' selected' : ''}>${esc(v.valueLabels[x])}${x === v.default ? ' (standard)' : ''}</option>`).join('');
    return `<div class="rule" data-rule="${v.name}"${v.onlyFor ? ` data-only-for="${v.onlyFor.join(',')}"` : ''}>
        <label for="rule-${v.name}"><span class="rule__id">${v.id}</span> ${esc(v.label)}</label>
        <select name="rule-${v.name}" id="rule-${v.name}">${opts}</select>
        <p class="rule__desc">${esc(v.description)}</p>
      </div>`;
  }).join('');
  return `<details class="rules" id="rules-panel">
      <summary><span>Playtest rules</span> <small id="rules-summary">standard</small></summary>
      <p class="rules__intro">Open design questions, as switches. Each game records which rules it used.</p>
      ${rows}
      <button type="button" class="btn btn--quiet" data-action="reset-rules">Standard rules</button>
    </details>
    <p class="rules-note" id="rules-note" role="status" hidden></p>`;
}

/** The whole landing / setup page. `levels` is botLevels(); `setup` the form defaults; `message` an error. */
export function landingHtml(levels, setup = DEFAULT_SETUP, message = '') {
  const seats = Array.from({ length: MAX_SEATS }, (_, i) => seatFieldset(i, levels, setup)).join('');
  const radios = PLAYER_COUNTS.map((n) => `<label class="seg"><input type="radio" name="players" value="${n}"${setup.players === n ? ' checked' : ''}><span>${n} players</span></label>`).join('');
  return `<div class="landing">
    <nav class="topnav" aria-label="Site">
      <span class="topnav__brand">Waltzing Matilda</span>
      <span class="topnav__links" id="topnav-links">
        <button type="button" class="linkbtn" data-action="open-rules">How to play</button>
        <button type="button" class="linkbtn" data-action="open-stats">Stats</button>
      </span>
    </nav>
    <header class="hero">
      ${heroHtml()}
      <h1 class="sr-only">Waltzing Matilda</h1>
      <div class="hero__text">
        <p class="hero__hook">Trumps aren't dealt. They're the squatter's sheep, and you steal them by winning tricks. Play them before the troopers come, or be caught with a jumbuck in your tucker bag.</p>
        <p class="hero__strap">Steal the sheep. Beat the troopers.</p>
        <p class="hero__sub">A trick-taking card game from the song, for 2 to 5 players. Win a trick, grab the sheep that came down to drink, and get rid of it before the Troopers ride up.</p>
      </div>
    </header>
    <ul class="stats" aria-label="At a glance">
      <li>${ICON_PLAYERS}<div><b>2-5</b><span>Players</span></div></li>
      <li>${ICON_TIME}<div><b>20-30</b><span>Minutes</span></div></li>
      <li>${ICON_AGE}<div><b>10+</b><span>Ages</span></div></li>
    </ul>
    <section class="panel setup-panel" aria-labelledby="setup-title">
      <h2 id="setup-title">Set up a game</h2>
      <form id="setup-form" novalidate>
        <fieldset class="players"><legend>Players</legend><div class="segs">${radios}</div></fieldset>
        <div class="setup__seats">${seats}</div>
        <p class="hint">Set every seat to a bot to watch a game. With two or more humans you pass the device, and a cover hides each hand between turns.</p>
        <label class="check"><input type="checkbox" name="autoPlayForced" id="autoPlayForced"${setup.autoPlayForced ? ' checked' : ''}><span><b>Play forced cards for me</b><small>When you have only one card you are allowed to play, play it automatically. Leave this off while you learn which cards are legal.</small></span></label>
        ${rulesPanelHtml(setup)}
        <p class="form-msg" role="alert">${esc(message)}</p>
        <button type="submit" class="btn btn--primary btn--big" id="start">Start game</button>
      </form>
    </section>
    <section class="panel" id="how" aria-labelledby="how-title">
      <h2 id="how-title">How to play</h2>
      ${howToPlayHtml()}
    </section>
    <footer class="footer">
      <span><b>Game design: Dean Morris</b> &middot; Wombat Game Factory &middot; London, UK</span>
      <span>© 2026 Dean Morris. All rights reserved. &middot; Rule book v8 &middot; Prototype</span>
    </footer>
  </div>`;
}

// ---------- form helpers ----------

/** Reads the form into a setup object (never throws). */
export function readSetup(form) {
  const v = (n) => (form.elements[n] ? form.elements[n].value : '');
  const checked = form.querySelector('input[name="players"]:checked');
  const players = checked ? Number(checked.value) : 4;
  const seats = Array.from({ length: MAX_SEATS }, (_, i) => ({ type: v(`type${i}`) || (i === 0 ? 'human' : 'easy'), name: v(`name${i}`).trim() }));
  const rules = {};
  for (const def of VARIANTS) rules[def.name] = v(`rule-${def.name}`) || def.default;
  const auto = form.elements.autoPlayForced;
  return { players, seats, rules, autoPlayForced: !!(auto && auto.checked) };
}

/** Shows only the seats and rule rows that apply, and keeps the "non-standard rules" note honest. */
export function syncSetupForm(form) {
  const setup = readSetup(form);
  form.querySelectorAll('fieldset.seatform').forEach((fs) => { fs.hidden = Number(fs.dataset.seat) >= setup.players; });
  form.querySelectorAll('.rule[data-only-for]').forEach((row) => {
    row.hidden = !row.dataset.onlyFor.split(',').map(Number).includes(setup.players);
  });
  const code = safeCode(setup);
  const summary = form.querySelector('#rules-summary');
  const note = form.querySelector('#rules-note');
  if (summary) summary.textContent = code === 'std' ? 'standard' : `non-standard: ${code}`;
  if (note) {
    note.hidden = code === 'std';
    note.textContent = code === 'std' ? '' : `Non-standard rules are on (${code}). This is a playtest game, not standard Waltzing Matilda, and the result is recorded with these rules.`;
  }
}

/** The rules code for a setup, 'std' when standard. Never throws. */
export function safeCode(setup) {
  try { return rulesCode(resolveVariants(setup.rules), setup.players); } catch { return 'std'; }
}

/** Typed names made unique (case-insensitive): two "Sam"s become "Sam" and "Sam 2". */
export function uniqueNames(names) {
  const seen = new Map();
  return names.map((n) => {
    if (!n) return n;
    const key = n.toLowerCase();
    const k = (seen.get(key) || 0) + 1;
    seen.set(key, k);
    return k === 1 ? n : `${n} ${k}`;
  });
}

/** Whether a setup has two or more humans (pass-and-play). */
export function humanCount(setup) {
  return setup.seats.slice(0, setup.players).filter((s) => s.type === 'human').length;
}
