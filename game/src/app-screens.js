// BotArena screens: Arena (live duel), Replay (seed + hash, why each order was won),
// Leaderboard (round-robin), Version comparison (v1 vs v2, changed orders) and the
// Developer page (bot interface, duel-log JSON export/import). Every screen is driven
// by the real duel engine — no hard-coded results anywhere.

import { playDuel, runLeaderboard, compareBotVersions, verifyDuelLog, duelStatistics, SEAT_PRIORITY } from './duel-engine.js';
import { BUILTIN_BOTS, botById, createBotInstance } from './builtin-bots.js';
import { exportDuelLogJson, importDuelLogJson } from './bot-interface.js';

const $ = (sel, root = document) => root.querySelector(sel);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const params = new URLSearchParams(location.search);

const state = {
  screen: params.get('shot') || 'arena',
  botA: params.get('a') || 'taktik',
  botB: params.get('b') || 'marge',
  seed: params.get('seed') || '20261226',
  cursor: 0, // orders revealed, 0..60 across both playings
  playing: false,
  timer: null,
  log: null,
  importedLog: null,
  boardSeed: params.get('seed') || '20261226',
  versionBot: params.get('bot') || 'taktik',
  versionSeed: params.get('seed') || '20261226',
};

function newDuel() {
  stopPlay();
  state.log = playDuel(state.seed, state.botA, state.botB, createBotInstance);
  state.cursor = 0;
}
function flatEntries(log) {
  return log.playings.flatMap((p) => p.entries.map((e) => ({ ...e, seat1BotId: p.seat1BotId, seat2BotId: p.seat2BotId })));
}
function stopPlay() {
  state.playing = false;
  if (state.timer) clearInterval(state.timer);
  state.timer = null;
}

// ---------- shared pieces ----------

function botOptions(selected) {
  return BUILTIN_BOTS.map((b) => `<option value="${b.id}"${b.id === selected ? ' selected' : ''}>${esc(b.name)}</option>`).join('');
}
function duelBar(idPrefix) {
  return `<div class="bar">
    <div><label>Bot A</label><select id="${idPrefix}-a">${botOptions(state.botA)}</select></div>
    <div><label>Bot B</label><select id="${idPrefix}-b">${botOptions(state.botB)}</select></div>
    <div><label>Seed</label><input type="text" id="${idPrefix}-seed" value="${esc(state.seed)}" size="12"></div>
    <button class="btn primary" id="${idPrefix}-load">Load duel</button>
    <div class="note seedhash">seed ${esc(state.log.seed)} · log #${esc(state.log.hash)}</div>
  </div>`;
}
function wireDuelBar(idPrefix, after) {
  $(`#${idPrefix}-load`).onclick = () => {
    state.botA = $(`#${idPrefix}-a`).value;
    state.botB = $(`#${idPrefix}-b`).value;
    state.seed = $(`#${idPrefix}-seed`).value.trim() || '0';
    state.importedLog = null;
    document.addEventListener('keydown', (e) => {
  if (e.target.matches('input,textarea,select')) return;
  if (e.key === 'ArrowRight') { state.cursor = Math.min(60, Math.max(1, state.cursor) + 1); RENDER[state.screen](); }
  if (e.key === 'ArrowLeft') { state.cursor = Math.max(1, state.cursor - 1); RENDER[state.screen](); }
  const jump = { 1: 'arena', 2: 'replay', 3: 'leaderboard', 4: 'versions', 5: 'developer' }[e.key];
  if (jump) show(jump);
});

newDuel();
    after();
  };
}
function botCard(entry, seat) {
  const botId = seat === 1 ? entry.seat1BotId : entry.seat2BotId;
  const meta = botById(botId);
  const bid = seat === 1 ? entry.bidSeat1 : entry.bidSeat2;
  const valid = seat === 1 ? entry.validSeat1 : entry.validSeat2;
  const why = seat === 1 ? entry.whySeat1 : entry.whySeat2;
  const capacity = seat === 1 ? entry.capacitySeat1 : entry.capacitySeat2;
  const score = seat === 1 ? entry.scoreSeat1 : entry.scoreSeat2;
  const won = entry.winnerSeat === seat;
  return `<div class="card botcard${won ? ' winner' : ''}" style="--bot:${meta.color}">
    <div class="seat">Seat ${seat}${seat === 1 ? ' · tie priority' : ''}</div>
    <div class="botname">${esc(meta.name)}</div>
    <div class="bottag">${esc(meta.tagline)}</div>
    ${bid === null ? '<div class="bid pass">PASS</div>' : `<div class="bid">${bid}<small> pts bid</small></div>`}
    <div class="verdict ${won ? 'good' : valid ? '' : 'bad'}">${won ? `★ WINS ORDER · +${entry.profit} pts` : valid ? 'valid bid — outbid' : esc(why)}</div>
    <label>Capacity left · ${capacity} / 24</label>
    <div class="meter"><i style="width:${(capacity / 24) * 100}%"></i></div>
    <div class="stats"><span>Score <b>${score}</b></span><span>Capacity <b>${capacity}</b></span></div>
  </div>`;
}
function stageCard(entry, cursor, total) {
  const done = cursor >= total;
  return `<div class="card stage">
    <div class="playing">${done ? 'Duel complete' : `Playing ${entry.playing} of 2 · seats ${entry.playing === 1 ? 'A vs B' : 'swapped: B vs A'}`}</div>
    <div class="orderno">ORDER ${entry.index} / 30 · step ${cursor} / ${total}</div>
    <div class="orderbig">${entry.size} unit${entry.size > 1 ? 's' : ''} · ceiling ${entry.ceiling}</div>
    <div class="boxes">${'▣'.repeat(entry.size)}${'▢'.repeat(5 - entry.size)}</div>
    <div class="orderfacts"><span>size <b>${entry.size}</b></span><span>ceiling <b>${entry.ceiling}</b></span><span>cost <b>${entry.cost}</b></span><span>max profit <b>${entry.ceiling - entry.cost}</b></span></div>
    <div class="reason">${esc(entry.reason)}</div>
  </div>`;
}
function historyStrip(entries, cursor) {
  return `<div class="history">${entries.map((e, i) => {
    const meta = e.winnerSeat ? botById(e.winnerSeat === 1 ? e.seat1BotId : e.seat2BotId) : null;
    const style = i < cursor && meta ? ` style="background:${meta.color};color:#08111f;border-color:${meta.color}"` : '';
    const label = i < cursor ? (e.winnerSeat ? botById(e.winnerSeat === 1 ? e.seat1BotId : e.seat2BotId).name[0] : '–') : e.index;
    return `<span class="${i === cursor - 1 ? 'now' : ''}"${style} title="Playing ${e.playing} order ${e.index}">${label}</span>`;
  }).join('')}</div>`;
}
function totalsLine(log, cursor, entries) {
  const a = botById(log.botA);
  const b = botById(log.botB);
  if (cursor < entries.length) {
    return `<div class="totals"><span style="color:${a.color}">${esc(a.name)} (A)</span><span>vs</span><span style="color:${b.color}">${esc(b.name)} (B)</span><span class="note">combined totals after both playings decide the duel</span></div>`;
  }
  const verdict = log.winner === 'draw' ? 'DRAW' : `${esc(botById(log.winner === 'A' ? log.botA : log.botB).name)} WINS THE DUEL`;
  return `<div class="totals"><span style="color:${a.color}">${esc(a.name)} ${log.totalA}</span><span>—</span><span style="color:${b.color}">${log.totalB} ${esc(b.name)}</span><span>🏆 ${verdict}</span></div>`;
}

function statsStrip(log) {
  const st = duelStatistics(log);
  const a = botById(log.botA); const b = botById(log.botB);
  const cell = (meta, s) => `<span style="color:${meta.color}"><b>${esc(meta.name)}</b></span>
    <span>orders won <b>${s.ordersWon}</b></span><span>profit/unit <b>${s.profitPerUnit.toFixed(2)}</b></span>
    <span>capacity used <b>${s.capacityUsed}/48</b></span><span>passes <b>${s.passes}</b></span>`;
  return `<div class="card" style="margin-top:14px"><div class="totals" style="margin:0;font-size:16px">
    ${cell(a, st.A)}<span class="note">· ${st.nobody} orders to nobody · ${st.ties} tied bids (Seat 1 took them) ·</span>${cell(b, st.B)}
  </div></div>`;
}

// ---------- Arena ----------

function renderArena() {
  const entries = flatEntries(state.log);
  const cursor = Math.max(1, state.cursor);
  const entry = entries[cursor - 1];
  $('#screen').innerHTML = `
    ${duelBar('arena')}
    <div class="arena">${botCard(entry, 1)}${stageCard(entry, cursor, entries.length)}${botCard(entry, 2)}</div>
    <div class="progress"><i style="width:${(cursor / entries.length) * 100}%"></i></div>
    ${historyStrip(entries, cursor)}
    ${totalsLine(state.log, cursor, entries)}
    ${cursor >= entries.length ? statsStrip(state.log) : ''}
    <div class="controls" style="margin-top:14px">
      <button class="btn" id="restart">⏮ Restart</button>
      <button class="btn" id="back" ${cursor <= 1 ? 'disabled' : ''}>◀ Step back</button>
      <button class="btn primary" id="play">${state.playing ? '⏸ Pause' : '▶ Play duel'}</button>
      <button class="btn" id="fwd" ${cursor >= entries.length ? 'disabled' : ''}>Step forward ▶</button>
      <button class="btn" id="finish">Finish ⏭</button>
    </div>
    <p class="note" style="text-align:center">Sealed bids are revealed together. ${esc(SEAT_PRIORITY)}. Capacity and score reset for playing 2, seats swapped.</p>`;
  wireDuelBar('arena', renderArena);
  $('#restart').onclick = () => { stopPlay(); state.cursor = 1; renderArena(); };
  $('#back').onclick = () => { stopPlay(); state.cursor = Math.max(1, cursor - 1); renderArena(); };
  $('#fwd').onclick = () => { stopPlay(); state.cursor = Math.min(entries.length, cursor + 1); renderArena(); };
  $('#finish').onclick = () => { stopPlay(); state.cursor = entries.length; renderArena(); };
  $('#play').onclick = () => {
    if (state.playing) { stopPlay(); renderArena(); return; }
    if (cursor >= entries.length) state.cursor = 1;
    state.playing = true;
    renderArena();
    state.timer = setInterval(() => {
      if (state.cursor >= entries.length) { stopPlay(); renderArena(); return; }
      state.cursor += 1;
      renderArena();
    }, 650);
  };
}

// ---------- Replay ----------

function renderReplay() {
  const log = state.importedLog || state.log;
  const entries = flatEntries(log);
  const cursor = Math.min(Math.max(1, state.cursor), entries.length);
  const entry = entries[cursor - 1];
  $('#screen').innerHTML = `
    <div class="bigseed">
      <div class="cap">Replay · seed + duel-log hash (same seed + bots = same log)</div>
      <div class="seedhash">seed ${esc(log.seed)} · #${esc(log.hash)}</div>
      <div class="note" style="color:${verifyDuelLog(log).ok ? 'var(--green)' : 'var(--red)'};font-weight:900;font-size:16px">${verifyDuelLog(log).ok ? '✓ LOG VERIFIED — hash recomputed, orders re-derived from seed, all 60 bids re-judged' : '✗ LOG FAILED VERIFICATION'}</div>
      <div class="note">${esc(botById(log.botA).name)} (A) vs ${esc(botById(log.botB).name)} (B) · totals ${log.totalA} — ${log.totalB} · ${log.winner === 'draw' ? 'draw' : `${esc(botById(log.winner === 'A' ? log.botA : log.botB).name)} won`}${state.importedLog ? ' · imported log' : ''}</div>
    </div>
    ${state.importedLog ? '<div class="bar"><button class="btn" id="clear-import">Back to live duel</button></div>' : duelBar('replay')}
    <div class="arena">${botCard(entry, 1)}${stageCard(entry, cursor, entries.length)}${botCard(entry, 2)}</div>
    <div class="card" style="margin-top:14px">
      <label>Step through the replay · order ${cursor} of ${entries.length} (playing ${entry.playing}, order ${entry.index})</label>
      <input type="range" id="scrub" min="1" max="${entries.length}" value="${cursor}">
      <div class="controls">
        <button class="btn" id="r-back" ${cursor <= 1 ? 'disabled' : ''}>◀ Previous order</button>
        <button class="btn" id="r-fwd" ${cursor >= entries.length ? 'disabled' : ''}>Next order ▶</button>
      </div>
      ${historyStrip(entries, cursor)}
      ${statsStrip(log)}
      <p class="note">Why this order went the way it did: <b style="color:var(--ink)">${esc(entry.reason)}</b>
      Seat 1 bid ${entry.bidSeat1 ?? 'pass'} (${esc(entry.whySeat1)}), Seat 2 bid ${entry.bidSeat2 ?? 'pass'} (${esc(entry.whySeat2)}).</p>
    </div>`;
  if (state.importedLog) {
    $('#clear-import').onclick = () => { state.importedLog = null; renderReplay(); };
  } else {
    wireDuelBar('replay', renderReplay);
  }
  $('#scrub').oninput = (e) => { state.cursor = Number(e.target.value); renderReplay(); };
  $('#r-back').onclick = () => { state.cursor = Math.max(1, cursor - 1); renderReplay(); };
  $('#r-fwd').onclick = () => { state.cursor = Math.min(entries.length, cursor + 1); renderReplay(); };
}

// ---------- Leaderboard ----------

function renderLeaderboard() {
  const board = runLeaderboard(state.boardSeed, BUILTIN_BOTS.map((b) => b.id), createBotInstance, 3);
  const rows = board.rows.map((r, i) => {
    const meta = botById(r.botId);
    return `<tr class="${i === 0 ? 'first' : ''}"><td>${i + 1}</td>
      <td><span class="dot" style="background:${meta.color}"></span>${esc(meta.name)}</td>
      <td>${r.wins}</td><td>${r.draws}</td><td>${r.losses}</td><td>${r.points}</td>
      <td>${r.avgScore.toFixed(1)}</td><td>${Math.round(r.rating)}</td><td class="seedhash">${r.form.slice(-5).join(' ')}</td><td class="note">${esc(meta.tagline)}</td></tr>`;
  }).join('');
  const matches = board.matches.map((m) => `<tr>
      <td class="seedhash">${esc(m.seed)}</td>
      <td><span class="dot" style="background:${botById(m.botA).color}"></span>${esc(botById(m.botA).name)}</td>
      <td>${m.totalA} — ${m.totalB}</td>
      <td><span class="dot" style="background:${botById(m.botB).color}"></span>${esc(botById(m.botB).name)}</td>
      <td>${m.winner === 'draw' ? 'draw' : esc(botById(m.winner === 'A' ? m.botA : m.botB).name)}</td>
      <td class="seedhash note">#${esc(m.hash.slice(0, 8))}</td></tr>`).join('');
  $('#screen').innerHTML = `
    <div class="bar">
      <div><label>League seed</label><input type="text" id="board-seed" value="${esc(state.boardSeed)}" size="12"></div>
      <button class="btn primary" id="board-run">Run round-robin</button>
      <div class="note">6 bots, every pair duels on 3 seeds (45 duels); each duel plays both seat orders. League points 3/1/0, Elo-style rating from 1500.</div>
    </div>
    <div class="card"><h2>🏆 Leaderboard</h2>
      <table><thead><tr><th>#</th><th>Bot</th><th>W</th><th>D</th><th>L</th><th>League pts</th><th>Avg score</th><th>Rating</th><th>Form</th><th>Strategy</th></tr></thead>
      <tbody>${rows}</tbody></table>
    </div>
    <div class="card" style="margin-top:14px"><h3>All ${board.matches.length} duels</h3>
      <div class="scroll"><table><thead><tr><th>Seed</th><th>Bot A</th><th>Total</th><th>Bot B</th><th>Winner</th><th>Log</th></tr></thead>
      <tbody>${matches}</tbody></table></div>
    </div>`;
  $('#board-run').onclick = () => {
    state.boardSeed = $('#board-seed').value.trim() || '0';
    renderLeaderboard();
  };
}

// ---------- Version comparison ----------

function renderVersions() {
  const opponents = BUILTIN_BOTS.map((b) => b.id).filter((id) => id !== state.versionBot);
  const cmp = compareBotVersions(state.versionSeed, state.versionBot, opponents, createBotInstance, 3);
  const meta = botById(state.versionBot);
  const maxTotal = Math.max(cmp.totalX, cmp.totalY, 1);
  const perOpp = cmp.perOpponent.map((o) => {
    const opp = botById(o.opponentId);
    const max = Math.max(o.scoreX, o.scoreY, 1);
    return `<div class="card">
      <h3><span class="dot" style="background:${opp.color}"></span>vs ${esc(opp.name)}</h3>
      <p>X (v1) <b>${o.scoreX}</b> · Y (v2) <b>${o.scoreY}</b> · diff <b style="color:${o.diff >= 0 ? 'var(--green)' : 'var(--red)'}">${o.diff >= 0 ? '+' : ''}${o.diff}</b></p>
      <div class="diffbar"><i style="width:${(o.scoreX / max) * 100}%;background:#64748b"></i></div>
      <div class="diffbar" style="margin-top:6px"><i style="width:${(o.scoreY / max) * 100}%;background:${meta.color}"></i></div>
      <p class="note">Opponent scored ${o.oppVsX} vs X, ${o.oppVsY} vs Y (same 3 seeds).</p>
    </div>`;
  }).join('');
  const changed = cmp.changedOrders.slice(0, 25).map((c) => `<tr>
      <td class="seedhash">${esc(c.seed)}</td><td>${esc(botById(c.opponentId).name)}</td>
      <td>P${c.playing} · #${c.index}</td><td>${c.size}u / ceil ${c.ceiling}</td>
      <td>${c.bidX ?? 'pass'} → ${esc(c.outcomeX)}</td><td>${c.bidY ?? 'pass'} → ${esc(c.outcomeY)}</td></tr>`).join('');
  $('#screen').innerHTML = `
    <div class="bar">
      <div><label>Bot under test</label><select id="ver-bot">${botOptions(state.versionBot)}</select></div>
      <div><label>Seed</label><input type="text" id="ver-seed" value="${esc(state.versionSeed)}" size="12"></div>
      <button class="btn primary" id="ver-run">Compare v1 vs v2</button>
      <div class="note">Same 5 opponents, same seeds — only the bot version changes.</div>
    </div>
    <div class="grid2">
      <div class="card"><div class="seat">Version X · v1</div><div class="botname" style="color:#94a3b8">${esc(meta.name)} v1</div>
        <div class="bid">${cmp.totalX}<small> total pts</small></div>
        <div class="diffbar"><i style="width:${(cmp.totalX / maxTotal) * 100}%;background:#64748b"></i></div>
        <p>${esc(meta.tagline)}<br><b>Record ${cmp.recordX.wins}W ${cmp.recordX.draws}D ${cmp.recordX.losses}L</b> over 15 duels.</p></div>
      <div class="card botcard winner" style="--bot:${meta.color}"><div class="seat">Version Y · v2</div><div class="botname">${esc(meta.name)} v2</div>
        <div class="bid">${cmp.totalY}<small> total pts</small></div>
        <div class="diffbar"><i style="width:${(cmp.totalY / maxTotal) * 100}%;background:${meta.color}"></i></div>
        <p>${esc(meta.v2note)} <b style="color:${cmp.diff >= 0 ? 'var(--green)' : 'var(--red)'}">Difference ${cmp.diff >= 0 ? '+' : ''}${cmp.diff} pts.</b><br><b>Record ${cmp.recordY.wins}W ${cmp.recordY.draws}D ${cmp.recordY.losses}L</b> — ${cmp.diff > 0 ? 'v2 is the better bot on these seeds ✓' : cmp.diff < 0 ? 'v2 regressed on these seeds ✗' : 'dead heat'}.</p></div>
    </div>
    <div class="grid3" style="margin-top:14px;grid-template-columns:repeat(auto-fit,minmax(210px,1fr))">${perOpp}</div>
    <div class="card" style="margin-top:14px"><h3>Orders where the result changed (${cmp.changedOrders.length})</h3>
      <div class="scroll"><table><thead><tr><th>Seed</th><th>Opponent</th><th>Order</th><th>Size / ceiling</th><th>X bid → outcome</th><th>Y bid → outcome</th></tr></thead>
      <tbody>${changed || '<tr><td colspan="6">No order changed outcome.</td></tr>'}</tbody></table></div>
    </div>`;
  $('#ver-run').onclick = () => {
    state.versionBot = $('#ver-bot').value;
    state.versionSeed = $('#ver-seed').value.trim() || '0';
    renderVersions();
  };
}

// ---------- Developer ----------

function renderDeveloper() {
  const bots = BUILTIN_BOTS.map((b) => `<li><span class="dot" style="background:${b.color}"></span><b>${esc(b.name)}</b> — ${esc(b.tagline)} <span class="note">${esc(b.v2note)}</span></li>`).join('');
  $('#screen').innerHTML = `
    <div class="grid2">
      <div class="card"><h2>🧑‍💻 Bot interface</h2>
        <p>A bot is a JavaScript function that receives the visible state and returns an integer bid, or <code>null</code> to pass:</p>
        <pre>bid(state) -&gt; integer | null

state = {
  seed, playing, seat,          // 1|2, 1|2
  orderIndex, ordersLeft,       // 1..30
  order: { size, ceiling },     // 1-5, 8-28
  cost,                         // 3 * size
  myCapacity, opponentCapacity, // start at 24
  myScore, opponentScore
}</pre>
        <p>A bid counts only when it is <b>above cost</b>, <b>at most the ceiling</b>, and capacity suffices.
        Lowest valid bid wins and earns <code>bid - cost</code>. ${esc(SEAT_PRIORITY)}.
        The order sequence is played twice with seats swapped; higher combined total wins.</p>
        <h3>Add your own bot</h3>
        <ol>
          <li>Write a factory in <code>game/src/builtin-bots.js</code> returning a <code>bid(state)</code> function (use <code>seededRandom</code> for deterministic “randomness”).</li>
          <li>Register it in <code>BUILTIN_BOTS</code> with an id, name, colour and tagline.</li>
          <li>It appears in the arena, replay, leaderboard and version comparison automatically.</li>
        </ol>
        <h3>Built-in bots</h3><ul>${bots}</ul>
      </div>
      <div class="card"><h2>⇅ Duel-log JSON</h2>
        <p>Export the current duel (${esc(botById(state.log.botA).name)} vs ${esc(botById(state.log.botB).name)},
        seed <span class="seedhash">${esc(state.log.seed)}</span>, log <span class="seedhash">#${esc(state.log.hash)}</span>)
        or import a log to inspect it in the replay screen.</p>
        <div class="controls" style="justify-content:flex-start">
          <button class="btn primary" id="export-log">Export duel log JSON</button>
          <button class="btn" id="download-log">Download .json</button>
        </div>
        <h3>Export / import</h3>
        <textarea id="log-json" placeholder="Exported duel log JSON appears here — or paste a log and import it."></textarea>
        <div class="controls" style="justify-content:flex-start;margin-top:10px">
          <button class="btn" id="import-log">Import into replay</button>
          <input type="file" id="log-file" accept=".json,application/json">
        </div>
        <p id="log-msg" class="note"></p>
      </div>
    </div>`;
  $('#export-log').onclick = () => {
    $('#log-json').value = exportDuelLogJson(state.log);
    $('#log-msg').textContent = `Exported seed ${state.log.seed}, log #${state.log.hash}.`;
  };
  $('#download-log').onclick = () => {
    const blob = new Blob([exportDuelLogJson(state.log)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `botarena-duel-${state.log.seed}-${state.log.hash.slice(0, 8)}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  };
  const doImport = (text) => {
    try {
      state.importedLog = importDuelLogJson(text);
      state.cursor = 1;
      show('replay');
    } catch (err) {
      $('#log-msg').innerHTML = `<span class="error">${esc(err.message)}</span>`;
    }
  };
  $('#import-log').onclick = () => doImport($('#log-json').value);
  $('#log-file').onchange = async (e) => {
    const file = e.target.files[0];
    if (file) doImport(await file.text());
  };
}

// ---------- shell ----------

const SCREENS = [
  ['arena', '⚔ Arena'],
  ['replay', '⏪ Replay'],
  ['leaderboard', '🏆 Leaderboard'],
  ['versions', '⇄ Versions'],
  ['developer', '🧑‍💻 Developer'],
];
const RENDER = { arena: renderArena, replay: renderReplay, leaderboard: renderLeaderboard, versions: renderVersions, developer: renderDeveloper };

function show(screen) {
  stopPlay();
  state.screen = RENDER[screen] ? screen : 'arena';
  $('#tabs').innerHTML = SCREENS.map(([id, label]) =>
    `<button data-screen="${id}" aria-pressed="${id === state.screen}" class="${id === state.screen ? 'active' : ''}">${label}</button>`).join('');
  for (const btn of document.querySelectorAll('#tabs button')) btn.onclick = () => show(btn.dataset.screen);
  RENDER[state.screen]();
}

document.addEventListener('keydown', (e) => {
  if (e.target.matches('input,textarea,select')) return;
  if (e.key === 'ArrowRight') { state.cursor = Math.min(60, Math.max(1, state.cursor) + 1); RENDER[state.screen](); }
  if (e.key === 'ArrowLeft') { state.cursor = Math.max(1, state.cursor - 1); RENDER[state.screen](); }
  const jump = { 1: 'arena', 2: 'replay', 3: 'leaderboard', 4: 'versions', 5: 'developer' }[e.key];
  if (jump) show(jump);
});

newDuel();
// Screenshot presets (?shot=arena|replay|leaderboard|versions) land mid-action so a
// capture shows a real duel in progress; normal visits start at the first order.
const shotCursors = { arena: 42, replay: 17 };
state.cursor = shotCursors[state.screen] ?? 1;
show(state.screen);
