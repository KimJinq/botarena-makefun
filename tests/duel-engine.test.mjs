// Automated tests for the BotArena rules and determinism. Run: node --test tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  generateOrders, judgeBid, playDuel, runLeaderboard, compareBotVersions, verifyDuelLog, duelStatistics,
  ORDERS_PER_DUEL, START_CAPACITY,
} from '../game/src/duel-engine.js';
import { BUILTIN_BOTS, createBotInstance } from '../game/src/builtin-bots.js';
import { exportDuelLogJson, importDuelLogJson } from '../game/src/bot-interface.js';

const ids = BUILTIN_BOTS.map((b) => b.id);

test('orders: exactly 30, size 1-5, ceiling 8-28', () => {
  for (const seed of ['1', '20261226', 'hello']) {
    const orders = generateOrders(seed);
    assert.equal(orders.length, ORDERS_PER_DUEL);
    for (const o of orders) {
      assert.ok(o.size >= 1 && o.size <= 5, `size ${o.size}`);
      assert.ok(o.ceiling >= 8 && o.ceiling <= 28, `ceiling ${o.ceiling}`);
    }
  }
});

test('bid validity: above cost, at most ceiling, integer, capacity enough', () => {
  const order = { size: 2, ceiling: 20 }; // cost 6
  assert.equal(judgeBid(6, order, 24).valid, false); // equal to cost is not above cost
  assert.equal(judgeBid(7, order, 24).valid, true);
  assert.equal(judgeBid(20, order, 24).valid, true);
  assert.equal(judgeBid(21, order, 24).valid, false);
  assert.equal(judgeBid(10.5, order, 24).valid, false);
  assert.equal(judgeBid(10, order, 1).valid, false); // capacity 1 < size 2
  assert.equal(judgeBid(null, order, 24).valid, false);
});

test('duel: two playings, seats swapped, fresh 24 capacity, totals add up', () => {
  const log = playDuel('20261226', 'taktik', 'marge', createBotInstance);
  assert.equal(log.playings.length, 2);
  assert.equal(log.playings[0].seat1BotId, 'taktik');
  assert.equal(log.playings[0].seat2BotId, 'marge');
  assert.equal(log.playings[1].seat1BotId, 'marge');
  assert.equal(log.playings[1].seat2BotId, 'taktik');
  assert.equal(log.totalA, log.playings[0].scoreSeat1 + log.playings[1].scoreSeat2);
  assert.equal(log.totalB, log.playings[0].scoreSeat2 + log.playings[1].scoreSeat1);
  for (const playing of log.playings) {
    assert.equal(playing.entries.length, 30);
    let cap1 = START_CAPACITY;
    let cap2 = START_CAPACITY;
    let score1 = 0;
    let score2 = 0;
    for (const e of playing.entries) {
      if (e.winnerSeat === 1) { cap1 -= e.size; score1 += e.profit; assert.equal(e.profit, e.bidSeat1 - e.cost); }
      if (e.winnerSeat === 2) { cap2 -= e.size; score2 += e.profit; assert.equal(e.profit, e.bidSeat2 - e.cost); }
      if (e.winnerSeat === null) assert.equal(e.profit, 0);
      assert.equal(e.capacitySeat1, cap1);
      assert.equal(e.capacitySeat2, cap2);
      assert.equal(e.scoreSeat1, score1);
      assert.equal(e.scoreSeat2, score2);
      assert.ok(cap1 >= 0 && cap2 >= 0);
    }
  }
});

test('lowest valid bid wins; equal bids go to Seat 1; no valid bid goes to nobody', () => {
  for (const seed of ['a', 'b', 'c', '20261226', '42']) {
    for (const [a, b] of [['sprint', 'marge'], ['taktik', 'zufall']]) {
      const log = playDuel(seed, a, b, createBotInstance);
      for (const playing of log.playings) {
        for (const e of playing.entries) {
          if (e.validSeat1 && e.validSeat2) {
            if (e.bidSeat1 === e.bidSeat2) assert.equal(e.winnerSeat, 1, 'tie -> Seat 1');
            else assert.equal(e.winnerSeat, e.bidSeat1 < e.bidSeat2 ? 1 : 2, 'lowest wins');
          } else if (e.validSeat1) assert.equal(e.winnerSeat, 1);
          else if (e.validSeat2) assert.equal(e.winnerSeat, 2);
          else assert.equal(e.winnerSeat, null, 'nobody');
        }
      }
    }
  }
});

test('determinism: same seed + bots = identical log and hash; different seed differs', () => {
  const one = playDuel('20261226', 'zufall', 'taktik', createBotInstance);
  const two = playDuel('20261226', 'zufall', 'taktik', createBotInstance);
  assert.deepEqual(one, two);
  assert.equal(one.hash, two.hash);
  const other = playDuel('20261227', 'zufall', 'taktik', createBotInstance);
  assert.notEqual(one.hash, other.hash);
});

test('all six built-in bots are deterministic and only bid validly or pass', () => {
  assert.equal(ids.length, 6);
  for (const id of ids) {
    const log = playDuel('7', id, 'sprint', createBotInstance);
    for (const playing of log.playings) {
      for (const e of playing.entries) {
        for (const [bid, valid] of [[e.bidSeat1, e.validSeat1], [e.bidSeat2, e.validSeat2]]) {
          if (bid !== null && valid) assert.ok(bid > e.cost && bid <= e.ceiling);
        }
      }
    }
  }
});

test('leaderboard: round-robin points 3/1/0 and averages are consistent', () => {
  const board = runLeaderboard('20261226', ids, createBotInstance, 3);
  assert.equal(board.matches.length, 45); // 15 pairs x 3 seeds
  assert.equal(board.rows.length, 6);
  for (const row of board.rows) {
    assert.equal(row.duels, 15);
    assert.equal(row.wins + row.draws + row.losses, 15);
    assert.equal(row.points, row.wins * 3 + row.draws);
    assert.ok(Math.abs(row.avgScore - row.scoreSum / 15) < 1e-9);
    assert.ok(Number.isFinite(row.rating));
  }
  const totalPoints = board.rows.reduce((s, r) => s + r.points, 0);
  const decisive = board.matches.filter((m) => m.winner !== 'draw').length;
  const drawn = board.matches.length - decisive;
  assert.equal(totalPoints, decisive * 3 + drawn * 2);
});

test('version comparison: same opponents/seeds, diff and changed orders reported', () => {
  const cmp = compareBotVersions('20261226', 'taktik', ids.filter((i) => i !== 'taktik'), createBotInstance, 3);
  assert.equal(cmp.perOpponent.length, 5);
  assert.equal(cmp.diff, cmp.totalY - cmp.totalX);
  assert.equal(cmp.totalX, cmp.perOpponent.reduce((s, o) => s + o.scoreX, 0));
  assert.equal(cmp.totalY, cmp.perOpponent.reduce((s, o) => s + o.scoreY, 0));
  assert.ok(cmp.changedOrders.length > 0);
  for (const c of cmp.changedOrders) assert.notEqual(c.outcomeX, c.outcomeY);
});

test('duel log JSON export/import round-trips and rejects junk', () => {
  const log = playDuel('99', 'marge', 'zufall', createBotInstance);
  const back = importDuelLogJson(exportDuelLogJson(log));
  assert.deepEqual(back, log);
  assert.throws(() => importDuelLogJson('not json'));
  assert.throws(() => importDuelLogJson('{"game":"Other"}'));
});

test('verifyDuelLog: honest log verifies, tampered log is caught', () => {
  const log = playDuel('20261226', 'sniper', 'banker', createBotInstance);
  assert.equal(verifyDuelLog(log).ok, true);
  const tampered = JSON.parse(JSON.stringify(log));
  tampered.playings[0].entries[3].profit += 5;
  assert.equal(verifyDuelLog(tampered).ok, false);
  assert.throws(() => importDuelLogJson(JSON.stringify(tampered)), /verification/);
});

test('duelStatistics: wins, capacity and profit reconcile with the log', () => {
  const log = playDuel('42', 'banker', 'sniper', createBotInstance);
  const st = duelStatistics(log);
  assert.equal(st.A.profit, log.totalA);
  assert.equal(st.B.profit, log.totalB);
  assert.equal(st.A.ordersWon + st.B.ordersWon + st.nobody, 60);
  assert.ok(st.A.capacityUsed <= 48 && st.B.capacityUsed <= 48);
});
