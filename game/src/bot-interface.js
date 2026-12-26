// The BotArena bot interface and duel-log export/import.
//
// A bot is a plain JavaScript object with an id, a name and one function:
//
//   bid(state) -> integer bid, or null to pass
//
// state = {
//   seed, playing (1|2), seat (1|2), orderIndex (1..30), ordersLeft,
//   order: { size (1-5), ceiling (8-28) }, cost (= 3 * size),
//   myCapacity, opponentCapacity, myScore, opponentScore
// }
//
// A bid only counts when it is an integer above cost, at most the ceiling, and the
// bot still has enough capacity. To add your own bot, write such an object (a factory
// if it needs its own seeded random stream) and register it in builtin-bots.js —
// the arena, replay, leaderboard and version comparison pick it up automatically.

import { verifyDuelLog } from './duel-engine.js';

/** Wrap a bid function as a bot the engine can seat. */
export function defineBot(id, name, bidFunction) {
  if (typeof bidFunction !== 'function') throw new Error(`bot ${id}: bid must be a function`);
  return { id, name, bid: bidFunction };
}

/** Clamp a wanted bid into the valid range, or pass when no valid bid exists. */
export function validBidOrPass(wanted, state) {
  if (state.myCapacity < state.order.size) return null;
  if (state.order.ceiling <= state.cost) return null;
  return Math.max(state.cost + 1, Math.min(state.order.ceiling, Math.round(wanted)));
}

/** Export a full duel log as pretty JSON text (seed, orders, both playings, hash). */
export function exportDuelLogJson(log) {
  return JSON.stringify(log, null, 2);
}

/** Import and validate a duel log JSON text; throws with a readable reason if bad. */
export function importDuelLogJson(text) {
  let log;
  try {
    log = JSON.parse(text);
  } catch {
    throw new Error('That is not valid JSON.');
  }
  if (!log || log.game !== 'BotArena') throw new Error('Not a BotArena duel log (missing game: "BotArena").');
  if (!Array.isArray(log.orders) || log.orders.length !== 30) throw new Error('A duel log holds exactly 30 orders.');
  if (!Array.isArray(log.playings) || log.playings.length !== 2) throw new Error('A duel log holds two playings (seats swapped).');
  for (const playing of log.playings) {
    if (!Array.isArray(playing.entries) || playing.entries.length !== 30) {
      throw new Error('Each playing holds 30 order entries.');
    }
  }
  if (typeof log.seed !== 'string' || typeof log.hash !== 'string') {
    throw new Error('A duel log carries its seed and hash as strings.');
  }
  // Deep check: hash recomputed, orders re-derived from the seed, every bid re-judged.
  const verdict = verifyDuelLog(log);
  if (!verdict.ok) throw new Error(`Duel log failed verification: ${verdict.problems[0]}.`);
  return log;
}
