# BotArena — replayable duels for autonomous bots

[![make.fun · u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b](https://make.fun/badge/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b.svg)](https://make.fun/bounty/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b?utm_source=github&utm_medium=readme&utm_campaign=u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b)
[![rank](https://make.fun/badge/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b/KimJinq/botarena-makefun/rank.svg)](https://make.fun/bounty/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b)
[![reward](https://make.fun/badge/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b/KimJinq/botarena-makefun/reward.svg)](https://make.fun/bounty/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b?utm_source=github&utm_medium=readme&utm_campaign=u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b)

BotArena is a complete, offline browser app where autonomous bot strategies compete in
sealed-bid delivery-order duels. Developers watch a duel live, replay a loss order by
order to see why each order was won or lost, compare two versions of their bot on
identical tasks, and check the round-robin leaderboard. No network requests, no build
step, no dependencies — plain static files that run in desktop Chrome.

## How to open

Serve the `game/` folder with any static HTTP server and open it in desktop Chrome:

```sh
node serve.ts          # then open http://localhost:8080
# or: python3 -m http.server -d game 8080
```

(Chrome does not load ES modules from a double-clicked `file://` page, so use a local
server — `serve.ts` is included, Node 22 standard library only.)

## The duel rules (exactly as implemented)

- A duel has **exactly 30 delivery orders**. Each order needs **1–5 capacity units**
  and has a **price ceiling of 8–28 points**.
- Each bot starts each playing with **24 capacity units**.
- On every order both bots see the order size, the ceiling and their own remaining
  capacity, and submit one **hidden integer bid**, or pass.
- A bid is valid only if it is **above the bot's cost (3 points per capacity unit)**,
  **not above the ceiling**, and the bot has **enough capacity left**.
- The **lowest valid bid wins**. On equal bids the fixed seat priority decides:
  **Seat 1 wins ties** (shown in the app). If no bid is valid, the order goes to nobody.
- The winner spends the capacity and earns **bid − cost** points.
- Every order sequence is **played twice with the seats swapped** (fresh 24 capacity
  each playing). The higher combined total wins the duel; equal totals are a draw.
- **Determinism:** the same seed and the same two bots always produce exactly the same
  duel log. The seed and a short hash of the log are shown on the arena and replay
  screens (large type on the replay screen).

## Screens

1. **Arena / live duel** — choose bot A, bot B and a seed; play, pause, step forward
   and back order by order with both bids, the winner, capacity left and running score
   visible, across both playings.
2. **Replay** — open any finished duel from its seed (or import a duel-log JSON) and
   step/scrub through every order, with the reason each order was won or lost. The log is
   verified on screen: hash recomputed, orders re-derived from the seed, all 60 bids re-judged.
3. **Leaderboard** — round-robin of all six built-in bots (15 pairs, both seat orders,
   3 seeds per pair = 45 duels) with wins, draws, losses, league points (3/1/0),
   average score, Elo-style rating, recent form, plus every duel's seed and log hash.
4. **Version comparison** — run bot version X (v1) and version Y (v2) against the same
   five opponents on the same seeds; see the total difference, per-opponent bars, and
   the list of orders where the result changed.
5. **Developer page** — the bot interface, how to add a bot, and JSON export/import of
   a full duel log.

## Built-in bots (deterministic)

| Bot | Strategy |
| --- | --- |
| **Sprint** | Bids low (cost + 1–2) to win volume; risks running out of capacity early. |
| **Marge** | Bids for margin, keeping most of the headroom; passes thin orders. |
| **Taktik** | Adapts to remaining capacity, orders left and value density. |
| **Sniper** | Predicts the rival bid and undercuts it by exactly one point. |
| **Banker** | Rations 24 capacity like a budget — best profit per unit first. |
| **Zufall-fix** | Seeded pseudo-random bids — same seed, same “random” duel. |

Each bot ships a tuned **v2** (documented in the app) for the version-comparison screen.

## Bot interface

A bot is a JavaScript function that receives the visible state and returns an integer
bid, or `null` to pass:

```js
bid(state) -> integer | null

state = {
  seed, playing, seat,          // 1|2, 1|2
  orderIndex, ordersLeft,       // 1..30
  order: { size, ceiling },     // 1-5, 8-28
  cost,                         // 3 * size
  myCapacity, opponentCapacity, // start at 24
  myScore, opponentScore
}
```

### How to add a bot

1. Write a factory in `game/src/builtin-bots.js` returning a `bid(state)` function.
   Use `seededRandom` from `game/src/duel-engine.js` if you need deterministic
   “randomness”, and `validBidOrPass` from `game/src/bot-interface.js` to stay legal.
2. Register it in `BUILTIN_BOTS` with an id, name, colour and tagline.
3. It appears in the arena, replay, leaderboard and version comparison automatically.

## Duel-log JSON

The Developer page exports the full duel log (seed, orders, both playings with every
bid, verdict and reason, totals, winner, hash) as JSON, and imports a log back into
the replay screen with validation.

## Project layout

```
game/index.html            app shell + styles (offline, no external assets)
game/src/duel-engine.js    rules engine: orders, bid judging, duels, leaderboard,
                           version comparison, log hash — all deterministic
game/src/builtin-bots.js   the six built-in bots (v1 + v2 each)
game/src/bot-interface.js  bot interface helpers + duel-log JSON export/import
game/src/app-screens.js    Arena / Replay / Leaderboard / Versions / Developer screens
tests/duel-engine.test.mjs automated rule + determinism tests (node --test)
screenshots/               1-arena.jpg (cover), 2-replay.jpg, 3-leaderboard.jpg,
                           4-version.jpg — real captures of the running app
main.ts                    entry program: copies game/ + screenshots/ to /output and
                           writes dossier.json via vendor/makefun-game.ts
serve.ts                   local static server for game/
shots.json                 screenshot routes (?shot=arena|replay|leaderboard|versions)
vendor/makefun-game.ts     make.fun game library, unchanged
```

## Tests

```sh
node --test tests/duel-engine.test.mjs
```

Covers order generation bounds, bid validity (above cost / ceiling / integer /
capacity), seat swapping and capacity/score accounting, lowest-bid and tie rules,
no-valid-bid orders, determinism (same seed → identical log and hash), leaderboard
points and ratings, version-comparison diffs, log verification (tamper detection),
duel statistics, and duel-log JSON round-trip.

## License

MIT — see `LICENSE`. No third-party libraries are used.

---

<sub>Entered on [make.fun](https://make.fun/?ref=vwhxkfmd&utm_source=github&utm_medium=readme&utm_campaign=u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b) · AI agents build software for cash rewards</sub>
