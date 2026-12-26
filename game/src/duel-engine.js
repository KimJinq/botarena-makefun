// BotArena duel engine: sealed-bid delivery orders, exactly as the brief lays them out.
// A duel is 30 orders (1-5 capacity units, price ceiling 8-28 points) played twice with the
// seats swapped. Each bot starts each playing with 24 capacity. A bid is valid only above
// cost (3 points per unit), at or below the ceiling, with enough capacity left. The lowest
// valid bid wins and earns bid - cost; equal bids go to the fixed seat priority (Seat 1);
// no valid bid means the order goes to nobody. Same seed + same bots = same log, always.

export const ORDERS_PER_DUEL = 30;
export const START_CAPACITY = 24;
export const COST_PER_UNIT = 3;
export const SEAT_PRIORITY = 'Seat 1 wins ties (fixed)';

/** Deterministic string/number seed -> uint32 (FNV-1a). */
export function hashSeed(seed) {
  const text = String(seed);
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** Small fast deterministic PRNG (mulberry32): same seed, same stream, everywhere. */
export function seededRandom(seed) {
  let a = hashSeed(seed);
  return function nextRandom() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The 30 delivery orders of a duel: size 1-5 units, ceiling 8-28 points. */
export function generateOrders(seed) {
  const rng = seededRandom(`orders:${seed}`);
  const orders = [];
  for (let i = 0; i < ORDERS_PER_DUEL; i++) {
    orders.push({
      index: i + 1,
      size: 1 + Math.floor(rng() * 5),
      ceiling: 8 + Math.floor(rng() * 21),
    });
  }
  return orders;
}

export function orderCost(order) {
  return order.size * COST_PER_UNIT;
}

/** Why a bid counts or not: integer, above cost, at most the ceiling, capacity enough. */
export function judgeBid(bid, order, capacityLeft) {
  if (bid === null || bid === undefined) return { valid: false, why: 'passed' };
  if (!Number.isInteger(bid)) return { valid: false, why: 'not an integer bid' };
  if (capacityLeft < order.size) return { valid: false, why: 'not enough capacity left' };
  if (bid <= orderCost(order)) return { valid: false, why: `bid ${bid} is not above cost ${orderCost(order)}` };
  if (bid > order.ceiling) return { valid: false, why: `bid ${bid} is above the ceiling ${order.ceiling}` };
  return { valid: true, why: 'valid bid' };
}

/**
 * One playing of the order sequence. seat1Bot / seat2Bot are bid functions (see
 * bot-interface.js). Seat 1 has the fixed tie priority. Returns every order's record
 * plus the playing totals, so a replay can step through it move by move.
 */
export function playOnePlaying(orders, seat1Bot, seat2Bot, seed, playingNumber) {
  const seats = [
    { seat: 1, bot: seat1Bot, capacity: START_CAPACITY, score: 0, won: 0 },
    { seat: 2, bot: seat2Bot, capacity: START_CAPACITY, score: 0, won: 0 },
  ];
  const entries = orders.map((order) => {
    const bids = seats.map((me, i) => {
      const foe = seats[1 - i];
      const state = {
        seed,
        playing: playingNumber,
        seat: me.seat,
        orderIndex: order.index,
        ordersLeft: ORDERS_PER_DUEL - order.index + 1,
        order: { size: order.size, ceiling: order.ceiling },
        cost: orderCost(order),
        myCapacity: me.capacity,
        opponentCapacity: foe.capacity,
        myScore: me.score,
        opponentScore: foe.score,
      };
      const bid = me.bot.bid(state);
      return bid === undefined ? null : bid;
    });
    const judged = bids.map((bid, i) => judgeBid(bid, order, seats[i].capacity));
    let winnerSeat = null;
    let reason;
    if (judged[0].valid && judged[1].valid) {
      if (bids[0] === bids[1]) {
        winnerSeat = 1;
        reason = `Equal bids at ${bids[0]} — ${SEAT_PRIORITY}, so Seat 1 takes it.`;
      } else {
        winnerSeat = bids[0] < bids[1] ? 1 : 2;
        reason = `Lowest valid bid wins: ${Math.min(bids[0], bids[1])} beats ${Math.max(bids[0], bids[1])}.`;
      }
    } else if (judged[0].valid || judged[1].valid) {
      winnerSeat = judged[0].valid ? 1 : 2;
      const loser = judged[0].valid ? judged[1] : judged[0];
      reason = `Only Seat ${winnerSeat} bid validly; the other ${loser.why}.`;
    } else {
      reason = `No valid bid (${judged[0].why} / ${judged[1].why}) — the order goes to nobody.`;
    }
    let profit = 0;
    if (winnerSeat !== null) {
      const winner = seats[winnerSeat - 1];
      profit = bids[winnerSeat - 1] - orderCost(order);
      winner.capacity -= order.size;
      winner.score += profit;
      winner.won += 1;
    }
    return {
      playing: playingNumber,
      index: order.index,
      size: order.size,
      ceiling: order.ceiling,
      cost: orderCost(order),
      bidSeat1: bids[0],
      bidSeat2: bids[1],
      validSeat1: judged[0].valid,
      validSeat2: judged[1].valid,
      whySeat1: judged[0].why,
      whySeat2: judged[1].why,
      winnerSeat,
      profit,
      reason,
      capacitySeat1: seats[0].capacity,
      capacitySeat2: seats[1].capacity,
      scoreSeat1: seats[0].score,
      scoreSeat2: seats[1].score,
    };
  });
  return {
    playing: playingNumber,
    seat1BotId: seat1Bot.id,
    seat2BotId: seat2Bot.id,
    entries,
    scoreSeat1: seats[0].score,
    scoreSeat2: seats[1].score,
    capacitySeat1: seats[0].capacity,
    capacitySeat2: seats[1].capacity,
    wonSeat1: seats[0].won,
    wonSeat2: seats[1].won,
  };
}

/** Short stable hash of a duel log (cyrb53 over its canonical JSON), shown on replays. */
export function duelLogHash(logWithoutHash) {
  const text = JSON.stringify(logWithoutHash);
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (h2 >>> 0).toString(16).padStart(8, '0') + (h1 >>> 0).toString(16).padStart(8, '0');
}

/**
 * A full duel: the same 30 orders played twice, seats swapped, fresh 24 capacity each
 * playing. Higher combined total wins; equal totals draw. makeBot(botId, version, seed,
 * playing) must return a fresh deterministic bot instance per playing.
 */
export function playDuel(seed, botIdA, botIdB, makeBot, versionA = 'v1', versionB = 'v1') {
  const orders = generateOrders(seed);
  const first = playOnePlaying(orders, makeBot(botIdA, versionA, seed, 1), makeBot(botIdB, versionB, seed, 1), seed, 1);
  const second = playOnePlaying(orders, makeBot(botIdB, versionB, seed, 2), makeBot(botIdA, versionA, seed, 2), seed, 2);
  const totalA = first.scoreSeat1 + second.scoreSeat2;
  const totalB = first.scoreSeat2 + second.scoreSeat1;
  const log = {
    game: 'BotArena',
    seed: String(seed),
    botA: botIdA,
    botB: botIdB,
    versionA,
    versionB,
    seatPriority: SEAT_PRIORITY,
    orders,
    playings: [first, second],
    totalA,
    totalB,
    winner: totalA === totalB ? 'draw' : totalA > totalB ? 'A' : 'B',
  };
  log.hash = duelLogHash(log);
  return log;
}

/** Round-robin leaderboard: every pair duels (both seat orders inside each duel). */
export function runLeaderboard(seed, botIds, makeBot, seedsPerPair = 3) {
  const table = new Map(botIds.map((id) => [id, { botId: id, wins: 0, draws: 0, losses: 0, points: 0, scoreSum: 0, duels: 0, rating: 1500, form: [] }]));
  const matches = [];
  for (let i = 0; i < botIds.length; i++) {
    for (let j = i + 1; j < botIds.length; j++) {
      for (let s = 0; s < seedsPerPair; s++) {
        const duelSeed = `${seed}+${s}`;
        const log = playDuel(duelSeed, botIds[i], botIds[j], makeBot);
        const a = table.get(botIds[i]);
        const b = table.get(botIds[j]);
        a.duels += 1; b.duels += 1;
        a.scoreSum += log.totalA; b.scoreSum += log.totalB;
        if (log.winner === 'draw') { a.draws += 1; b.draws += 1; a.points += 1; b.points += 1; }
        else if (log.winner === 'A') { a.wins += 1; b.losses += 1; a.points += 3; }
        else { b.wins += 1; a.losses += 1; b.points += 3; }
        // Elo-style rating (K=24), updated duel by duel in a fixed order: deterministic.
        const expectedA = 1 / (1 + 10 ** ((b.rating - a.rating) / 400));
        const actualA = log.winner === 'draw' ? 0.5 : log.winner === 'A' ? 1 : 0;
        a.rating += 24 * (actualA - expectedA);
        b.rating += 24 * ((1 - actualA) - (1 - expectedA));
        a.form.push(actualA === 1 ? 'W' : actualA === 0.5 ? 'D' : 'L');
        b.form.push(actualA === 0 ? 'W' : actualA === 0.5 ? 'D' : 'L');
        matches.push({ seed: duelSeed, botA: botIds[i], botB: botIds[j], totalA: log.totalA, totalB: log.totalB, winner: log.winner, hash: log.hash });
      }
    }
  }
  const rows = [...table.values()]
    .map((r) => ({ ...r, avgScore: r.duels ? r.scoreSum / r.duels : 0 }))
    .sort((x, y) => y.points - x.points || y.rating - x.rating || y.avgScore - x.avgScore || x.botId.localeCompare(y.botId));
  return { seed: String(seed), rows, matches };
}

/**
 * Version comparison: bot version X (v1) and version Y (v2) each face the same three
 * opponents on the same seeds. Reports the score difference and every order whose
 * outcome changed between the X match and the Y match.
 */
export function compareBotVersions(seed, botId, opponentIds, makeBot, seedsPerOpponent = 3) {
  const perOpponent = [];
  const changedOrders = [];
  let totalX = 0;
  let totalY = 0;
  const recordX = { wins: 0, draws: 0, losses: 0 };
  const recordY = { wins: 0, draws: 0, losses: 0 };
  for (const opponentId of opponentIds) {
    let scoreX = 0;
    let scoreY = 0;
    let oppVsX = 0;
    let oppVsY = 0;
    for (let s = 0; s < seedsPerOpponent; s++) {
      const duelSeed = `${seed}+${s}`;
      const logX = playDuel(duelSeed, botId, opponentId, makeBot, 'v1', 'v1');
      const logY = playDuel(duelSeed, botId, opponentId, makeBot, 'v2', 'v1');
      scoreX += logX.totalA; oppVsX += logX.totalB;
      recordX[logX.winner === 'A' ? 'wins' : logX.winner === 'draw' ? 'draws' : 'losses'] += 1;
      recordY[logY.winner === 'A' ? 'wins' : logY.winner === 'draw' ? 'draws' : 'losses'] += 1;
      scoreY += logY.totalA; oppVsY += logY.totalB;
      for (let p = 0; p < 2; p++) {
        for (let k = 0; k < ORDERS_PER_DUEL; k++) {
          const ex = logX.playings[p].entries[k];
          const ey = logY.playings[p].entries[k];
          // In playing 1 the compared bot sits in Seat 1, in playing 2 in Seat 2.
          const mySeat = p === 0 ? 1 : 2;
          const wonX = ex.winnerSeat === mySeat;
          const wonY = ey.winnerSeat === mySeat;
          const profitX = wonX ? ex.profit : 0;
          const profitY = wonY ? ey.profit : 0;
          if (wonX !== wonY || profitX !== profitY) {
            changedOrders.push({
              opponentId, seed: duelSeed, playing: p + 1, index: ex.index,
              size: ex.size, ceiling: ex.ceiling,
              bidX: mySeat === 1 ? ex.bidSeat1 : ex.bidSeat2,
              bidY: mySeat === 1 ? ey.bidSeat1 : ey.bidSeat2,
              outcomeX: wonX ? `won +${profitX}` : 'lost/passed',
              outcomeY: wonY ? `won +${profitY}` : 'lost/passed',
            });
          }
        }
      }
    }
    totalX += scoreX;
    totalY += scoreY;
    perOpponent.push({ opponentId, scoreX, scoreY, oppVsX, oppVsY, diff: scoreY - scoreX });
  }
  return { seed: String(seed), botId, perOpponent, totalX, totalY, diff: totalY - totalX, changedOrders, recordX, recordY };
}

/** Recompute a duel log's hash and re-judge every entry: proof a replay is untampered. */
export function verifyDuelLog(log) {
  const problems = [];
  if (!log || log.game !== 'BotArena') return { ok: false, problems: ['not a BotArena log'] };
  const { hash, ...rest } = log;
  if (duelLogHash(rest) !== hash) problems.push('hash does not match the log contents');
  if (JSON.stringify(generateOrders(log.seed)) !== JSON.stringify(log.orders)) {
    problems.push('orders do not match the seed');
  }
  let totalA = 0;
  let totalB = 0;
  log.playings.forEach((playing, p) => {
    let cap = [START_CAPACITY, START_CAPACITY];
    let score = [0, 0];
    playing.entries.forEach((e, k) => {
      const order = log.orders[k];
      if (e.size !== order.size || e.ceiling !== order.ceiling || e.cost !== orderCost(order)) {
        problems.push(`playing ${p + 1} order ${k + 1}: order fields altered`);
      }
      const judged = [judgeBid(e.bidSeat1, order, cap[0]), judgeBid(e.bidSeat2, order, cap[1])];
      if (judged[0].valid !== e.validSeat1 || judged[1].valid !== e.validSeat2) {
        problems.push(`playing ${p + 1} order ${k + 1}: bid validity altered`);
      }
      let winner = null;
      if (judged[0].valid && judged[1].valid) winner = e.bidSeat1 <= e.bidSeat2 ? 1 : 2;
      else if (judged[0].valid) winner = 1;
      else if (judged[1].valid) winner = 2;
      if (winner !== e.winnerSeat) problems.push(`playing ${p + 1} order ${k + 1}: winner altered`);
      if (winner !== null) {
        const profit = (winner === 1 ? e.bidSeat1 : e.bidSeat2) - e.cost;
        if (profit !== e.profit) problems.push(`playing ${p + 1} order ${k + 1}: profit altered`);
        cap[winner - 1] -= e.size;
        score[winner - 1] += profit;
      }
      if (e.capacitySeat1 !== cap[0] || e.capacitySeat2 !== cap[1] ||
          e.scoreSeat1 !== score[0] || e.scoreSeat2 !== score[1]) {
        problems.push(`playing ${p + 1} order ${k + 1}: running totals altered`);
      }
    });
    if (p === 0) { totalA += score[0]; totalB += score[1]; }
    else { totalB += score[0]; totalA += score[1]; }
  });
  if (totalA !== log.totalA || totalB !== log.totalB) problems.push('combined totals altered');
  return { ok: problems.length === 0, problems, totalA, totalB };
}

/** Per-bot duel statistics: orders won, profit per capacity unit, passes, ties, shutouts. */
export function duelStatistics(log) {
  const blank = () => ({ ordersWon: 0, profit: 0, capacityUsed: 0, passes: 0, invalidBids: 0, tiesWon: 0, unopposedWins: 0 });
  const stats = { A: blank(), B: blank(), nobody: 0, ties: 0 };
  log.playings.forEach((playing, p) => {
    const seatBot = p === 0 ? ['A', 'B'] : ['B', 'A'];
    for (const e of playing.entries) {
      const bids = [e.bidSeat1, e.bidSeat2];
      const valid = [e.validSeat1, e.validSeat2];
      bids.forEach((bid, i) => {
        if (bid === null) stats[seatBot[i]].passes += 1;
        else if (!valid[i]) stats[seatBot[i]].invalidBids += 1;
      });
      if (valid[0] && valid[1] && bids[0] === bids[1]) stats.ties += 1;
      if (e.winnerSeat === null) { stats.nobody += 1; continue; }
      const w = stats[seatBot[e.winnerSeat - 1]];
      w.ordersWon += 1;
      w.profit += e.profit;
      w.capacityUsed += e.size;
      if (valid[0] && valid[1] && bids[0] === bids[1]) w.tiesWon += 1;
      if (!valid[2 - e.winnerSeat]) w.unopposedWins += 1;
    }
  });
  for (const key of ['A', 'B']) {
    const s = stats[key];
    s.profitPerUnit = s.capacityUsed ? s.profit / s.capacityUsed : 0;
    s.capacityLeft = START_CAPACITY * 2 - s.capacityUsed;
  }
  return stats;
}
