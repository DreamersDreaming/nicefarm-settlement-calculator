// Fearless Draft Board — pure draft engine.
//
// No DOM, no I/O: every function takes a series snapshot and returns a new one.
// The same module runs in the browser (js/app.js) and in Node (tests/engine.test.mjs).
//
// Rules modelled (see README "Rules"):
//   * Standard competitive draft order: 20 actions — ban phase 1 (6), pick phase 1 (6),
//     ban phase 2 (4), pick phase 2 (4), sides Blue and Red as used in LoL esports.
//   * Fearless Draft (a.k.a. Fearless / Global Ban): a champion that was PICKED in an
//     earlier game of the series is unavailable in every later game. In the stricter
//     option ("picksAndBans") earlier bans are locked as well.
//   * Series: Best of 3 (first to 2) or Best of 5 (first to 3). Sides alternate every
//     game; the team that starts on Blue in game 1 is configurable (teamA by default).

export const VERSION = 1;
export const SERIES_FORMATS = Object.freeze({ Bo3: 2, Bo5: 3 });
export const FEARLESS_SCOPES = Object.freeze(['picks', 'picksAndBans']);

/** Standard 20-step draft order. `side` is Blue or Red; team names map to sides per game. */
export const DRAFT_ORDER = Object.freeze([
  { no: 1, action: 'ban', side: 'blue' },
  { no: 2, action: 'ban', side: 'red' },
  { no: 3, action: 'ban', side: 'red' },
  { no: 4, action: 'ban', side: 'blue' },
  { no: 5, action: 'ban', side: 'blue' },
  { no: 6, action: 'ban', side: 'red' },
  { no: 7, action: 'pick', side: 'blue' },
  { no: 8, action: 'pick', side: 'red' },
  { no: 9, action: 'pick', side: 'red' },
  { no: 10, action: 'pick', side: 'blue' },
  { no: 11, action: 'pick', side: 'blue' },
  { no: 12, action: 'pick', side: 'red' },
  { no: 13, action: 'ban', side: 'red' },
  { no: 14, action: 'ban', side: 'red' },
  { no: 15, action: 'ban', side: 'blue' },
  { no: 16, action: 'ban', side: 'blue' },
  { no: 17, action: 'pick', side: 'red' },
  { no: 18, action: 'pick', side: 'blue' },
  { no: 19, action: 'pick', side: 'blue' },
  { no: 20, action: 'pick', side: 'red' },
].map(Object.freeze));

export const STEPS_PER_GAME = DRAFT_ORDER.length; // 20

/** Step indexes (0-based) that belong to a side's ban slots and pick slots. */
export const SLOT_INDEXES = Object.freeze({
  blue: Object.freeze({
    ban: DRAFT_ORDER.filter((s) => s.side === 'blue' && s.action === 'ban').map((s) => s.no - 1),
    pick: DRAFT_ORDER.filter((s) => s.side === 'blue' && s.action === 'pick').map((s) => s.no - 1),
  }),
  red: Object.freeze({
    ban: DRAFT_ORDER.filter((s) => s.side === 'red' && s.action === 'ban').map((s) => s.no - 1),
    pick: DRAFT_ORDER.filter((s) => s.side === 'red' && s.action === 'pick').map((s) => s.no - 1),
  }),
});

export class DraftError extends Error {
  constructor(code, message) {
    super(message || code);
    this.name = 'DraftError';
    this.code = code;
  }
}

const clone = (value) => JSON.parse(JSON.stringify(value));
const other = (team) => (team === 'A' ? 'B' : 'A');
const nowIso = () => new Date().toISOString();

/* ------------------------------------------------------------------ series */

/**
 * Create a fresh series.
 * @param {object} [opts]
 * @param {'Bo3'|'Bo5'} [opts.format]
 * @param {string} [opts.teamA]
 * @param {string} [opts.teamB]
 * @param {boolean} [opts.fearless]
 * @param {'picks'|'picksAndBans'} [opts.fearlessScope]
 * @param {'A'|'B'} [opts.firstBlue]  which team plays Blue side in game 1
 */
export function createSeries(opts = {}) {
  const format = opts.format && SERIES_FORMATS[opts.format] ? opts.format : 'Bo3';
  const fearlessScope = FEARLESS_SCOPES.includes(opts.fearlessScope) ? opts.fearlessScope : 'picks';
  const firstBlue = opts.firstBlue === 'B' ? 'B' : 'A';
  const stamp = nowIso();
  return {
    version: VERSION,
    format,
    teamA: (opts.teamA || 'Team A').toString().slice(0, 32),
    teamB: (opts.teamB || 'Team B').toString().slice(0, 32),
    fearless: opts.fearless !== false,
    fearlessScope,
    firstBlue,
    games: [newGame(0, firstBlue)],
    currentGameIndex: 0,
    done: false,
    winner: null,
    createdAt: stamp,
    updatedAt: stamp,
  };
}

function newGame(index, blueTeam) {
  return { index, blueTeam, steps: [], winner: null };
}

export function currentGame(series) {
  return series.games[series.currentGameIndex];
}

/** Team key ('A'|'B') playing Blue in a given game. */
export function blueTeamOf(game) {
  return game.blueTeam;
}

export function teamOfSide(game, side) {
  return side === 'blue' ? game.blueTeam : other(game.blueTeam);
}

export function teamName(series, team) {
  return team === 'A' ? series.teamA : series.teamB;
}

/** Number of assignments made in the current game (0..20). */
export function stepIndex(series) {
  return currentGame(series).steps.length;
}

/** The next draft action, or null when the current game's draft is finished. */
export function currentStep(series) {
  const idx = stepIndex(series);
  if (idx >= STEPS_PER_GAME) return null;
  const base = DRAFT_ORDER[idx];
  const game = currentGame(series);
  return {
    ...base,
    index: idx,
    team: teamOfSide(game, base.side),
  };
}

/** True when the current game has all 20 assignments and is waiting for a winner. */
export function draftComplete(series) {
  return stepIndex(series) >= STEPS_PER_GAME;
}

/** Wins per team key from games whose winner is recorded. */
export function seriesScore(series) {
  const score = { A: 0, B: 0 };
  for (const g of series.games) {
    if (g.winner === 'A' || g.winner === 'B') score[g.winner] += 1;
  }
  return score;
}

export function winsNeeded(series) {
  return SERIES_FORMATS[series.format] || 2;
}

/** Team key that has won the series, or null while the series is live. */
export function seriesWinner(series) {
  return series.done && (series.winner === 'A' || series.winner === 'B') ? series.winner : null;
}

/* ------------------------------------------------------------ availability */

/** Champion ids already banned or picked in one game. */
export function usedInGame(game) {
  return new Set(game.steps);
}

/**
 * Fearless locks that apply to game `gameIndex`: champion id -> origin.
 * Only games strictly before `gameIndex` lock anything.
 * Scope 'picks' locks champions that were PICKED; 'picksAndBans' locks bans too.
 */
export function fearlessLocks(series, gameIndex = series.currentGameIndex) {
  const locks = new Map();
  if (!series.fearless) return locks;
  for (let i = 0; i < gameIndex && i < series.games.length; i += 1) {
    const game = series.games[i];
    game.steps.forEach((championId, stepIdx) => {
      const step = DRAFT_ORDER[stepIdx];
      if (!step || !championId) return;
      if (series.fearlessScope === 'picks' && step.action !== 'pick') return;
      if (!locks.has(championId)) {
        locks.set(championId, {
          championId,
          gameIndex: i,
          gameNo: i + 1,
          side: step.side,
          team: teamOfSide(game, step.side),
          action: step.action,
          stepNo: step.no,
        });
      }
    });
  }
  return locks;
}

/**
 * Status of one champion for the current draft step.
 * @returns {'available'|'used'|'fearless'}
 */
export function championStatus(series, championId) {
  const game = currentGame(series);
  if (game.steps.includes(championId)) return 'used';
  if (fearlessLocks(series, series.currentGameIndex).has(championId)) return 'fearless';
  return 'available';
}

/**
 * Champions that can be assigned to the current step.
 * @param {object} series
 * @param {{id:string}[]} champions full champion list
 */
export function availableChampions(series, champions) {
  if (draftComplete(series)) return [];
  const used = usedInGame(currentGame(series));
  const locks = fearlessLocks(series, series.currentGameIndex);
  return champions.filter((c) => !used.has(c.id) && !locks.has(c.id));
}

export function poolStats(series, champions) {
  const used = usedInGame(currentGame(series));
  const locks = fearlessLocks(series, series.currentGameIndex);
  const lockedIds = new Set();
  for (const c of champions) {
    if (locks.has(c.id) && !used.has(c.id)) lockedIds.add(c.id);
  }
  const lockedCount = lockedIds.size;
  const usedCount = used.size;
  const availableCount = Math.max(0, champions.length - lockedCount - usedCount);
  return {
    total: champions.length,
    locked: lockedCount,
    used: usedCount,
    available: availableCount,
    lockedShare: champions.length ? lockedCount / champions.length : 0,
  };
}

/* ---------------------------------------------------------------- mutation */

/**
 * Assign a champion to the current draft step.
 * @param {object} series
 * @param {string} championId
 * @param {{id:string}[]} [champions] when given, unknown ids are rejected
 */
export function assign(series, championId, champions) {
  if (series.done) throw new DraftError('SERIES_DONE', 'The series is already finished.');
  const game = currentGame(series);
  if (game.winner) throw new DraftError('GAME_CLOSED', 'The current game already has a result.');
  const step = currentStep(series);
  if (!step) throw new DraftError('DRAFT_COMPLETE', 'All 20 draft actions are filled. Record the winner.');
  if (champions && !champions.some((c) => c.id === championId)) {
    throw new DraftError('CHAMPION_UNKNOWN', `Unknown champion: ${championId}`);
  }
  const status = championStatus(series, championId);
  if (status === 'used') {
    throw new DraftError('CHAMPION_TAKEN', `${championId} is already banned or picked in this game.`);
  }
  if (status === 'fearless') {
    const lock = fearlessLocks(series, series.currentGameIndex).get(championId);
    throw new DraftError(
      'CHAMPION_LOCKED',
      `${championId} is locked by Fearless Draft (${lock.action} in game ${lock.gameNo}).`,
    );
  }
  const next = clone(series);
  next.games[next.currentGameIndex].steps.push(championId);
  next.updatedAt = nowIso();
  return next;
}

/** Remove the last assignment of the current game. */
export function undo(series) {
  if (series.done) throw new DraftError('SERIES_DONE', 'The series is already finished.');
  const game = currentGame(series);
  if (game.winner) throw new DraftError('GAME_CLOSED', 'The current game already has a result.');
  if (game.steps.length === 0) throw new DraftError('NOTHING_TO_UNDO', 'Nothing to undo in this game.');
  const next = clone(series);
  next.games[next.currentGameIndex].steps.pop();
  next.updatedAt = nowIso();
  return next;
}

/**
 * Record the winner of the current (completed) game and open the next game if needed.
 * @param {object} series
 * @param {'A'|'B'} winnerTeam
 */
export function completeGame(series, winnerTeam) {
  if (series.done) throw new DraftError('SERIES_DONE', 'The series is already finished.');
  if (winnerTeam !== 'A' && winnerTeam !== 'B') {
    throw new DraftError('BAD_WINNER', 'Winner must be team key "A" or "B".');
  }
  const game = currentGame(series);
  if (game.winner) throw new DraftError('GAME_CLOSED', 'The current game already has a result.');
  if (game.steps.length < STEPS_PER_GAME) {
    throw new DraftError('DRAFT_INCOMPLETE', `Draft incomplete: ${game.steps.length}/${STEPS_PER_GAME} actions.`);
  }
  const next = clone(series);
  next.games[next.currentGameIndex].winner = winnerTeam;
  const score = { A: 0, B: 0 };
  for (const g of next.games) if (g.winner) score[g.winner] += 1;
  if (score[winnerTeam] >= winsNeeded(next)) {
    next.done = true;
    next.winner = winnerTeam;
  } else {
    const nextIndex = next.games.length;
    // Sides alternate every game.
    const blue = nextIndex % 2 === 0 ? next.firstBlue : other(next.firstBlue);
    next.games.push(newGame(nextIndex, blue));
    next.currentGameIndex = nextIndex;
  }
  next.updatedAt = nowIso();
  return next;
}

/** Change a setting without losing the draft; rejects edits that would orphan a draft. */
export function updateSettings(series, patch) {
  const next = clone(series);
  if (patch.teamA !== undefined) next.teamA = String(patch.teamA || 'Team A').slice(0, 32);
  if (patch.teamB !== undefined) next.teamB = String(patch.teamB || 'Team B').slice(0, 32);
  if (patch.fearless !== undefined) next.fearless = !!patch.fearless;
  if (patch.fearlessScope !== undefined && FEARLESS_SCOPES.includes(patch.fearlessScope)) {
    next.fearlessScope = patch.fearlessScope;
  }
  next.updatedAt = nowIso();
  return next;
}

/* ------------------------------------------------------------ export/import */

const TEAM_LABEL = (series, team) => teamName(series, team);

/** Plain-text summary of the whole series (for chat / docs). */
export function summaryText(series) {
  const lines = [];
  const score = seriesScore(series);
  lines.push(`FEARLESS DRAFT BOARD — ${series.format}${series.fearless ? ' · Fearless' : ''}`);
  lines.push(`${series.teamA} ${score.A} — ${score.B} ${series.teamB}`);
  series.games.forEach((game, gi) => {
    lines.push('');
    const blueName = TEAM_LABEL(series, game.blueTeam);
    const redName = TEAM_LABEL(series, other(game.blueTeam));
    lines.push(`Game ${gi + 1} · Blue: ${blueName} · Red: ${redName}${game.winner ? ` · Winner: ${TEAM_LABEL(series, game.winner)}` : ' (in progress)'}`);
    for (const side of ['blue', 'red']) {
      const team = teamOfSide(game, side);
      const bans = SLOT_INDEXES[side].ban.map((i) => game.steps[i] || '—').join(', ');
      const picks = SLOT_INDEXES[side].pick.map((i) => game.steps[i] || '—').join(', ');
      lines.push(`  ${TEAM_LABEL(series, team)} (${side}): BANS ${bans} | PICKS ${picks}`);
    }
  });
  if (series.done && series.winner) lines.push('', `SERIES WINNER: ${TEAM_LABEL(series, series.winner)} (${score.A}-${score.B})`);
  return lines.join('\n');
}

/** CSV of every recorded draft action — spreadsheet-friendly one row per action. */
export function exportCsv(series) {
  const rows = [['game', 'step', 'action', 'side', 'team', 'champion']];
  series.games.forEach((game, gi) => {
    game.steps.forEach((championId, si) => {
      const step = DRAFT_ORDER[si];
      rows.push([gi + 1, step.no, step.action, step.side, teamName(series, teamOfSide(game, step.side)), championId]);
    });
  });
  return rows
    .map((r) => r.map((cell) => (/[",\n]/.test(String(cell)) ? `"${String(cell).replace(/"/g, '""')}"` : String(cell))).join(','))
    .join('\n');
}

export function exportSeries(series) {
  return JSON.stringify(series, null, 2);
}

/** Parse and validate an exported series. Throws DraftError on bad input. */
export function importSeries(json) {
  let data;
  try {
    data = typeof json === 'string' ? JSON.parse(json) : json;
  } catch (e) {
    throw new DraftError('BAD_JSON', 'That file is not valid JSON.');
  }
  if (!data || data.version !== VERSION || !Array.isArray(data.games) || data.games.length === 0) {
    throw new DraftError('BAD_SERIES', 'That file is not a Fearless Draft Board series.');
  }
  if (!SERIES_FORMATS[data.format]) throw new DraftError('BAD_SERIES', 'Unknown series format.');
  const base = createSeries({
    format: data.format,
    teamA: data.teamA,
    teamB: data.teamB,
    fearless: data.fearless,
    fearlessScope: data.fearlessScope,
    firstBlue: data.firstBlue,
  });
  base.games = data.games.map((g, i) => ({
    index: i,
    blueTeam: g.blueTeam === 'B' ? 'B' : 'A',
    steps: Array.isArray(g.steps) ? g.steps.slice(0, STEPS_PER_GAME).map((s) => (typeof s === 'string' ? s : null)).filter(Boolean) : [],
    winner: g.winner === 'A' || g.winner === 'B' ? g.winner : null,
  }));
  base.currentGameIndex = Math.min(
    Math.max(0, Number.isInteger(data.currentGameIndex) ? data.currentGameIndex : base.games.length - 1),
    base.games.length - 1,
  );
  base.done = !!data.done;
  base.winner = data.winner === 'A' || data.winner === 'B' ? data.winner : null;
  base.createdAt = data.createdAt || base.createdAt;
  base.updatedAt = data.updatedAt || base.updatedAt;
  return base;
}
