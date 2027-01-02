import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DRAFT_ORDER,
  SLOT_INDEXES,
  STEPS_PER_GAME,
  assign,
  availableChampions,
  championStatus,
  completeGame,
  createSeries,
  currentStep,
  draftComplete,
  exportCsv,
  exportSeries,
  fearlessLocks,
  importSeries,
  poolStats,
  seriesScore,
  seriesWinner,
  stepIndex,
  summaryText,
  teamOfSide,
  undo,
  updateSettings,
  winsNeeded,
  DraftError,
} from '../js/engine.js';

const champs = Array.from({ length: 60 }, (_, i) => ({ id: `C${String(i + 1).padStart(2, '0')}`, name: `Champ ${i + 1}` }));

/** Fill the current game completely with `champIds` (20 ids). */
function fillGame(series, ids) {
  return ids.reduce((s, id) => assign(s, id), series);
}
const ids20 = (offset = 1) => champs.slice(offset - 1, offset - 1 + 20).map((c) => c.id);

test('draft order: 20 steps, 10 bans + 10 picks, 5 of each per side', () => {
  assert.equal(DRAFT_ORDER.length, 20);
  assert.equal(DRAFT_ORDER.filter((s) => s.action === 'ban').length, 10);
  assert.equal(DRAFT_ORDER.filter((s) => s.action === 'pick').length, 10);
  for (const side of ['blue', 'red']) {
    assert.equal(SLOT_INDEXES[side].ban.length, 5);
    assert.equal(SLOT_INDEXES[side].pick.length, 5);
  }
  // standard order: B R R B B R | B R R B B R | R R B B | R B B R
  const seq = DRAFT_ORDER.map((s) => `${s.action[0]}${s.side[0]}`).join(' ');
  assert.equal(seq, 'bb br br bb bb br pb pr pr pb pb pr br br bb bb pr pb pb pr');
});

test('new series: Bo3 needs 2 wins, Bo5 needs 3, first step is Blue ban', () => {
  const bo3 = createSeries();
  assert.equal(winsNeeded(bo3), 2);
  assert.equal(winsNeeded(createSeries({ format: 'Bo5' })), 3);
  const step = currentStep(bo3);
  assert.equal(step.no, 1);
  assert.equal(step.action, 'ban');
  assert.equal(step.side, 'blue');
  assert.equal(step.team, 'A');
  assert.equal(draftComplete(bo3), false);
  assert.equal(stepIndex(bo3), 0);
});

test('sides swap per game: teamOfSide follows the game blueTeam, alternating each game', () => {
  let s = createSeries({ format: 'Bo3', firstBlue: 'A' });
  assert.equal(teamOfSide(s.games[0], 'blue'), 'A');
  assert.equal(teamOfSide(s.games[0], 'red'), 'B');
  s = completeGame(fillGame(s, ids20(1)), 'A');
  assert.equal(s.games.length, 2);
  assert.equal(s.games[1].blueTeam, 'B');
  assert.equal(teamOfSide(s.games[1], 'blue'), 'B');
  assert.equal(teamOfSide(s.games[1], 'red'), 'A');
  s = completeGame(fillGame(s, ids20(21)), 'B');
  assert.equal(s.games[2].blueTeam, 'A');
});

test('assign validates duplicates and unknown champions', () => {
  let s = createSeries();
  s = assign(s, 'C01', champs);
  assert.equal(stepIndex(s), 1);
  assert.throws(() => assign(s, 'C01', champs), (e) => e instanceof DraftError && e.code === 'CHAMPION_TAKEN');
  assert.throws(() => assign(s, 'NOPE', champs), (e) => e.code === 'CHAMPION_UNKNOWN');
  // the original snapshot is untouched (pure engine)
  assert.equal(stepIndex(createSeries()), 0);
  assert.equal(s.games[0].steps.length, 1);
});

test('undo removes the last assignment only', () => {
  let s = assign(assign(createSeries(), 'C01'), 'C02');
  s = undo(s);
  assert.deepEqual(s.games[0].steps, ['C01']);
  assert.throws(() => undo(undo(undo(s))), (e) => e.code === 'NOTHING_TO_UNDO');
});

test('draft completes after 20 actions and then refuses more picks', () => {
  let s = fillGame(createSeries(), ids20(1));
  assert.equal(draftComplete(s), true);
  assert.equal(currentStep(s), null);
  assert.throws(() => assign(s, 'C21'), (e) => e.code === 'DRAFT_COMPLETE');
});

test('fearless (default scope "picks"): champions picked in game 1 are locked in game 2, bans are not', () => {
  let s = createSeries();
  const g1 = ids20(1);
  s = completeGame(fillGame(s, g1), 'A');
  const locks = fearlessLocks(s);
  // game 1 picks are at indexes 6..11 and 16..19 (10 champions); bans are indexes 0..5 and 12..15 (10)
  const picked = g1.filter((_, i) => DRAFT_ORDER[i].action === 'pick');
  const banned = g1.filter((_, i) => DRAFT_ORDER[i].action === 'ban');
  for (const id of picked) {
    assert.equal(locks.has(id), true, `${id} should be locked`);
    assert.equal(locks.get(id).gameNo, 1);
    assert.equal(locks.get(id).action, 'pick');
    assert.equal(championStatus(s, id), 'fearless');
  }
  for (const id of banned) {
    assert.equal(locks.has(id), false, `${id} was only banned and must stay available`);
    assert.equal(championStatus(s, id), 'available');
  }
  assert.throws(() => assign(s, picked[0], champs), (e) => e.code === 'CHAMPION_LOCKED');
  const avail = availableChampions(s, champs);
  assert.equal(avail.length, champs.length - picked.length);
  assert.equal(avail.some((c) => picked.includes(c.id)), false);
});

test('fearless strict scope "picksAndBans" locks earlier bans too', () => {
  let s = createSeries({ fearlessScope: 'picksAndBans' });
  const g1 = ids20(1);
  s = completeGame(fillGame(s, g1), 'A');
  const locks = fearlessLocks(s);
  assert.equal(locks.size, 20);
  assert.equal(championStatus(s, g1[0]), 'fearless');
  assert.equal(availableChampions(s, champs).length, champs.length - 20);
});

test('fearless can be switched off: earlier picks become available again', () => {
  let s = createSeries();
  const g1 = ids20(1);
  s = completeGame(fillGame(s, g1), 'A');
  s = updateSettings(s, { fearless: false });
  const locks = fearlessLocks(s);
  assert.equal(locks.size, 0);
  const picked = g1.filter((_, i) => DRAFT_ORDER[i].action === 'pick');
  assert.equal(championStatus(s, picked[0]), 'available');
});

test('shrinking pool: a Game 3 pool is smaller than Game 1 (20 picks locked after two games)', () => {
  let s = createSeries({ format: 'Bo5' });
  // 40 champions for a Bo5 run
  const big = Array.from({ length: 60 }, (_, i) => ({ id: `C${String(i + 1).padStart(2, '0')}` }));
  const g1 = big.slice(0, 20).map((c) => c.id);
  const g2 = big.slice(20, 40).map((c) => c.id);
  assert.equal(poolStats(s, big).available, 60);
  s = completeGame(fillGame(s, g1), 'A');
  s = completeGame(fillGame(s, g2), 'B');
  assert.equal(s.currentGameIndex, 2);
  const stats = poolStats(s, big);
  assert.equal(stats.locked, 20); // 10 picks per game × 2 games
  assert.equal(stats.available, 60 - 20);
  assert.equal(stats.used, 0);
  // a game-2 pick blocks a game-3 pick as well
  const g2Picks = g2.filter((_, i) => DRAFT_ORDER[i].action === 'pick');
  assert.equal(championStatus(s, g2Picks[0]), 'fearless');
});

test('series ends when a team reaches the required wins; winner is recorded', () => {
  let s = createSeries({ format: 'Bo3' });
  s = completeGame(fillGame(s, ids20(1)), 'A');
  assert.equal(s.done, false);
  assert.equal(seriesScore(s).A, 1);
  s = completeGame(fillGame(s, ids20(21)), 'A');
  assert.equal(s.done, true);
  assert.equal(s.winner, 'A');
  assert.equal(seriesWinner(s), 'A');
  assert.equal(s.games.length, 2);
  assert.throws(() => assign(s, 'C30'), (e) => e.code === 'SERIES_DONE');
});

test('completeGame refuses early or bad input', () => {
  const s = createSeries();
  assert.throws(() => completeGame(s, 'A'), (e) => e.code === 'DRAFT_INCOMPLETE');
  let full = fillGame(s, ids20(1));
  assert.throws(() => completeGame(full, 'Z'), (e) => e.code === 'BAD_WINNER');
  full = completeGame(full, 'A');            // 1-0 → game 2 opens empty
  assert.throws(() => completeGame(full, 'A'), (e) => e.code === 'DRAFT_INCOMPLETE');
  full = completeGame(fillGame(full, ids20(21)), 'A'); // 2-0 → series done
  assert.throws(() => completeGame(full, 'A'), (e) => e.code === 'SERIES_DONE');
});

test('export/import round-trips a mid-series snapshot; bad input is rejected', () => {
  let s = createSeries({ format: 'Bo5', teamA: 'Cloud9', teamB: 'Rivals' });
  s = completeGame(fillGame(s, ids20(1)), 'B');
  s = assign(s, 'C21');
  const json = exportSeries(s);
  const back = importSeries(json);
  assert.deepEqual(back, s);
  assert.equal(back.teamA, 'Cloud9');
  assert.throws(() => importSeries('{not json'), (e) => e.code === 'BAD_JSON');
  assert.throws(() => importSeries('{"version":1}'), (e) => e.code === 'BAD_SERIES');
  assert.throws(() => importSeries('{"version":1,"format":"Bo7","games":[]}'), (e) => e.code === 'BAD_SERIES');
});

test('csv export has one row per recorded action with game, step, action, side, team, champion', () => {
  let s = createSeries({ teamA: 'Cloud9', teamB: 'Rivals' });
  s = assign(assign(s, 'C01'), 'C02');
  const csv = exportCsv(s);
  const lines = csv.split('\n');
  assert.equal(lines[0], 'game,step,action,side,team,champion');
  assert.equal(lines[1], '1,1,ban,blue,Cloud9,C01');
  assert.equal(lines[2], '1,2,ban,red,Rivals,C02');
  assert.equal(lines.length, 3);
  // quoting of a team name with a comma
  let q = createSeries({ teamA: 'Cloud9, Blue' });
  q = assign(q, 'C01');
  assert.equal(exportCsv(q).split('\n')[1], '1,1,ban,blue,"Cloud9, Blue",C01');
});

test('summary text includes score, both sides and the series winner', () => {
  let s = createSeries({ format: 'Bo3', teamA: 'Cloud9', teamB: 'Rivals' });
  s = completeGame(fillGame(s, ids20(1)), 'A');
  s = completeGame(fillGame(s, ids20(21)), 'A');
  const txt = summaryText(s);
  assert.match(txt, /Cloud9 2 — 0 Rivals/);
  assert.match(txt, /Game 1 · Blue: Cloud9 · Red: Rivals · Winner: Cloud9/);
  assert.match(txt, /SERIES WINNER: Cloud9 \(2-0\)/);
  assert.match(txt, /BANS C01, C04, C05, C15, C16 \| PICKS C07, C10, C11, C18, C19/);
});
