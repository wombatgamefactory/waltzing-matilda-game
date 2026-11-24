// components.js - HTML string builders for the game screen: seats, the Billabong, the trooper line,
// the trick, the hand, the grab step, the score pad, the log and the overlays (pass-and-play cover,
// the reckoning at the end of a hand, the end of the game).
// Pure string functions of a view-model `vm` built in main.js; no DOM access, no game logic.
//
// vm = { board, names, types, humanSeats, me, shown, hand, reasons, hints, grabHints, myTurn, view,
//        ui, log, state (read-only: handLog, result, params), frame (the playback frame or null) }

import { SUIT_NAMES, cardSuit, cardName, isTrooper, isJumbuck, penaltyPerSheep, describeAction } from '../engine/index.js';
import { esc, img, cardImg, cardBackImg, badgeImg, iconImg, avatarId } from './assets.js';
import { turnPrompt, waitingText, winnerBanner, tiebreakText, grabHintText, grabWarning, points, playName } from './text.js';

export { esc };

const youName = (n) => n === 'You';
const plural = (k, one, many) => `${k} ${k === 1 ? one : many}`;

export function typeLabel(type) {
  if (type === 'human') return 'Human';
  return `${type.charAt(0).toUpperCase()}${type.slice(1)} bot`;
}

function badge(vm, s) {
  const t = vm.types[s];
  return `<span class="badge badge--${t === 'human' ? 'human' : 'bot'}">${esc(typeLabel(t))}</span>`;
}

function avatar(s, cls = 'seat__avatar') {
  return img(avatarId(s), { cls, alt: '', label: '', w: 192, h: 192 });
}

/** A small row of Jumbuck faces (the tucker bag, the caught sheep). */
function miniCards(cards, cls = '') {
  if (!cards.length) return '<span class="muted">none</span>';
  return `<span class="mini ${cls}">${cards.map((c) => `<span class="mini__card" title="${esc(cardName(c))}">${cardImg(c, { alt: cardName(c) })}</span>`).join('')}</span>`;
}

// ---------- seats ----------

export function seatHtml(vm, s, area) {
  const b = vm.board;
  const name = vm.names[s];
  const live = vm.shown === s && vm.hand;
  const toAct = b.toAct === s && b.phase !== 'over';
  const tags = [];
  if (b.phase !== 'over' && b.dealer === s) tags.push('<span class="tag tag--dealer" title="Dealer this hand">Dealer</span>');
  if (toAct) tags.push(`<span class="tag tag--turn">${b.phase === 'grab' ? 'Deciding' : (vm.types[s] === 'human' && vm.humanSeats.length === 1 ? 'Your turn' : 'To play')}</span>`);
  const bag = b.bag ? b.bag[s] : (live ? vm.hand.filter(isJumbuck) : null); // under the hidden tucker bag only your own is known
  const cards = b.handCounts ? b.handCounts[s] : (live ? vm.hand.length : null);
  const winning = b.trick && b.trick.winner === s;
  const handPts = b.tricksWon[s] + b.sheepBanked[s] * b.bankValue;
  const bagLabel = bag === null ? 'Tucker bag: hidden' : `${plural(bag.length, 'sheep', 'sheep')} in the tucker bag${bag.length ? ': each one is caught if still in hand when the hand ends' : ''}`;
  return `<article class="seat area-${area}${toAct ? ' is-turn' : ''}${winning ? ' is-winning' : ''}" data-seat="${s}" aria-label="${esc(name)}">
    <header class="seat__head">
      ${avatar(s)}
      <div class="seat__id"><b class="seat__name">${esc(name)}</b>${badge(vm, s)}</div>
      <div class="seat__tags">${tags.join('')}</div>
      <div class="seat__cards" title="Cards in hand" aria-label="${cards === null ? 'Cards in hand: hidden' : plural(cards, 'card', 'cards') + ' in hand'}"><b class="seat__cardsnum" data-cards="${s}">${cards === null ? '?' : cards}</b><small>cards in hand</small></div>
    </header>
    <div class="seat__chips">
      <span class="schip schip--tricks${b.fx && b.fx.won === s ? ' fx-bump' : ''}" title="Tricks won this hand: +1 point each">${img('tricks-pile', { cls: 'schip__icon', alt: '', label: '', w: 160, h: 160 })}<b>${b.tricksWon[s]}</b><i>tricks</i></span>
      <span class="schip schip--banked" title="Jumbucks in the tricks you won this hand: +${b.bankValue} point each">${badgeImg('jumbuck', 'schip__icon')}<b>${b.sheepBanked[s]}</b><i>banked</i></span>
      <span class="schip schip--bag${bag && bag.length ? ' has-sheep' : ''}${b.fx && b.fx.grab && b.fx.grab.seat === s ? ' fx-bump' : ''}" data-bag="${s}" title="${esc(bagLabel)}">${img('tucker-bag', { cls: 'schip__icon schip__icon--bag', alt: '', label: '', w: 192, h: 192 })}<b>${bag === null ? '?' : bag.length}</b><i>in bag</i></span>
    </div>
    ${bag && bag.length ? `<div class="seat__bagcards" aria-label="Jumbucks in ${esc(poss(name))} hand">${miniCards(bag)}</div>` : ''}
    <footer class="seat__score">
      <span class="total" title="Total over finished hands. This hand so far: ${handPts} point${handPts === 1 ? '' : 's'}, before any caught sheep">Total <b>${b.totals[s]}</b>${handPts && b.phase !== 'over' ? `<small class="plus"> +${handPts}</small>` : ''}</span>
    </footer>
  </article>`;
}

function poss(name) {
  return youName(name) ? 'your' : `${name}'s`;
}

// ---------- the table: seats round the Billabong and the trick ----------

export function tableHtml(vm) {
  const n = vm.board.n;
  const seats = [];
  for (let k = 0; k < n; k++) {
    const s = (vm.me + k) % n;
    seats.push(seatHtml(vm, s, k === 0 ? 'me' : `r${k}`));
  }
  return `<div class="table" data-n="${n}">
    ${seats.slice(1).join('')}
    <div class="area-centre">${centreHtml(vm)}</div>
    ${seats[0]}
  </div>`;
}

// ---------- status, Billabong, trooper line, trick ----------

export function statusHtml(vm) {
  const b = vm.board;
  const names = vm.names;
  let line1;
  if (b.phase === 'over') line1 = 'Game over';
  else {
    const hand = `Hand ${Math.min(b.handNo + 1, b.handsPerGame)} of ${b.handsPerGame}`;
    const trick = `Trick ${b.trickNo + (b.phase === 'grab' ? 0 : 1)}`;
    line1 = `${hand} &middot; ${trick} &middot; Dealer: ${esc(names[b.dealer])}`;
  }
  let prompt = '';
  if (vm.myTurn && vm.view && !vm.frame) prompt = turnPrompt(vm.view);
  else prompt = waitingText(b, names, vm.types);
  return `<div class="status" role="status"><p class="status__line">${line1}</p><p class="status__prompt" id="prompt">${esc(prompt)}</p></div>`;
}

export function billabongHtml(vm) {
  const b = vm.board;
  const hidden = b.hidden;
  const left = b.pileCount === null ? null : b.pileCount;
  const pile = left === 0
    ? '<div class="billabong__pile is-empty" title="No jumbucks face down"><span class="billabong__slot"></span></div>'
    : `<div class="billabong__pile" title="${left === null ? 'Jumbucks wait face down (the count is hidden)' : plural(left, 'jumbuck', 'jumbucks') + ' face down on the Billabong'}">${cardBackImg('billabong__back', true)}<b class="billabong__count">${left === null ? '?' : left}</b></div>`;
  const drinking = b.drinking.map((c) => `<li class="drink" data-drink="${c}" title="${esc(cardName(c))} is drinking: the trick winner may grab it">${cardImg(c, { alt: cardName(c) })}</li>`).join('');
  // No visible caption (removed 04/11/2026): the same information is the accessible label of the scene.
  let label;
  if (hidden) label = 'The Billabong. Hidden tucker bag: the jumbucks wait face down. A trick winner looks at the top one, then keeps it or slides it under the pile.';
  else if (!b.drinking.length) label = 'The Billabong is empty: nothing left to grab.';
  else label = `The Billabong. ${listNames(b.drinking)} ${b.drinking.length > 1 ? 'are' : 'is'} drinking. The next trick winner may grab ${b.drinking.length > 1 ? 'one' : 'it'}.`;
  return `<div class="billabong" role="group" aria-label="${esc(label)}">
    <div class="billabong__scene">
      ${img('billabong', { cls: 'billabong__img', alt: 'The Billabong: a still pool under a coolibah, with a jumbuck drinking', label: 'Billabong', w: 1000, h: 699 })}
      ${pile}
      <ul class="billabong__drinking" aria-label="Face-up jumbucks">${drinking}</ul>
    </div>
  </div>`;
}

function listNames(cards) {
  const n = cards.map(cardName);
  return n.length <= 1 ? n.join('') : `${n.slice(0, -1).join(', ')} and ${n[n.length - 1]}`;
}

export function trooperHtml(vm) {
  const b = vm.board;
  const price = penaltyPerSheep(b.rules, b.line, null);
  const toEnd = b.troopersToEnd;
  const added = b.fx && b.fx.troopersAdded ? b.fx.troopersAdded : 0;
  const cards = b.lineCards || [];
  // Three slots: the third Trooper ends the hand. A fourth slot appears only when a line of 4 actually happens (two 1s landing together).
  const count = Math.max(toEnd, b.line);
  const slots = Array.from({ length: count }, (_, i) => {
    const filled = i < b.line;
    const card = cards[i];
    const suit = card ? cardSuit(card) : '';
    const fresh = added > 0 && filled && i >= b.line - added;
    const title = filled ? `Trooper ${i + 1} has ridden up${card ? `: ${cardName(card)}` : ''}` : `Trooper ${i + 1} not yet played`;
    return `<li class="tslot${filled ? ' is-filled' : ''}${suit ? ` tslot--${suit}` : ''}${i >= toEnd ? ' tslot--extra' : ''}${fresh ? ' fx-arrive' : ''}" title="${esc(title)}">${iconImg('trooper', 'tslot__icon')}<span class="tslot__n">${i + 1}</span></li>`;
  }).join('');
  const note = b.line > toEnd ? `${plural(b.line, 'Trooper', 'Troopers')} on the line: the hand is over.` : b.line === toEnd ? 'The third Trooper has ridden up: the hand is over.' : 'The third Trooper ends the hand. Every 1 is a Trooper.';
  return `<div class="troopers" aria-label="${b.line > toEnd ? `Trooper line: ${b.line} Troopers` : `Trooper line: ${b.line} of ${toEnd}`}">
    <p class="troopers__title">Trooper line</p>
    <ol class="tline">${slots}</ol>
    <p class="troopers__price">A caught sheep costs <b>${esc(points(price))}</b> now.</p>
    <p class="troopers__note">${esc(note)}</p>
  </div>`;
}

export function trickHtml(vm) {
  const b = vm.board;
  const names = vm.names;
  const t = b.trick;
  const startSeat = t ? t.leader : (b.toAct !== null ? b.toAct : 0);
  const order = t ? t.seats : Array.from({ length: b.n }, (_, k) => (startSeat + k) % b.n).filter((s) => !b.handCounts || b.handCounts[s] > 0);
  const slots = order.map((s) => {
    const idx = t ? t.plays.findIndex((x) => x.seat === s) : -1;
    const p = idx >= 0 ? t.plays[idx] : null;
    if (!p) return `<li class="tplay tplay--empty"><span class="tplay__slot"></span><span class="tplay__who">${esc(names[s])}</span></li>`;
    const win = t.winner === s;
    const tags = [];
    if (idx === 0) tags.push('led');
    if (isTrooper(p.card)) tags.push('Trooper');
    if (p.trump) tags.push('trump');
    if (win) tags.push('wins');
    return `<li class="tplay${win ? ' is-winner' : ''}${p.trump ? ' is-trump' : ''}${isTrooper(p.card) ? ' is-trooper' : ''}${t.winner !== null && !win ? ' is-lost' : ''}"><span class="tplay__card">${cardImg(p.card, { alt: playName(p.card) })}</span><span class="tplay__who">${esc(names[s])}</span><span class="tplay__tags">${tags.map((x) => `<i class="mark mark--${x.toLowerCase()}">${x}</i>`).join('')}</span></li>`;
  }).join('');
  let title;
  if (!t) title = `Trick ${b.trickNo + 1}`;
  else if (t.ledSuit) title = `Trick ${t.n} &middot; <span class="led led--${t.ledSuit}">${badgeImg(t.ledSuit, 'led__badge')}${esc(t.ledSuit === 'jumbuck' ? 'Jumbucks led' : `${SUIT_NAMES[t.ledSuit]} led`)}</span>`;
  else title = `Trick ${t.n}`;
  let banner = b.banner;
  if (!banner && t && t.done) banner = { winner: t.winner, card: t.winningCard, jumbucks: t.jumbucks, byJumbuck: t.byJumbuck, troopers: t.plays.filter((p) => isTrooper(p.card)).length, line: b.line };
  let msg = '';
  if (banner) msg = winnerBanner(banner, names);
  else if (!t) msg = b.toAct !== null && b.phase === 'play' ? `${names[b.toAct]} ${youName(names[b.toAct]) ? 'lead' : 'leads'} the next trick.` : '';
  return `<div class="trick"><p class="trick__title">${title}</p><ol class="tplays">${slots}</ol><p class="trick__msg${banner ? ' is-banner' : ''}" id="trick-msg">${esc(msg)}</p></div>`;
}

function centreHtml(vm) {
  const b = vm.board;
  if (b.phase === 'over') {
    return `${statusHtml(vm)}<div class="scene">${billabongHtml(vm)}${trooperHtml(vm)}</div><div class="trick"><p class="trick__title">Game over</p></div>`;
  }
  return `${statusHtml(vm)}<div class="scene">${billabongHtml(vm)}${trooperHtml(vm)}</div>${trickHtml(vm)}`;
}

// ---------- the hand ----------

export function handHtml(vm) {
  const hand = vm.hand;
  if (!hand) return '';
  const items = hand.map((card, i) => {
    const reason = vm.reasons.get(card) || null;
    const hint = vm.hints.get(card) || null;
    const legal = vm.myTurn && vm.state.phase === 'play' && !reason;
    const suit = cardSuit(card);
    const cls = ['card', `card--${suit}`];
    if (!vm.myTurn || vm.state.phase !== 'play') cls.push('is-wait');
    else if (legal) cls.push('is-legal'); else cls.push('is-blocked');
    if (i === 0 || cardSuit(hand[i - 1]) !== suit) cls.push('is-first');
    if (vm.ui.selected === card) cls.push('is-selected');
    let mark = '';
    if (legal && hint && hint.kind === 'follow') mark = `<span class="card__hint ${hint.wins ? 'is-win' : 'is-lose'}" aria-hidden="true">${hint.wins ? '&#10003;' : '&#10007;'}</span>`;
    const title = !vm.myTurn ? `${cardName(card)}: wait for your turn` : (vm.state.phase === 'grab' ? 'Decide about the drinking jumbuck first' : (reason || `Play ${cardName(card)}`));
    const hintSr = legal && hint && hint.kind === 'follow' ? (hint.wins ? ' (would win the trick as it stands)' : ' (would not win)') : '';
    const one = isTrooper(card);
    if (one) cls.push('is-trooper'); // the printed face carries the handcuffs; no extra badge
    const sr = one ? `${cardName(card)}, a Trooper (goes to the line after the trick)` : cardName(card);
    return `<button type="button" class="${cls.join(' ')}" data-action="play" data-card="${card}" title="${esc(title)}" aria-label="${esc(sr + hintSr)}"${legal ? '' : ' aria-disabled="true"'}>${cardImg(card)}${mark}</button>`;
  }).join('');
  return `<div class="hand" role="group" aria-label="Your hand, sorted by suit">${items}</div>`;
}

/** The grab step: a clear "Grab / Leave it" choice, with what each would do and the risk. */
export function grabHtml(vm) {
  const view = vm.view;
  const hints = vm.grabHints;
  const hidden = vm.state.rules.THIRD_TWIST === 'hidden';
  const price = hints.length ? hints[0].price : 1;
  const warn = grabWarning(hints);
  // Only say the price can rise when it can: not on a trick that ends the hand, not once the line has reached
  // the limit, and not under a playtest penalty that never changes (QA v2 S2).
  const limit = vm.state.params.troopersToEnd;
  const thirdPrice = penaltyPerSheep(vm.state.rules, limit, 'troopers');
  const rises = vm.state.line.length < limit && !hints.some((gh) => gh.ends) && thirdPrice > price;
  const rise = rises ? ` (more as Troopers arrive: ${points(thirdPrice)} if the third Trooper ends the hand)` : '';
  const options = hints.map((gh) => {
    const text = esc(grabHintText(gh));
    if (gh.type === 'grab') {
      return `<li class="gopt"><button type="button" class="gopt__card" data-action="decide" data-type="grab" data-card="${gh.card}" title="Grab ${esc(cardName(gh.card))}">${cardImg(gh.card, { alt: cardName(gh.card) })}</button>
        <div class="gopt__body"><button type="button" class="btn btn--primary" data-action="decide" data-type="grab" data-card="${gh.card}">Grab ${esc(cardName(gh.card))}</button><p class="gopt__text">${text}</p></div></li>`;
    }
    const label = describeAction({ type: gh.type });
    const face = gh.type === 'keep' && view.peek ? `<span class="gopt__card gopt__card--peek">${cardImg(view.peek, { alt: cardName(view.peek) })}</span>` : '<span class="gopt__card gopt__card--none" aria-hidden="true"></span>';
    return `<li class="gopt">${face}<div class="gopt__body"><button type="button" class="btn${gh.type === 'keep' ? ' btn--primary' : ''}" data-action="decide" data-type="${gh.type}">${esc(label)}</button><p class="gopt__text">${text}</p></div></li>`;
  }).join('');
  return `<div class="grab" role="group" aria-label="${hidden ? 'Keep or return the top jumbuck' : 'Grab or leave the drinking jumbuck'}">
    <p class="grab__title">${hidden ? 'The theft: look at the top jumbuck' : 'The theft: grab the jumbuck, or leave it?'}</p>
    ${warn ? `<p class="grab__warn" role="alert">${esc(warn)}</p>` : ''}
    <ul class="gopts">${options}</ul>
    <p class="grab__risk">The risk: a sheep still in your hand when the hand ends is caught, and costs ${esc(points(price))} now${esc(rise)}. A Jumbuck is trump, so it wins tricks, but you can play it only when you cannot follow suit or have nothing else to lead.</p>
  </div>`;
}

export function handBoxHtml(vm) {
  const who = vm.humanSeats.length > 1 ? `${esc(vm.names[vm.shown])}'s hand` : 'Your hand';
  if (vm.hand === null) {
    // Pass-and-play and it is not this human's decision (or nobody is human): never show a hand.
    if (vm.humanSeats.length === 0) return '';
    return `<div class="handbox handbox--hidden"><p class="handbox__title">Hands are hidden</p>${cardBackImg('handbox__back')}</div>`;
  }
  const grabbing = vm.myTurn && vm.state.phase === 'grab';
  const playing = vm.myTurn && vm.state.phase === 'play';
  const legend = playing && vm.view.trick && vm.view.trick.ledSuit
    ? '<p class="legend"><span class="hint-dot is-win">&#10003;</span> would win the trick as it stands <span class="hint-dot is-lose">&#10007;</span> would not. Your 1s are Troopers: they win like any card, but add to the line. Dimmed cards cannot be played: hover or tap one to see why.</p>'
    : (playing ? '<p class="legend">You lead: play a camp card. Dimmed cards cannot be played: hover or tap one to see why.</p>' : '');
  const title = `${who} <span>sorted by suit</span>`;
  return `<div class="handbox${vm.myTurn ? ' is-turn' : ''}">
    ${grabbing ? grabHtml(vm) : ''}
    <p class="handbox__title">${title}</p>
    <div class="hand-wrap">${handHtml(vm)}</div>
    ${legend}
    <p class="preview" id="preview" aria-live="polite"></p>
    <p class="note" id="note" role="status">${esc(vm.ui.note || '')}</p>
  </div>`;
}

// ---------- score pad and log ----------

export function padHtml(vm) {
  const b = vm.board;
  const log = vm.state.handLog;
  const names = vm.names;
  const rows = [];
  for (let h = 0; h < b.handsPerGame; h++) {
    if (h < log.length && (h < b.handNo || b.phase === 'over')) {
      const rec = log[h];
      rows.push(`<tr><th scope="row">Hand ${h + 1}</th>${rec.scores.map((x, s) => `<td title="${esc(`${rec.tricksWon[s]} tricks + ${rec.sheepBanked[s] * rec.bankValue} for sheep banked - ${rec.sheepCaught[s] * rec.penaltyPerSheep} for ${plural(rec.sheepCaught[s], 'sheep', 'sheep')} caught`)}">${x}</td>`).join('')}</tr>`);
    } else if (h === b.handNo && b.phase !== 'over') {
      rows.push(`<tr class="is-now"><th scope="row">Hand ${h + 1} <small>so far</small></th>${names.map((_, s) => `<td title="Tricks and sheep banked so far, before any caught sheep">${b.tricksWon[s] + b.sheepBanked[s] * b.bankValue}</td>`).join('')}</tr>`);
    } else {
      rows.push(`<tr class="is-todo"><th scope="row">Hand ${h + 1}</th>${names.map(() => '<td>&middot;</td>').join('')}</tr>`);
    }
  }
  return `<table class="pad"><caption class="sr-only">Score pad</caption>
    <thead><tr><th scope="col"></th>${names.map((n, s) => `<th scope="col" title="${esc(n)}">${avatar(s, 'pad__avatar')}<span class="pad__name">${esc(n)}</span></th>`).join('')}</tr></thead>
    <tbody>${rows.join('')}</tbody>
    <tfoot><tr><th scope="row">Total</th>${b.totals.map((t) => `<td>${t}</td>`).join('')}</tr>
      <tr class="pad__left"><th scope="row" title="Jumbucks caught over the game (for interest; it decides nothing)">Caught</th>${b.caught.map((x) => `<td>${x}</td>`).join('')}</tr></tfoot></table>`;
}

export function logHtml(vm) {
  const items = vm.log.slice().reverse().slice(0, 60).map((l) => `<li class="log__item log__item--${l.kind || 'info'}">${esc(l.text)}</li>`).join('');
  return `<ol class="log__list" id="log" aria-label="What has happened, newest first">${items || '<li class="log__item">Nothing yet.</li>'}</ol>`;
}

export function sideHtml(vm) {
  const open = (k, d = true) => (vm.ui.panels[k] === undefined ? d : vm.ui.panels[k]) ? ' open' : '';
  return `<aside class="side">
    <details class="panel" data-panel="pad"${open('pad')}><summary>Score pad</summary>${padHtml(vm)}</details>
    <details class="panel" data-panel="log"${open('log')}><summary>What happened</summary>${logHtml(vm)}</details>
  </aside>`;
}

// ---------- overlays ----------

/** Pass-and-play cover: nothing from the game is in the DOM while it is up. */
export function coverHtml(vm, seat, phase) {
  const name = vm.names[seat];
  const msg = phase === 'grab' ? 'You won the trick: decide about the drinking jumbuck.' : 'It is your turn to play.';
  return `<div class="cover" id="cover" role="dialog" aria-modal="true" aria-labelledby="cover-title">
    <div class="cover__card">
      ${avatar(seat, 'cover__avatar')}
      <p class="cover__kicker">Pass the device</p>
      <h2 id="cover-title">Pass to ${esc(name)}</h2>
      <p class="cover__msg">${esc(msg)} Everyone else look away.</p>
      <button type="button" class="btn btn--primary btn--big" data-action="reveal" data-seat="${seat}">I am ${esc(name)}: show my hand</button>
    </div>
  </div>`;
}

/** "The reckoning": the end-of-hand summary. */
export function handSummaryHtml(vm, modal) {
  const ev = modal.event;
  const names = vm.names;
  const rec = vm.state.handLog[modal.handNo];
  const last = vm.state.phase === 'over' && modal.handNo === vm.state.handLog.length - 1;
  const outOf = rec ? rec.handsAtEnd.map((h, s) => (h.length === 0 ? s : -1)).filter((s) => s >= 0) : [];
  const outNames = outOf.map((s) => names[s]).join(' and ');
  const outVerb = outOf.length === 1 && !youName(names[outOf[0]]) ? 'has' : 'have';
  const why = ev.endReason === 'troopers'
    ? (ev.trooperLine > 3 ? `The Troopers have ridden up: ${plural(ev.trooperLine, 'Trooper', 'Troopers')} on the line (two 1s landed together).` : `The third Trooper has ridden up: ${plural(ev.trooperLine, 'Trooper', 'Troopers')} on the line.`)
    : `${outNames || 'A player'} ${outNames ? outVerb : 'has'} no cards left, with ${plural(ev.trooperLine, 'Trooper', 'Troopers')} on the line.`;
  const rows = names.map((n, s) => {
    const caught = ev.caughtCards[s];
    const tricks = ev.tricksWon[s];
    const sheep = ev.sheepBanked[s] * ev.bankValue;
    const cost = ev.sheepCaught[s] * ev.penaltyPerSheep;
    const caughtCell = caught.length
      ? `${miniCards(caught, 'mini--caught')}<small class="cost">${plural(caught.length, 'sheep', 'sheep')} &times; ${ev.penaltyPerSheep} = &minus;${cost}</small>`
      : '<span class="clean">Clean</span>';
    return `<tr class="${caught.length ? 'is-caught' : ''}"><th scope="row"><span class="who">${avatar(s, 'pad__avatar')}${esc(n)}</span></th><td class="num">${tricks}</td><td class="num">${sheep}</td><td>${caughtCell}</td><td class="num"><b>${ev.scores[s]}</b></td><td class="num">${ev.totals[s]}</td></tr>`;
  }).join('');
  const anyCaught = ev.sheepCaught.some((k) => k > 0);
  const title = `Hand ${modal.handNo + 1} of ${vm.board.handsPerGame} is over`;
  return `<div class="overlay" data-overlay="hand"><div class="end end--hand" role="dialog" aria-modal="true" aria-labelledby="hand-title">
    <p class="end__kicker">The reckoning</p>
    <h2 id="hand-title">${esc(title)}</h2>
    <p class="end__lead">${esc(why)} Every sheep still in a hand is caught and costs ${esc(points(ev.penaltyPerSheep))}.</p>
    <p class="quote">&ldquo;Whose is that jumbuck you've got in your tucker bag?&rdquo;</p>
    <div class="table-wrap"><table class="summary"><thead><tr><th scope="col">Player</th><th scope="col" title="+1 per trick won">Tricks</th><th scope="col" title="Jumbucks in the tricks you won">Sheep banked</th><th scope="col">Caught in the tucker bag</th><th scope="col">Score</th><th scope="col">Total</th></tr></thead><tbody>${rows}</tbody></table></div>
    <p class="end__note">${anyCaught ? 'Score = tricks + sheep banked &minus; caught sheep.' : 'Nobody was caught this time. Score = tricks + sheep banked.'}</p>
    <div class="end__buttons"><button type="button" class="btn btn--primary btn--big" data-action="continue" id="continue">${last ? 'See the final result' : 'Deal the next hand'}</button></div>
  </div></div>`;
}

export function gameEndHtml(vm) {
  const result = vm.state.result;
  const names = vm.names;
  const winners = result.winners;
  const wName = winners.map((s) => names[s]);
  let headline;
  if (result.shared) headline = `Shared win: ${wName.slice(0, -1).join(', ')}${wName.length > 1 ? ' and ' : ''}${wName[wName.length - 1]}`;
  else headline = `${wName[0]} ${youName(wName[0]) ? 'win' : 'wins'}!`;
  const rows = result.ranking.map((r) => {
    const win = winners.includes(r.seat);
    const eq = result.ranking.filter((x) => x.rank === r.rank).length > 1 ? '=' : '';
    return `<li class="rank${win ? ' is-winner' : ''}"><span class="rank__pos">${eq}${r.rank}</span>${avatar(r.seat, 'rank__avatar')}<span class="rank__who"><b>${esc(names[r.seat])}</b>${badge(vm, r.seat)}${win ? `<i class="crown">${result.shared ? 'Shared win' : 'Winner'}</i>` : ''}</span><span class="rank__cols" title="Jumbucks caught over the game (for interest; it decides nothing)">${img('tucker-bag', { cls: 'rank__bag', alt: '', label: '', w: 192, h: 192 })}<small>${plural(result.caught[r.seat], 'sheep', 'sheep')} caught</small></span><span class="rank__total"><b>${r.total}</b> pts</span></li>`;
  }).join('');
  const tb = tiebreakText(result, names);
  const code = vm.state.rulesCode;
  const padRows = vm.state.handLog.map((h, i) => `<tr><th scope="row">Hand ${i + 1}</th>${h.scores.map((x) => `<td>${x}</td>`).join('')}</tr>`).join('');
  return `<div class="overlay" data-overlay="end"><div class="end end--game" role="dialog" aria-modal="true" aria-labelledby="end-title">
    <p class="end__kicker">&ldquo;You'll never catch me alive,&rdquo; said he.</p>
    <h2 id="end-title">${esc(headline)}</h2>
    ${tb ? `<p class="end__tiebreak" id="tiebreak">${esc(tb)}</p>` : ''}
    <ol class="ranking" aria-label="Final ranking">${rows}</ol>
    <details class="panel"><summary>Score pad</summary><table class="pad pad--end"><thead><tr><th></th>${names.map((n) => `<th>${esc(n)}</th>`).join('')}</tr></thead><tbody>${padRows}</tbody><tfoot><tr><th>Total</th>${result.totals.map((t) => `<td>${t}</td>`).join('')}</tr><tr class="pad__left"><th>Caught</th>${result.caught.map((x) => `<td>${x}</td>`).join('')}</tr></tfoot></table></details>
    <p class="end__rules">${code === 'std' ? 'Standard rules.' : `Non-standard rules were on: ${esc(code)}.`}</p>
    <div class="end__buttons" id="end-buttons">
      <button type="button" class="btn btn--primary btn--big" data-action="again">Play again</button>
      <button type="button" class="btn" data-action="new">Change setup</button>
      <button type="button" class="btn btn--quiet" data-action="review">Look at the table</button>
      <button type="button" class="btn btn--quiet" data-action="open-stats">Stats</button>
    </div>
  </div></div>`;
}

export function endBarHtml(vm) {
  const result = vm.state.result;
  const w = result.winners.map((s) => vm.names[s]).join(' and ');
  return `<div class="endbar" role="status"><span><b>Game over.</b> ${esc(result.shared ? `Shared win: ${w}.` : `${w} ${youName(w) ? 'win' : 'wins'}.`)}</span><button type="button" class="btn btn--primary" data-action="again">Play again</button><button type="button" class="btn" data-action="show-end">Show result</button><button type="button" class="btn btn--quiet" data-action="open-stats">Stats</button></div>`;
}

