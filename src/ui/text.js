// text.js - the sentences the UI shows: trick log lines, turn prompts, hover hints, the grab
// reminders, tiebreak explanations. Pure functions of data (no DOM), so they run in Node tests.
//
// `names` is the per-seat label array from the controller ('You', 'Mia', 'Easy bot 2' ...).
// A seat called "You" gets second-person verbs ("You led", "your tucker bag").

import { SUIT_NAMES, cardSuit, cardName, listCardNames, isTrooper, isJumbuck, isCamp, legalActionsFromView } from '../engine/index.js';

const isYou = (name) => name === 'You';

/** 'Sam' -> "Sam's", 'You' -> 'your'. */
export function poss(name) {
  return isYou(name) ? 'your' : `${name}'s`;
}

/** Third-person verb to the form that agrees with the name ('wins' -> 'win' for You). */
function v(name, third, second) {
  return isYou(name) ? (second || third.replace(/s$/, '')) : third;
}

const suitName = (s) => SUIT_NAMES[s];
const sheep = (k) => `${k} sheep`;

/** "Jumbucks were led" / "Red was led". */
export function ledText(suit) {
  return suit === 'jumbuck' ? 'Jumbucks were led' : `${suitName(suit)} was led`;
}

/**
 * One plain-English line for a finished trick, e.g.
 * "Mia led Red 7; Sam had no Red and trumped with Jumbuck 4 and wins, banking 1 sheep; Ann followed with Red 2."
 * @param {{leader:number, ledSuit:string|null, plays:{seat:number, card:string, trump:boolean}[]}} trick
 * @param {object} ev  the trick-won event
 */
export function trickSentence(trick, ev, names) {
  const led = trick.ledSuit;
  let line = ev.line - trick.plays.filter((p) => isTrooper(p.card)).length;
  let suitSet = false;
  const parts = trick.plays.map((p) => {
    const who = names[p.seat];
    const win = p.seat === ev.winner;
    let clause;
    if (isTrooper(p.card)) {
      line += 1;
      clause = `${who} played a Trooper (${line} on the line)`;
    } else if (!suitSet) {
      suitSet = true;
      clause = `${who} led ${cardName(p.card)}`;
    } else if (p.trump) clause = `${who} had no ${suitName(led)} and trumped with ${cardName(p.card)}`;
    else if (cardSuit(p.card) === led) clause = `${who} followed with ${cardName(p.card)}`;
    else clause = `${who} had no ${suitName(led)} and threw ${cardName(p.card)}`;
    if (win) clause += ` and ${v(who, 'wins')}${ev.jumbucks ? `, banking ${sheep(ev.jumbucks)}` : ''}`;
    return clause;
  });
  if (ev.winner === null) return `${parts.join('; ')}. Nothing but Troopers, so nobody wins the trick.`;
  return `${parts.join('; ')}.`;
}

/** The short banner under the trick: "Sam wins with Jumbuck 4 (trump), banking 2 sheep". */
export function winnerBanner(banner, names) {
  if (banner.winner === null) return 'Nothing but Troopers: nobody wins this trick.';
  const who = names[banner.winner];
  const trump = banner.byJumbuck ? ' (trump)' : '';
  const bank = banner.jumbucks ? `, banking ${sheep(banner.jumbucks)}` : '';
  return `${who} ${v(who, 'wins')} with ${cardName(banner.card)}${trump}${bank}`;
}

/** "Take the sheep into your tucker bag" prompt for the grab step. `view` = the deciding seat's view. */
export function grabPrompt(view) {
  if (view.rules.THIRD_TWIST === 'hidden') {
    return view.peek
      ? `You won the trick and look at the top jumbuck: ${cardName(view.peek)}. Keep it in your tucker bag, or slide it under the pile?`
      : 'You won the trick. Look at the top jumbuck, then keep it or slide it under the pile.';
  }
  const d = view.drinking;
  if (d.length > 1) return `You won the trick. Grab one of the drinking jumbucks (${listCardNames(d)}) into your tucker bag, or leave them.`;
  return `You won the trick. Grab ${d.length ? cardName(d[0]) : 'the jumbuck'} into your tucker bag, or leave it drinking.`;
}

/**
 * What the human should do now, as a sentence. `view` = the seat's view.
 */
export function turnPrompt(view) {
  if (view.phase === 'grab') return grabPrompt(view);
  const t = view.trick;
  const hand = view.hand;
  const acts = legalActionsFromView(view);
  const camp = hand.filter(isCamp);
  const troopers = hand.filter(isTrooper);
  const led = t ? t.ledSuit : null;
  if (led === null) {
    const prefix = t ? 'A Trooper was led, so no suit is set yet. ' : 'You lead. ';
    if (camp.length) return `${prefix}Play a camp card: its suit becomes the suit led. A Jumbuck or a Trooper can be led only when that is all you hold.`;
    if (hand.some(isJumbuck)) return `${prefix}You hold no camp cards, so you must lead a Jumbuck.`;
    return `${prefix}You hold only Troopers, so you play one.`;
  }
  const follow = hand.filter((c) => cardSuit(c) === led);
  if (follow.length) {
    const orTrooper = view.rules.TROOPER_PLAY === 'any' && troopers.length ? ', or play a Trooper instead' : '';
    if (acts.length === 1) return `${ledText(led)}. ${cardName(acts[0].card)} is the only card you can play.`;
    if (follow.length === 1 && !orTrooper) return `${ledText(led)}. ${cardName(follow[0])} is your only ${suitName(led)} card, so it is the only card you can play.`;
    return `${ledText(led)}. You hold ${led === 'jumbuck' ? 'Jumbucks' : suitName(led)}, so you must follow suit${orTrooper}.`;
  }
  if (acts.length === 1) return `${ledText(led)} and you have none. ${cardName(acts[0].card)} is your last card, so you play it.`;
  const jumbucks = hand.filter(isJumbuck);
  if (led === 'jumbuck') return `${ledText(led)} and you have none. Play anything: you cannot win this trick.`;
  if (jumbucks.length) return `${ledText(led)} and you have no ${suitName(led)}. Play anything. A Jumbuck is trump: it beats every camp card.`;
  return `${ledText(led)} and you have no ${suitName(led)}. Play anything. You have no Jumbuck, so you cannot win this trick.`;
}

/** The sentence for the status line when a bot or another human is to act. */
export function waitingText(board, names, seatTypes) {
  if (board.phase === 'over') return 'Game over.';
  if (board.toAct === null) return '';
  const who = names[board.toAct];
  const bot = seatTypes && seatTypes[board.toAct] !== 'human';
  if (board.phase === 'grab') return `${who} won the trick and ${isYou(who) ? 'are' : 'is'} ${bot ? 'deciding' : 'to decide'} about the drinking jumbuck.`;
  return `${who} ${isYou(who) ? 'are' : 'is'} ${bot ? 'thinking' : 'to play'}.`;
}

/** The price of a caught sheep, in words: "1 point" / "3 points". */
export const points = (k) => `${k} point${k === 1 ? '' : 's'}`;

/** Hover / tap hint for a card the human may play, from previewCard(). */
export function previewText(pv, names) {
  if (!pv) return '';
  const name = cardName(pv.card);
  if (pv.kind === 'trooper') {
    let s = `A Trooper never wins and does not set the suit. It goes on the trooper line (${pv.line} of ${pv.limit}); a caught sheep would then cost ${points(pv.price)}.`;
    if (pv.thirdEnds) s += ' It is the third Trooper: the hand ends after this trick and every sheep still in a hand is caught.';
    else if (pv.final && pv.winnerSeat !== null) s += ` ${names[pv.winnerSeat]} ${v(names[pv.winnerSeat], 'wins')} the trick.`;
    return s;
  }
  if (pv.kind === 'lead') {
    const what = cardSuit(pv.card) === 'jumbuck' ? 'Jumbucks' : suitName(cardSuit(pv.card));
    return `${name}: you would lead ${what}. Everyone else must follow ${what === 'Jumbucks' ? 'Jumbucks' : 'suit'} if they can.`;
  }
  const trumpNote = pv.trump ? ' A Jumbuck is trump, so it beats every camp card.' : '';
  if (pv.wins) {
    const grab = pv.grab ? ` You could then grab ${listCardNames(pv.grab.drinking)}${pv.grab.handEndsIfLeft ? ' (but the hand ends straight after, so a grabbed sheep is caught)' : ''}.` : '';
    const bank = pv.jumbucks ? `, banking ${sheep(pv.jumbucks)}` : '';
    if (pv.final) return `${name} wins the trick${bank}.${trumpNote}${grab}`;
    return `${name} would win the trick as it stands; ${pv.remaining} still to play.${trumpNote}`;
  }
  const w = names[pv.winnerSeat];
  if (pv.final) return `${name} loses: ${w} ${v(w, 'wins')} with ${cardName(pv.winnerCard)}.`;
  return `${name} would not win as it stands (${w} ${isYou(w) ? 'are' : 'is'} ahead with ${cardName(pv.winnerCard)}; ${pv.remaining} still to play).${trumpNote}`;
}

/**
 * The reminder under a grab option, from previewGrab(): what happens if the player chooses it.
 */
export function grabHintText(gh) {
  if (gh.type === 'grab') {
    const nm = cardName(gh.card);
    if (gh.ends) return gh.caughtOwn.includes(gh.card)
      ? `This hand is ending: if you grab ${nm} it will be caught, and it costs you ${points(gh.endPrice)}.`
      : `This hand is ending, but grabbing ${nm} puts a card in your hand, so the hand goes on.`;
    return `${nm} goes into your tucker bag as a trump. Play it before the hand ends: every sheep still in your hand then costs ${points(gh.price)} now, more as Troopers arrive.`;
  }
  if (gh.type === 'leave') return gh.ends ? 'Leave it: the hand ends now, with the sheep still drinking.' : 'Leave it drinking: it stays out of your tucker bag, and the next trick winner may grab it.';
  if (gh.type === 'keep') return gh.ends
    ? `This hand is ending: if you keep it, it is caught and costs you ${points(gh.endPrice)}.`
    : `Keep it: it goes into your tucker bag and nobody else knows. Play it before the hand ends: a sheep still in your hand then costs ${points(gh.price)} now, more as Troopers arrive.`;
  return 'Slide it under the pile: nobody learns whether you kept it or not.';
}

/** "This hand is ending: the sheep will be caught" warning, or ''. */
export function grabWarning(hints) {
  for (const gh of hints) {
    if ((gh.type === 'grab' || gh.type === 'keep') && gh.ends && gh.caughtOwn.length) return 'This hand is ending: a sheep you grab will be caught.';
  }
  return '';
}

/** Players who share a total, grouped: [[seat, seat], ...] only groups of two or more. */
export function tiedGroups(result) {
  const byTotal = new Map();
  for (const r of result.ranking) {
    if (!byTotal.has(r.total)) byTotal.set(r.total, []);
    byTotal.get(r.total).push(r.seat);
  }
  return [...byTotal.values()].filter((g) => g.length > 1);
}

/**
 * The tiebreak explanation for the end screen. It names only players who were tied on the top
 * total (R9.2: most points in the last hand), or returns '' when nobody was tied at the top.
 */
export function tiebreakText(result, names) {
  const tied = result.tiedOnTotal;
  if (tied.length < 2) return '';
  const label = (s) => names[s];
  const join = (seats) => (seats.length === 1 ? label(seats[0]) : seats.length === 2 ? `${label(seats[0])} and ${label(seats[1])}` : `${seats.slice(0, -1).map(label).join(', ')} and ${label(seats[seats.length - 1])}`);
  const head = `${join(tied)} tied on ${result.winningScore}.`;
  const counts = `Points in the last hand: ${tied.map((s) => `${label(s)} ${result.lastHand[s]}`).join(', ')}.`;
  if (result.shared && !result.tiebreakUsed) return `${head} ${counts} Still level, so the win is shared.`;
  if (result.tiebreakUsed) {
    const w = result.winners;
    return `${head} Tiebreak: most points in the last hand. ${counts} ${join(w)} ${w.length > 1 ? 'share the win' : (isYou(label(w[0])) ? 'win' : 'wins')}.`;
  }
  return head;
}

/** One-line summary of the hand for the log. */
export function handEndText(ev, names) {
  const scores = ev.scores.map((x, s) => `${names[s]} ${x}`).join(', ');
  const why = ev.endReason === 'troopers' ? 'The third Trooper rode up' : 'A player ran out of cards';
  return `${why}. Hand ${ev.handNo + 1} scores: ${scores}.`;
}

export { listCardNames };
