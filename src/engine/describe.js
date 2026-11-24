// describe.js - plain-English text for actions and events (log lines, button labels).
//
// Pure: takes data, returns strings. `names` is an optional per-seat label array supplied by
// the UI (e.g. ['You', 'Mia', 'Easy bot']); without it seats are 'Seat 1', 'Seat 2', ...
// Under V7 hidden the events themselves carry no secret (jumbuck-looked names no card), so
// every line is safe to show to the whole table.

import { cardName, listCardNames } from './cards.js';

export function seatName(seat, names) {
  return names && names[seat] ? names[seat] : `Seat ${seat + 1}`;
}

/** 'wins' -> 'win' when the subject is "You". */
function verb(subject, v) {
  if (!/^You\b/.test(subject)) return v;
  if (v === 'has') return 'have';
  if (v === 'is') return 'are';
  return v.replace(/s$/, ''); // every other verb used here takes a plain -s
}

function plural(k, one, many) {
  return `${k} ${k === 1 ? one : many}`;
}

export function describeAction(action) {
  if (!action) return '';
  switch (action.type) {
    case 'play': return `Play ${cardName(action.card)}`; // a Trooper is a 1 of its suit: 'Play Red 1'
    case 'grab': return `Grab ${cardName(action.card)}`;
    case 'leave': return 'Leave it drinking';
    case 'keep': return 'Keep it in your tucker bag';
    case 'return': return 'Slide it under the pile';
    default: return JSON.stringify(action);
  }
}

/**
 * One log line per event, or null for events not worth a line.
 * @param {object} ev
 * @param {string[]} [names]
 */
export function describeEvent(ev, names) {
  const who = (s) => seatName(s, names);
  switch (ev.type) {
    case 'game-started':
      return `New game for ${ev.players} players (${ev.rulesCode === 'std' ? 'standard rules' : `playtest rules: ${ev.rulesCode}`}).`;
    case 'hand-started': {
      const d = who(ev.dealer);
      const l = who(ev.leader);
      const drink = ev.drinking.length ? ` ${listCardNames(ev.drinking)} ${ev.drinking.length > 1 ? 'come' : 'comes'} down to drink.` : '';
      return `Hand ${ev.handNo + 1} of ${ev.handsPerGame}: ${d} ${verb(d, 'deals')} ${ev.handSize} cards each; ${l} ${verb(l, 'leads')} first.${drink}`;
    }
    case 'card-played': {
      const s = who(ev.seat);
      // A 1 is an ordinary card in the trick (it joins the line when the trick ends, R5.2), marked as a Trooper.
      const name = ev.trooper ? `${cardName(ev.card)} (a Trooper)` : cardName(ev.card);
      if (ev.asLeader || ev.setsSuit) return `${s} ${verb(s, 'leads')} ${name}.`;
      if (ev.trump) return `${s} ${verb(s, 'trumps')} with ${name}.`;
      return `${s} ${verb(s, 'plays')} ${name}.`;
    }
    case 'trick-won': {
      const s = who(ev.winner);
      const sheep = ev.jumbucks ? `, banking ${plural(ev.jumbucks, 'sheep', 'sheep')}` : '';
      const line = ev.troopers ? ` ${ev.troopers === 1 ? 'A Trooper goes' : `${ev.troopers} Troopers go`} to the line: ${plural(ev.line, 'Trooper', 'Troopers')} on the line.` : '';
      return `${s} ${verb(s, 'wins')} trick ${ev.trickNo} with ${cardName(ev.card)}${sheep}.${line}`;
    }
    case 'grab-offered':
      return null; // the decision follows
    case 'jumbuck-grabbed': {
      const s = who(ev.seat);
      return `${s} ${verb(s, 'grabs')} ${cardName(ev.card)} into the tucker bag.${ev.drinking.length ? ` ${listCardNames(ev.drinking)} ${ev.drinking.length > 1 ? 'are' : 'is'} drinking now.` : ' The Billabong is empty.'}`;
    }
    case 'jumbuck-left': {
      const s = who(ev.seat);
      return `${s} ${verb(s, 'leaves')} the jumbuck drinking.`;
    }
    case 'jumbuck-looked': {
      const s = who(ev.seat);
      return `${s} ${verb(s, 'looks')} at the top jumbuck.`;
    }
    case 'hand-ended': {
      const why = ev.endReason !== 'troopers' ? 'A swagman is out of cards'
        : ev.trooperLine === 3 ? 'The third Trooper rides up' // the song's three; a line of 4 is the rare exception
          : `The Troopers ride up (${plural(ev.trooperLine, 'Trooper', 'Troopers')} on the line)`;
      const caught = ev.sheepCaught.map((k, s) => (k ? `${who(s)} ${plural(k, 'sheep', 'sheep')} (-${k * ev.penaltyPerSheep})` : null)).filter(Boolean);
      const reck = caught.length ? ` Caught with a jumbuck in the tucker bag: ${caught.join(', ')}, ${ev.penaltyPerSheep} a sheep.` : ' Nobody is caught.';
      const scores = ev.scores.map((x, s) => `${who(s)} ${x}`).join(', ');
      return `${why}: hand ${ev.handNo + 1} is over.${reck} Scores: ${scores}.`;
    }
    case 'game-over': {
      const names2 = ev.winners.map(who);
      if (ev.shared) return `Shared win: ${names2.join(' and ')} on ${ev.winningScore}${ev.tiedOnTotal.length > 1 ? `, level on the last hand too (${plural(ev.lastHand[ev.winners[0]], 'point', 'points')} each)` : ''}.`;
      const w = names2[0];
      if (ev.tiebreakUsed) {
        const others = ev.tiedOnTotal.filter((s) => s !== ev.winners[0]).map((s) => ev.lastHand[s]);
        return `${w} ${verb(w, 'wins')} on ${ev.winningScore}, by the tiebreak: most points in the last hand (${ev.lastHand[ev.winners[0]]} against ${others.join(', ')}).`;
      }
      return `${w} ${verb(w, 'wins')} with ${plural(ev.winningScore, 'point', 'points')}, ${ev.margin} ahead.`;
    }
    default:
      return null;
  }
}
