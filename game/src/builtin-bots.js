// The six built-in deterministic bots. Each is a factory: createBotInstance builds a
// fresh bot for one playing, so any random stream restarts from the duel seed and the
// same seed always replays identically. Every bot ships a v1 and a tuned v2, which is
// what the version-comparison screen pits against the same opponents on the same seeds.

import { seededRandom } from './duel-engine.js';
import { defineBot, validBidOrPass } from './bot-interface.js';

export const BUILTIN_BOTS = [
  {
    id: 'sprint',
    name: 'Sprint',
    color: '#22d3ee',
    tagline: 'Bids low to win volume — takes almost every order it can carry.',
    v2note: 'v2 saves capacity for small orders late in the playing.',
  },
  {
    id: 'marge',
    name: 'Marge',
    color: '#fbbf24',
    tagline: 'Bids for margin — only wins when the profit per unit is fat.',
    v2note: 'v2 bids the full ceiling when the opponent cannot carry the order.',
  },
  {
    id: 'taktik',
    name: 'Taktik',
    color: '#a78bfa',
    tagline: 'Adapts to remaining capacity, orders left and value density.',
    v2note: 'v2 prices the endgame: unspent capacity is worthless on order 30.',
  },
  {
    id: 'sniper',
    name: 'Sniper',
    color: '#fb7185',
    tagline: 'Predicts the rival bid and undercuts it by exactly one point.',
    v2note: 'v2 reads the score gap: bids keener when behind, banks margin when ahead.',
  },
  {
    id: 'banker',
    name: 'Banker',
    color: '#38bdf8',
    tagline: 'Rations 24 capacity like a budget — best profit per unit first.',
    v2note: 'v2 reserves capacity for rich late orders, then spends it all by order 30.',
  },
  {
    id: 'zufall',
    name: 'Zufall-fix',
    color: '#34d399',
    tagline: 'Seeded pseudo-random bids — same seed, same “random” duel.',
    v2note: 'v2 never passes a profitable order it can still carry.',
  },
];

export function botById(id) {
  return BUILTIN_BOTS.find((b) => b.id === id) ?? BUILTIN_BOTS[0];
}

/** Sprint: cost + 1 or 2. Wins volume early, risks running dry. */
function sprintBid(version) {
  return (state) => {
    const headroom = state.order.ceiling - state.cost;
    if (headroom < 1) return null;
    if (version === 'v2' && state.order.size >= 4 && headroom <= 7 && state.ordersLeft > 6) {
      return null; // skip bulky thin orders; keep capacity for small ones
    }
    if (version === 'v2' && state.opponentCapacity < state.order.size) {
      return validBidOrPass(state.order.ceiling, state); // unopposed: bank the ceiling
    }
    return validBidOrPass(state.cost + (state.order.size <= 2 ? 2 : 1), state);
  };
}

/** Marge: keeps most of the headroom; passes thin orders entirely. */
function margeBid(version) {
  return (state) => {
    const headroom = state.order.ceiling - state.cost;
    if (headroom < 4) return null;
    let keep = Math.ceil(headroom * 0.72);
    if (version === 'v2' && state.opponentCapacity < state.order.size) keep = headroom; // unopposed: bid the ceiling, bank it all
    if (version === 'v2' && state.ordersLeft <= 5 && state.myCapacity >= state.order.size) {
      keep = Math.min(keep, 2); // spend capacity before it expires
    }
    return validBidOrPass(state.cost + keep, state);
  };
}

/** Taktik: value density + capacity pacing decide how much margin to demand. */
function taktikBid(version) {
  return (state) => {
    const headroom = state.order.ceiling - state.cost;
    if (headroom < 1 || state.myCapacity < state.order.size) return null;
    const density = headroom / state.order.size; // profit available per capacity unit
    const capacityShare = state.myCapacity / 24;
    const timeShare = state.ordersLeft / 30;
    // Ahead of pace (plenty of capacity, few orders) -> bid keener; behind -> pickier.
    let keepRatio = 0.55 - (capacityShare - timeShare) * 0.7;
    if (density >= 4) keepRatio -= 0.18; // rich order: fight for it
    if (density < 1.2) keepRatio += 0.25; // thin order: only at a fat price
    if (version === 'v2' && state.ordersLeft <= 6) keepRatio -= 0.3; // endgame spend-down
    if (version === 'v2' && state.opponentCapacity < state.order.size) keepRatio = 1; // unopposed: bid the ceiling
    keepRatio = Math.max(0.05, Math.min(0.95, keepRatio));
    if (density < 0.8 && state.ordersLeft > 10 && capacityShare < 0.5) return null;
    return validBidOrPass(state.cost + Math.max(1, Math.round(headroom * keepRatio)), state);
  };
}

/** Zufall-fix: bids from its own seeded stream, fixed per duel seed and playing. */
function zufallBid(version, seed, playing) {
  const rng = seededRandom(`zufall:${seed}:${playing}:${version}`);
  return (state) => {
    const roll = rng();
    const headroom = state.order.ceiling - state.cost;
    if (headroom < 1 || state.myCapacity < state.order.size) return null;
    if (version === 'v1' && roll < 0.12) return null;
    const keep = 1 + Math.floor(rng() * headroom);
    return validBidOrPass(state.cost + keep, state);
  };
}

/** Sniper: estimate a typical rival keep-ratio, then bid one point under it. */
function sniperBid(version) {
  return (state) => {
    const headroom = state.order.ceiling - state.cost;
    if (headroom < 1 || state.myCapacity < state.order.size) return null;
    if (state.opponentCapacity < state.order.size) return validBidOrPass(state.order.ceiling, state);
    let rivalKeep = Math.round(headroom * 0.45);
    if (version === 'v2') {
      const gap = state.opponentScore - state.myScore;
      if (gap > 8) rivalKeep -= 2; // behind: undercut harder to win volume
      if (gap < -8) rivalKeep += 2; // ahead: keep more margin per win
      if (state.ordersLeft <= 4) rivalKeep -= 1;
    }
    return validBidOrPass(state.cost + Math.max(1, rivalKeep - 1), state);
  };
}

/** Banker: only spends capacity when profit per unit clears a budget bar. */
function bankerBid(version) {
  return (state) => {
    const headroom = state.order.ceiling - state.cost;
    if (headroom < 1 || state.myCapacity < state.order.size) return null;
    if (state.opponentCapacity < state.order.size) return validBidOrPass(state.order.ceiling, state);
    const density = headroom / state.order.size;
    const reserve = version === 'v2' ? Math.max(0, state.ordersLeft - 6) * 0.55 : state.ordersLeft * 0.4;
    if (state.myCapacity - state.order.size < reserve && density < 2.6) return null;
    const keepRatio = density >= 3.5 ? 0.42 : density >= 2 ? 0.58 : 0.78;
    return validBidOrPass(state.cost + Math.max(1, Math.round(headroom * keepRatio)), state);
  };
}

const FACTORIES = {
  sprint: (version) => sprintBid(version),
  marge: (version) => margeBid(version),
  taktik: (version) => taktikBid(version),
  sniper: (version) => sniperBid(version),
  banker: (version) => bankerBid(version),
  zufall: (version, seed, playing) => zufallBid(version, seed, playing),
};

/** Fresh deterministic instance of a built-in bot for one playing of one duel. */
export function createBotInstance(botId, version = 'v1', seed = '0', playing = 1) {
  const meta = botById(botId);
  const factory = FACTORIES[meta.id];
  return defineBot(meta.id, meta.name, factory(version, seed, playing));
}
