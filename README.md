# Waltzing Matilda

A trick-taking card game for 2 to 5 players, played in the browser. About 20 to 30 minutes a game, ages 10 and up.

*Steal the sheep. Beat the troopers.* The trump suit is not dealt. The Jumbucks are the squatter's sheep, waiting at the Billabong with one of them down at the water's edge, and you steal them by winning tricks. Play them before the troopers come, or be caught with a jumbuck in your tucker bag.

**Play it online: <https://www.wombatgamefactory.com/waltzing-matilda-game/>**

## How a game goes

- The deck is 52 cards: four camp suits numbered 1 to 10 (Yellow, Green, Red and Blue) and twelve **Jumbucks** (1 to 12, the trump suit). The **1 of each suit is a Trooper**. The Jumbucks wait face down on the **Billabong** with the top one turned up. Nobody is dealt a Jumbuck.
- Everyone gets 12 cards (2 or 3 players), 10 (4 players) or 8 (5 players). The deal is random from the 40 camp cards; with 2 or 3 players some camp cards stay out, unseen. Everybody deals once, so a game is one hand per player.
- The player left of the dealer leads a camp card (a 1 counts; a Jumbuck only if that is all you hold). You must follow the suit led if you can. If you cannot, you may play anything, and a Jumbuck will trump.
- A 1 is a **Trooper**, and also an ordinary card of its suit: it follows suit like any card, it can be led, and it can win a trick if it is the highest card of the suit. You may play a 1 on another suit only when you cannot follow. When the trick is over, every 1 played in it (whoever played it, and whether or not it won) goes on the **Trooper line**, and from the second Trooper on, each one raises the price of every sheep caught in a hand.
- The highest Jumbuck wins the trick; with none, the highest card of the suit led wins. The winner may **grab the drinking jumbuck** into their hand (everyone sees who took it), and the next one is turned up. The winner leads next.
- The hand ends after the trick in which the **third Trooper** rides up, or when any player has no cards left after a trick. You score 1 point for each trick you won and 1 for each Jumbuck in the tricks you won. Every Jumbuck still in your hand is **caught** and costs you 1 point for each Trooper on the line (at least 1; 3 if the third Trooper ended the hand). Rare exception: if another 1 lands in the same trick as the third Trooper, both count, and each caught sheep costs 4.
- Highest total after every player has dealt wins. If totals are tied, the tied player with the most points in the last hand wins; if that is level too, the win is shared.

The printed rule book is in [`rules/`](rules/waltzing-matilda-rule-book-v8.pdf), and the page has a short how-to-play.

## What is in the game

- 2 to 5 seats. Each seat can be a human or an Easy, Medium or Hard bot. Set every seat to a bot to watch a game.
- Pass and play: with two or more humans on one device, a cover hides each hand between turns, including the decision about the drinking jumbuck.
- When you follow, a mark on each playable card shows whether it would win the trick as it stands, and every card you cannot play says why.
- For learners, you play every card yourself, even when only one is legal. Tick "Play forced cards for me" on the setup screen to have those played automatically.
- A **Playtest rules** panel on the setup screen with the rules that are still being tested (the caught-sheep penalty, points for banked sheep, the number of Jumbucks at two players, one or two sheep drinking, when a hand ends, and a hidden tucker bag). Every recorded game notes which rules it used.
- A local stats screen with CSV and JSON export, split by the rules each game was played under. Results stay in your browser.
- A built-in "report a problem" button (also Ctrl+Shift+B) that saves a JSON snapshot of the game as it stands, for bug reports. Nothing is sent automatically; it prepares an email to info@wombatgamefactory.com.
- The live site uses Google Analytics behind a cookie-consent banner. It counts games started and finished, and for each finished game sends a short anonymous summary: number of players, the kind of seat that won (human, a bot level, or shared), the winning score and margin, whether the tiebreak was used, how many sheep were grabbed and caught, and which rules were on. No names or free text are sent. Neither the banner nor Analytics loads on localhost.

## Run it locally

There is no build step and nothing to install. The game is plain JavaScript modules, HTML and CSS.

```sh
npm run dev
```

This serves the folder on <http://localhost:8080> (it uses `npx http-server`, so it needs Node.js and an internet connection the first time). Any other static file server works too: serve the repository root and open `index.html` through it. Opening the file directly from disk will not work in most browsers, because modules need a server.

Two URL options are handy while testing: `?seed=7` makes the deals repeatable, and `?botdelay=50` sets the pause (in milliseconds) before each bot move.

## Tests

```sh
npm test
```

Runs every Node test suite: the engine's purity, the rules (one check per numbered rule), a smoke test that plays thousands of bot games under every rules variant, the game controller, the bots, the simulator, the stats store, the analytics whitelist and the interface helpers. It needs only Node.js.

```sh
npm run test:browser
```

Drives the real page in headless Chromium: full games against each bot level at 2 to 5 players, pass-and-play, games under non-standard rules, the grab and the Troopers (the 1s), the stats screen and exports, the bug reporter and several screen widths. This one needs [Playwright](https://playwright.dev) (`npm install -g playwright`, then `npx playwright install chromium`); the tests look for it in the global npm folder, or in the folder named by the `PLAYWRIGHT_PATH` environment variable. It takes several minutes.

Two more scripts are for people preparing a release:

```sh
npm run qa      # a longer browser run from a sub-path, with screenshots in your temp folder
npm run sweep   # checks that nothing private or oversized is in the files that would be published
```

## The bots

- **Easy** plays a random legal card.
- **Medium** is a rule-of-thumb bot: it grabs a sheep only while few Troopers are on the line and it holds few sheep, avoids playing a 1 unless its rivals hold more sheep than it does, trumps with its lowest winning Jumbuck, and runs a short suit down to void.
- **Hard** searches: it samples the cards it cannot see, plays each candidate (the card, the grab) out to the end of the hand against Medium-style opponents, and picks the move with the best expected score margin. It runs in a Web Worker so the page never freezes.

The simulator can also seat three reference strategies that the page does not offer: one that always grabs, one that never grabs, and a naive one that grabs everything and plays a 1 at the first chance.

## Simulations

The bots and the rules can be measured without a browser. `npm run sim` plays many bot-versus-bot games and writes a JSON record; `tests/sim-report.mjs` summarises it.

```sh
# 400 four-player games, Medium at every seat, with 5% random noise so the seats are not copies of each other
npm run sim -- --players=4 --seats=medium --games=400 --seed=1 --jitter=5 --out=tests/tmp/medium.json

# 200 three-player games, one Hard against two Medium bots, under a non-standard rule set
npm run sim -- --players=3 --seats=hard,medium,medium --games=200 --seed=1 --variant.BANK=2 --variant.PENALTY=flat-2 --out=tests/tmp/hard-v-medium.json

node tests/sim-report.mjs tests/tmp/medium.json tests/tmp/hard-v-medium.json
```

The header of `tests/sim.mjs` lists every option. Output goes to `tests/tmp/`, which is not tracked.

## Project layout

```text
index.html, style.css      the page and its styles
src/engine/                the rules: pure functions on a plain-JSON game state (no DOM, no clock)
src/bots/                  Easy, Medium and Hard bots (and the simulator's reference strategies)
src/ui/                    the interface: setup page, game screen, stats, bug reporter, analytics
assets/                    runtime art, and manifest.json listing every image
rules/                     the printed rule book (PDF)
tests/                     Node suites, Playwright suites, the simulator and tests/qa (QA run and sweep)
```

The engine never touches the page, so the same code runs in the browser, in the Node tests and in the simulator.

## Credits

Game design: Dean Morris, Wombat Game Factory. Prototype art. Inspired by the Australian song "Waltzing Matilda" (words by A. B. "Banjo" Paterson, 1895, in the version published by Marie Cowan in 1903).

## Copyright

© 2026 Dean Morris. All rights reserved. See [LICENSE](LICENSE.md).
