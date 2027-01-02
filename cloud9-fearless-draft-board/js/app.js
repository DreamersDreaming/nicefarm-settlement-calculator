// Fearless Draft Board — UI controller.
// All draft rules live in ./engine.js (pure functions). This file only renders and wires events.

import {
  DRAFT_ORDER,
  SLOT_INDEXES,
  STEPS_PER_GAME,
  createSeries,
  currentGame,
  currentStep,
  stepIndex,
  draftComplete,
  seriesScore,
  teamOfSide,
  teamName,
  assign,
  undo,
  completeGame,
  updateSettings,
  championStatus,
  fearlessLocks,
  poolStats,
  availableChampions,
  exportCsv,
  exportSeries,
  importSeries,
  summaryText,
  seriesWinner,
  DraftError,
  SERIES_FORMATS,
} from './engine.js';

const STORAGE_KEY = 'fdb.series.v1';
const CLOCK_SECONDS = 30;
const TAGS = ['All', 'Fighter', 'Mage', 'Assassin', 'Marksman', 'Support', 'Tank'];

const $ = (id) => document.getElementById(id);
const el = {
  teamA: $('teamA'), teamB: $('teamB'), scoreA: $('scoreA'), scoreB: $('scoreB'),
  gameLabel: $('gameLabel'), gameSub: $('gameSub'),
  formatSel: $('formatSel'), fearlessChk: $('fearlessChk'), scopeSel: $('scopeSel'), scopeWrap: $('scopeWrap'),
  btnSwapFirst: $('btnSwapFirst'), firstBlueLabel: $('firstBlueLabel'),
  orderStrip: $('orderStrip'), blueTeamName: $('blueTeamName'), redTeamName: $('redTeamName'),
  blueNote: $('blueNote'), redNote: $('redNote'),
  blueBans: $('blueBans'), bluePicks: $('bluePicks'), redBans: $('redBans'), redPicks: $('redPicks'),
  nowDot: $('nowDot'), stepHint: $('stepHint'), stepSub: $('stepSub'),
  timerBox: $('timerBox'), timer: $('timer'), btnTimerPause: $('btnTimerPause'),
  btnUndo: $('btnUndo'), btnComplete: $('btnComplete'), btnSummary: $('btnSummary'), btnCsv: $('btnCsv'),
  btnExport: $('btnExport'), btnImport: $('btnImport'), fileImport: $('fileImport'), btnReset: $('btnReset'),
  seriesBanner: $('seriesBanner'), seriesBannerText: $('seriesBannerText'), btnNewSeries: $('btnNewSeries'),
  search: $('search'), searchClear: $('searchClear'), tagFilters: $('tagFilters'),
  poolCount: $('poolCount'), poolHint: $('poolHint'), champGrid: $('champGrid'),
  poolGameChip: $('poolGameChip'), poolFill: $('poolFill'), poolStats: $('poolStats'), lockedList: $('lockedList'),
  seriesLog: $('seriesLog'), legendText: $('legendText'), patchLabel: $('patchLabel'),
  winnerModal: $('winnerModal'), winnerTitle: $('winnerTitle'), winnerSub: $('winnerSub'),
  winA: $('winA'), winB: $('winB'), winAName: $('winAName'), winBName: $('winBName'),
  winAImg: $('winAImg'), winBImg: $('winBImg'), winnerCancel: $('winnerCancel'),
  toast: $('toast'),
};

let champions = [];
let championById = new Map();
let series = null;
let ui = { search: '', tag: 'All' };
let clock = { key: '', remaining: CLOCK_SECONDS, running: true, endAt: 0 };
let toastTimer = 0;

/* ------------------------------------------------------------------ helpers */

const iconUrl = (id) => `assets/champions/${encodeURIComponent(id)}.png`;
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const clamp = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

function toast(message, bad = false) {
  el.toast.textContent = message;
  el.toast.classList.toggle('bad', !!bad);
  el.toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.toast.classList.remove('show'), 2600);
}

function save() {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(series)); } catch { /* storage full or blocked */ }
}

function load() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    return importSeries(raw);
  } catch {
    return null;
  }
}

function resetSeries({ keepFirstBlue = true, firstBlue = null, format = null } = {}) {
  series = createSeries({
    format: format || series?.format || 'Bo3',
    teamA: series?.teamA,
    teamB: series?.teamB,
    fearless: series ? series.fearless : true,
    fearlessScope: series?.fearlessScope,
    firstBlue: firstBlue || (keepFirstBlue && series ? series.firstBlue : 'A'),
  });
  clock.key = '';
  save();
  render();
}

/* ------------------------------------------------------------------ render */

function render() {
  renderHeader();
  renderOrderStrip();
  renderBoards();
  renderActionBar();
  renderPool();
  renderSide();
  renderBanner();
}

function renderHeader() {
  const score = seriesScore(series);
  el.scoreA.textContent = String(score.A);
  el.scoreB.textContent = String(score.B);
  const game = currentGame(series);
  el.gameLabel.textContent = series.done ? `Final · Game ${series.currentGameIndex + 1}` : `Game ${series.currentGameIndex + 1}`;
  el.gameSub.textContent = `${series.format} · first to ${SERIES_FORMATS[series.format]} · ${teamName(series, game.blueTeam)} on Blue`;
  if (document.activeElement !== el.teamA) el.teamA.value = series.teamA;
  if (document.activeElement !== el.teamB) el.teamB.value = series.teamB;
  el.formatSel.value = series.format;
  el.fearlessChk.checked = series.fearless;
  el.scopeSel.value = series.fearlessScope;
  el.scopeWrap.classList.toggle('disabled', !series.fearless);
  el.scopeSel.disabled = !series.fearless;
  el.firstBlueLabel.textContent = series.firstBlue === 'A' ? esc(series.teamA) : esc(series.teamB);
}

function renderOrderStrip() {
  const game = currentGame(series);
  const idxNow = game.steps.length;
  el.orderStrip.innerHTML = DRAFT_ORDER.map((step, i) => {
    const filled = game.steps[i];
    const isCurrent = !series.done && !game.winner && i === idxNow;
    const cls = ['order-chip', step.action, step.side];
    if (filled) cls.push('done');
    if (isCurrent) cls.push('current');
    const team = teamName(series, teamOfSide(game, step.side));
    const champ = filled ? championById.get(filled)?.name || filled : '';
    const title = `#${step.no} ${step.action.toUpperCase()} · ${step.side} (${team})${filled ? ` — ${champ}` : ''}`;
    return `<div class="${cls.join(' ')}" title="${esc(title)}"><span class="num">${step.no}</span><span>${filled ? esc(clamp(champ, 7)) : step.action === 'ban' ? 'BAN' : 'PICK'}</span></div>`;
  }).join('');
}

function slotHtml(stepIdx, position, game, activeIdx) {
  const step = DRAFT_ORDER[stepIdx];
  const filled = game.steps[stepIdx];
  const isActive = !series.done && !game.winner && stepIdx === activeIdx;
  const isLast = filled && stepIdx === game.steps.length - 1 && !series.done && !game.winner;
  const cls = ['slot', step.action === 'ban' ? 'ban-slot' : 'pick-slot'];
  if (filled) cls.push('filled');
  if (isActive) cls.push('active');
  if (isLast) cls.push('last');
  if (filled && step.action === 'pick') cls.push(step.side === 'blue' ? 'bluepick' : 'redpick');
  const inner = filled
    ? `<img src="${iconUrl(filled)}" alt="" loading="lazy" /><span class="slot-name">${esc(clamp(championById.get(filled)?.name || filled, 9))}</span>`
    : `<span class="slot-empty">${step.action === 'ban' ? 'BAN' : 'PICK'} ${position}</span>`;
  const title = filled
    ? `#${step.no} ${step.action.toUpperCase()} · ${championById.get(filled)?.name || filled}${isLast ? ' — click to undo' : ''}`
    : `#${step.no} ${step.action.toUpperCase()} · ${step.side}${isActive ? ' — on the clock' : ''}`;
  return `<div class="${cls.join(' ')}" data-step="${stepIdx}" title="${esc(title)}">${inner}</div>`;
}

function renderBoards() {
  const game = currentGame(series);
  const activeIdx = series.done || game.winner ? -1 : game.steps.length;
  const blueTeam = teamOfSide(game, 'blue');
  const redTeam = teamOfSide(game, 'red');
  el.blueTeamName.textContent = teamName(series, blueTeam);
  el.redTeamName.textContent = teamName(series, redTeam);
  const sc = seriesScore(series);
  el.blueNote.textContent = `Series ${sc[blueTeam]}–${sc[redTeam]}`;
  el.redNote.textContent = `Series ${sc[redTeam]}–${sc[blueTeam]}`;
  for (const side of ['blue', 'red']) {
    const bans = SLOT_INDEXES[side].ban.map((i, n) => slotHtml(i, n + 1, game, activeIdx)).join('');
    const picks = SLOT_INDEXES[side].pick.map((i, n) => slotHtml(i, n + 1, game, activeIdx)).join('');
    el[`${side}Bans`].innerHTML = '<span class="row-label">BANS</span>' + bans;
    el[`${side}Picks`].innerHTML = '<span class="row-label">PICKS</span>' + picks;
  }
}

function renderActionBar() {
  const game = currentGame(series);
  const step = currentStep(series);
  el.nowDot.className = 'now-dot';
  if (series.done) {
    const score = seriesScore(series);
    el.stepHint.textContent = `${teamName(series, series.winner)} wins the series ${score.A}–${score.B}`;
    el.stepSub.textContent = 'Export the log or start a new series.';
    el.btnComplete.disabled = true;
    el.btnUndo.disabled = true;
    el.btnUndo.title = 'Series finished';
  } else if (draftComplete(series)) {
    el.stepHint.textContent = 'Draft complete — record the winner';
    el.stepSub.textContent = '20 / 20 actions · 10 bans · 10 picks';
    el.nowDot.className = 'now-dot amber';
    el.btnComplete.disabled = false;
    el.btnUndo.disabled = game.steps.length === 0;
  } else if (step) {
    const team = teamName(series, step.team);
    const verb = step.action === 'ban' ? 'BAN' : 'PICK';
    el.stepHint.textContent = `#${step.no} · ${verb} · ${team} (${step.side})`;
    const remaining = availableChampions(series, champions).length;
    el.stepSub.textContent = `Step ${step.no} of ${STEPS_PER_GAME} · ${remaining} champions available`;
    el.nowDot.className = 'now-dot' + (step.side === 'red' ? ' red' : '') + (step.action === 'ban' ? ' amber' : '');
    el.btnComplete.disabled = true;
    el.btnUndo.disabled = game.steps.length === 0;
  }
  const lock = series.done || draftComplete(series);
  el.timerBox.style.opacity = lock ? '0.35' : '1';
  el.btnTimerPause.disabled = lock;
  el.btnUndo.title = el.btnUndo.disabled ? 'Nothing to undo' : 'Undo the last action (Ctrl+Z)';
}

function filteredChampions() {
  const q = ui.search.trim().toLowerCase();
  return champions.filter((c) => {
    if (ui.tag !== 'All' && !c.tags.includes(ui.tag)) return false;
    if (!q) return true;
    return c.name.toLowerCase().includes(q) || c.id.toLowerCase().includes(q) || c.title.toLowerCase().includes(q);
  });
}

function renderPool() {
  const game = currentGame(series);
  const locks = fearlessLocks(series, series.currentGameIndex);
  const stats = poolStats(series, champions);
  const blocked = series.done || draftComplete(series);
  const list = filteredChampions();
  el.poolCount.textContent = `${stats.available} available · ${champions.length} champions`;
  el.poolHint.textContent = series.fearless
    ? `Game ${series.currentGameIndex + 1} pool${stats.locked ? ` · ${stats.locked} locked by Fearless` : ''}`
    : 'Fearless off — full pool each game';

  if (list.length === 0) {
    el.champGrid.innerHTML = '<div class="champ-empty">No champion matches your search.</div>';
    return;
  }
  const html = list.map((c) => {
    const status = blocked && championStatus(series, c.id) === 'available' ? 'blocked' : championStatus(series, c.id);
    let cls = 'champ';
    let badge = '';
    if (status === 'used') {
      const at = game.steps.indexOf(c.id);
      const act = at >= 0 && DRAFT_ORDER[at] ? DRAFT_ORDER[at].action : 'used';
      cls += ' used';
      badge = `<span class="champ-badge">${act === 'ban' ? 'BAN' : 'PICK'}</span>`;
    } else if (status === 'fearless') {
      cls += ' fearless';
      badge = `<span class="champ-badge">G${locks.get(c.id).gameNo}</span>`;
    }
    const disabled = status !== 'available' || blocked;
    const title = status === 'available'
      ? `${c.name} — ${c.title}`
      : status === 'used' ? `${c.name} — already used in this game`
        : status === 'fearless' ? `${c.name} — Fearless locked (game ${locks.get(c.id).gameNo} ${locks.get(c.id).action})`
          : `${c.name}`;
    return `<button type="button" class="${cls}" data-id="${esc(c.id)}" ${disabled ? 'disabled' : ''} title="${esc(title)}">
      <img src="${iconUrl(c.id)}" alt="" loading="lazy" />${badge}<span class="name">${esc(c.name)}</span></button>`;
  }).join('');
  el.champGrid.innerHTML = html;
}

function renderSide() {
  const stats = poolStats(series, champions);
  el.poolGameChip.textContent = `Game ${series.currentGameIndex + 1}`;
  el.poolFill.style.width = `${Math.round(stats.lockedShare * 100)}%`;
  el.poolStats.innerHTML = `<b>${stats.available}</b> available of <b>${stats.total}</b><br>locked <b>${stats.locked}</b> (${Math.round(stats.lockedShare * 100)}%) · used this game <b>${stats.used}</b>`;
  const locks = [...fearlessLocks(series, series.currentGameIndex).values()];
  const game = currentGame(series);
  const usedNow = new Set(game.steps);
  const shown = locks.filter((l) => !usedNow.has(l.championId));
  if (shown.length === 0) {
    el.lockedList.innerHTML = `<li class="locked-empty">${series.fearless
      ? (series.currentGameIndex === 0 ? 'Nothing locked yet — Game 1 opens with the full pool.' : 'No champion is locked for this game.')
      : 'Fearless Draft is off for this series.'}</li>`;
  } else {
    el.lockedList.innerHTML = shown
      .map((l) => {
        const c = championById.get(l.championId);
        const sideLetter = l.side === 'blue' ? 'B' : 'R';
        const origin = `G${l.gameNo} · ${l.action === 'ban' ? 'ban' : 'pick'} · ${sideLetter}`;
        return `<li title="${esc(`${c?.name || l.championId} — ${l.action} in game ${l.gameNo} (${l.side})`)}">
          <img src="${iconUrl(l.championId)}" alt="" loading="lazy" />
          <span class="lock-text"><span class="lock-name">${esc(clamp(c?.name || l.championId, 11))}</span><span class="lock-origin">${origin}</span></span></li>`;
      })
      .join('');
  }

  el.legendText.innerHTML = !series.fearless
    ? 'Fearless Draft is <b>off</b> for this series: every game starts with the full pool, and bans / picks only apply to the current game.'
    : series.fearlessScope === 'picks'
      ? 'A champion <b>picked</b> in an earlier game of the series cannot be picked or banned again by either team. Bans do not carry over. <b>(LCK Fearless Draft)</b>'
      : 'Every champion <b>picked or banned</b> in an earlier game is locked for the rest of the series. <b>(strict Global Ban)</b>';

  const logChip = $('logChip');
  if (logChip) logChip.textContent = `${series.games.length} game${series.games.length > 1 ? 's' : ''}`;
  el.seriesLog.innerHTML = series.games
    .map((g, i) => {
      const blue = teamName(series, teamOfSide(g, 'blue'));
      const red = teamName(series, teamOfSide(g, 'red'));
      const bluePicks = SLOT_INDEXES.blue.pick.map((s) => g.steps[s]).filter(Boolean).map((id) => championById.get(id)?.name || id);
      const redPicks = SLOT_INDEXES.red.pick.map((s) => g.steps[s]).filter(Boolean).map((id) => championById.get(id)?.name || id);
      const win = g.winner
        ? `<span class="${g.winner === 'A' ? 'lg-win-a' : 'lg-win-b'}">Winner: ${esc(teamName(series, g.winner))}</span>`
        : `<span style="color:var(--muted)">${g.steps.length}/20 · in progress</span>`;
      const body = (bluePicks.length || redPicks.length)
        ? `<div class="lg-body">Blue ${esc(blue)}: ${esc(bluePicks.join(', ') || '—')}</div><div class="lg-body">Red ${esc(red)}: ${esc(redPicks.join(', ') || '—')}</div>`
        : '<div class="lg-body">No picks recorded yet.</div>';
      return `<li><div class="lg-head"><span>Game ${i + 1} · ${esc(blue)} vs ${esc(red)}</span>${win}</div>${body}</li>`;
    })
    .join('');
}

function renderBanner() {
  const winner = seriesWinner(series);
  if (!winner) {
    el.seriesBanner.hidden = true;
    return;
  }
  const score = seriesScore(series);
  el.seriesBanner.hidden = false;
  el.seriesBannerText.innerHTML = `${esc(teamName(series, winner))} wins the series ${score.A}–${score.B}<span class="banner-sub">Export the CSV or JSON log for the coaching sheet, or start a new series.</span>`;
}

/* ------------------------------------------------------------------ actions */

function onStateChange() {
  save();
  render();
}

function tryAssign(id) {
  try {
    series = assign(series, id, champions);
    clock.key = '';
    onStateChange();
  } catch (e) {
    if (e instanceof DraftError) toast(e.message, true);
    else throw e;
  }
}

function doUndo() {
  try {
    series = undo(series);
    clock.key = '';
    onStateChange();
    toast('Undid the last action');
  } catch (e) {
    if (e instanceof DraftError) toast(e.message, true);
    else throw e;
  }
}

function openWinnerModal() {
  if (series.done || !draftComplete(series)) return;
  const game = currentGame(series);
  const blueTeam = teamOfSide(game, 'blue');
  const redTeam = teamOfSide(game, 'red');
  el.winnerTitle.textContent = `Game ${series.currentGameIndex + 1} is drafted — who won?`;
  el.winnerSub.textContent = `${series.fearless ? 'The picks from this game lock the Fearless pool for the next game. ' : ''}The winner feeds the series score (${series.format}, first to ${SERIES_FORMATS[series.format]}).`;
  el.winAName.textContent = teamName(series, 'A');
  el.winBName.textContent = teamName(series, 'B');
  el.winA.dataset.team = 'A';
  el.winB.dataset.team = 'B';
  el.winA.querySelector('small').textContent = `Blue side · ${teamName(series, blueTeam)}`;
  el.winB.querySelector('small').textContent = `Red side · ${teamName(series, redTeam)}`;
  el.winnerModal.hidden = false;
  el.winA.focus();
}

function recordWinner(team) {
  const gameNo = series.currentGameIndex + 1;
  try {
    series = completeGame(series, team);
    el.winnerModal.hidden = true;
    clock.key = '';
    onStateChange();
    if (series.done) toast(`${teamName(series, series.winner)} wins the series ${seriesScore(series).A}–${seriesScore(series).B}`);
    else toast(`Game ${gameNo}: ${teamName(series, team)} wins — Game ${series.currentGameIndex + 1} ready (${teamName(series, currentGame(series).blueTeam)} on Blue)`);
  } catch (e) {
    if (e instanceof DraftError) toast(e.message, true);
    else throw e;
  }
}

function downloadText(filename, text, type) {
  const blob = new Blob([text], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

const fileSlug = () => `${series.teamA}-vs-${series.teamB}`.replace(/[^\w.-]+/g, '_').slice(0, 60);

async function copySummary() {
  const text = summaryText(series);
  try {
    await navigator.clipboard.writeText(text);
    toast('Series summary copied to the clipboard');
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); toast('Series summary copied'); } catch { toast('Could not copy — use CSV or JSON export', true); }
    ta.remove();
  }
}

/* ------------------------------------------------------------------ clock */

function clockKey() {
  const g = currentGame(series);
  return `${series.currentGameIndex}:${g.steps.length}:${g.winner || ''}:${series.done ? 1 : 0}`;
}

function clockLocked() {
  return series.done || draftComplete(series);
}

function paintClock() {
  const shown = Math.max(0, Math.ceil(clock.remaining));
  el.timer.textContent = String(shown);
  el.timer.classList.toggle('low', shown <= 10 && shown > 0);
  el.timer.classList.toggle('zero', shown === 0);
  el.timer.classList.toggle('paused', !clock.running && shown > 0);
  el.btnTimerPause.textContent = clock.running ? 'Pause' : 'Resume';
  el.btnTimerPause.title = clock.running ? 'Pause the clock' : 'Resume the clock';
}

function resetClock() {
  clock.remaining = CLOCK_SECONDS;
  clock.running = true;
  clock.endAt = Date.now() + CLOCK_SECONDS * 1000;
  clock.key = clockKey();
  paintClock();
}

function tickClock() {
  const key = clockKey();
  if (key !== clock.key) {
    resetClock();
    return;
  }
  if (clockLocked()) {
    clock.running = false;
    paintClock();
    return;
  }
  if (clock.running) {
    clock.remaining = Math.max(0, (clock.endAt - Date.now()) / 1000);
    if (clock.remaining <= 0) clock.running = false;
  }
  paintClock();
}

/* ------------------------------------------------------------------ wiring */

function wire() {
  el.teamA.addEventListener('input', () => { series = updateSettings(series, { teamA: el.teamA.value }); save(); renderHeader(); renderBoards(); renderOrderStrip(); renderActionBar(); renderSide(); });
  el.teamB.addEventListener('input', () => { series = updateSettings(series, { teamB: el.teamB.value }); save(); renderHeader(); renderBoards(); renderOrderStrip(); renderActionBar(); renderSide(); });
  el.teamA.addEventListener('blur', () => render());
  el.teamB.addEventListener('blur', () => render());

  el.formatSel.addEventListener('change', () => {
    const next = el.formatSel.value;
    if (!SERIES_FORMATS[next]) return;
    const dirty = series.games.some((g) => g.steps.length > 0 || g.winner);
    if (dirty && !window.confirm(`Switch the series to ${next}? This resets the current series draft.`)) {
      el.formatSel.value = series.format;
      return;
    }
    resetSeries({ format: next });
    toast(`Series format: ${next}`);
  });

  el.fearlessChk.addEventListener('change', () => {
    series = updateSettings(series, { fearless: el.fearlessChk.checked });
    clock.key = '';
    onStateChange();
    toast(series.fearless ? 'Fearless Draft on' : 'Fearless Draft off');
  });

  el.scopeSel.addEventListener('change', () => {
    series = updateSettings(series, { fearlessScope: el.scopeSel.value });
    clock.key = '';
    onStateChange();
    toast(series.fearlessScope === 'picks' ? 'Lock scope: picks only (LCK)' : 'Lock scope: picks and bans');
  });

  el.btnSwapFirst.addEventListener('click', () => {
    const next = series.firstBlue === 'A' ? 'B' : 'A';
    const dirty = series.games.some((g) => g.steps.length > 0 || g.winner);
    if (dirty && !window.confirm('Change which team plays Blue in Game 1? This resets the current series draft.')) return;
    resetSeries({ firstBlue: next });
    toast(`Game 1 Blue side: ${next === 'A' ? series.teamA : series.teamB}`);
  });

  el.orderStrip.addEventListener('click', (e) => {
    const chip = e.target.closest('.order-chip');
    if (!chip) return;
  });

  for (const id of ['blueBans', 'bluePicks', 'redBans', 'redPicks']) {
    el[id].addEventListener('click', (e) => {
      const slot = e.target.closest('.slot');
      if (!slot) return;
      const stepIdx = Number(slot.dataset.step);
      if (slot.classList.contains('last')) {
        doUndo();
      } else if (slot.classList.contains('active')) {
        el.search.focus();
      } else if (slot.classList.contains('filled')) {
        toast('Only the most recent action can be undone — use Undo (Ctrl+Z) to step back.');
      } else {
        const step = DRAFT_ORDER[stepIdx];
        toast(`This slot is step #${step.no} (${step.action} · ${step.side}) — it opens later in the draft.`);
      }
    });
  }

  el.champGrid.addEventListener('click', (e) => {
    const btn = e.target.closest('.champ');
    if (!btn || btn.disabled) return;
    tryAssign(btn.dataset.id);
  });

  el.btnUndo.addEventListener('click', doUndo);
  el.btnComplete.addEventListener('click', openWinnerModal);
  el.btnSummary.addEventListener('click', copySummary);
  el.btnCsv.addEventListener('click', () => {
    downloadText(`fearless-draft_${fileSlug()}.csv`, exportCsv(series), 'text/csv;charset=utf-8');
    toast('CSV exported');
  });
  el.btnExport.addEventListener('click', () => {
    downloadText(`fearless-draft_${fileSlug()}.json`, exportSeries(series), 'application/json');
    toast('Series JSON exported');
  });
  el.btnImport.addEventListener('click', () => el.fileImport.click());
  el.fileImport.addEventListener('change', async () => {
    const file = el.fileImport.files?.[0];
    el.fileImport.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const imported = importSeries(text);
      series = imported;
      clock.key = '';
      onStateChange();
      toast(`Imported ${file.name}`);
    } catch (e) {
      toast(e instanceof DraftError ? e.message : 'Import failed', true);
    }
  });
  el.btnReset.addEventListener('click', () => {
    if (!window.confirm('Reset the series? Every recorded game, ban and pick will be cleared.')) return;
    resetSeries();
    toast('Series reset');
  });
  el.btnNewSeries.addEventListener('click', () => {
    resetSeries();
    toast('New series ready');
  });

  el.search.addEventListener('input', () => {
    ui.search = el.search.value;
    el.searchClear.hidden = !ui.search;
    renderPool();
  });
  el.searchClear.addEventListener('click', () => {
    ui.search = '';
    el.search.value = '';
    el.searchClear.hidden = true;
    renderPool();
    el.search.focus();
  });
  el.search.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      const first = filteredChampions().find((c) => championStatus(series, c.id) === 'available' && !clockLocked());
      if (first) tryAssign(first.id);
      else toast('No available champion in the current filter', true);
    } else if (e.key === 'Escape') {
      el.search.value = '';
      ui.search = '';
      el.searchClear.hidden = true;
      renderPool();
      el.search.blur();
    }
  });

  el.tagFilters.addEventListener('click', (e) => {
    const btn = e.target.closest('.tag-btn');
    if (!btn) return;
    ui.tag = btn.dataset.tag;
    [...el.tagFilters.children].forEach((b) => b.classList.toggle('active', b === btn));
    renderPool();
  });

  el.timerBox.addEventListener('click', () => {
    if (clockLocked()) return;
    resetClock();
  });
  el.btnTimerPause.addEventListener('click', () => {
    if (clockLocked()) return;
    if (clock.running) {
      clock.remaining = Math.max(0, (clock.endAt - Date.now()) / 1000);
      clock.running = false;
    } else if (clock.remaining <= 0) {
      resetClock();
      return;
    } else {
      clock.endAt = Date.now() + clock.remaining * 1000;
      clock.running = true;
    }
    paintClock();
  });

  el.winA.addEventListener('click', () => recordWinner(el.winA.dataset.team));
  el.winB.addEventListener('click', () => recordWinner(el.winB.dataset.team));
  el.winnerCancel.addEventListener('click', () => { el.winnerModal.hidden = true; });
  el.winnerModal.addEventListener('click', (e) => { if (e.target === el.winnerModal) el.winnerModal.hidden = true; });

  document.addEventListener('keydown', (e) => {
    const typing = /^(INPUT|SELECT|TEXTAREA)$/.test(document.activeElement?.tagName || '');
    if (e.key === 'Escape') {
      if (!el.winnerModal.hidden) { el.winnerModal.hidden = true; e.preventDefault(); return; }
      if (document.activeElement === el.search) { el.search.blur(); return; }
    }
    if (!el.winnerModal.hidden) return;
    if (e.key === '/' && !typing) { e.preventDefault(); el.search.focus(); el.search.select?.(); return; }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !typing) { e.preventDefault(); doUndo(); }
  });

  setInterval(tickClock, 200);
  paintClock();
}

/* ------------------------------------------------------------------ boot */

function buildTagFilters() {
  el.tagFilters.innerHTML = TAGS.map((t) => `<button type="button" class="tag-btn${t === 'All' ? ' active' : ''}" data-tag="${t}">${t}</button>`).join('');
}

async function boot() {
  try {
    const res = await fetch('data/champions.json');
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    champions = await res.json();
  } catch (e) {
    el.champGrid.innerHTML = `<div class="champ-empty">Could not load data/champions.json (${esc(e.message)}).<br>Open this page through a local web server — for example <code>python3 -m http.server 8080</code> — or the hosted demo link.</div>`;
    return;
  }
  championById = new Map(champions.map((c) => [c.id, c]));
  try {
    const p = await (await fetch('data/patch.json')).json();
    el.patchLabel.textContent = `patch ${p.version} · ${champions.length} champions`;
    el.patchLabel.title = p.note || '';
  } catch { /* optional */ }

  buildTagFilters();
  series = load() || createSeries({ format: 'Bo3', teamA: 'Team A', teamB: 'Team B' });
  wire();
  render();
  resetClock();
  document.documentElement.dataset.ready = String(champions.length);
}

boot();
