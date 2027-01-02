# Fearless Draft Board

**A modular League of Legends draft organizer built for Fearless Draft series.**
Cloud9 × JetBrains: Sky's The Limit Hackathon 2026 — **Category 2 (LoL): Macro Scouting & Draft Management System** — blueprint: *Modular Draft Organizer supporting Fearless Draft rules*.

- **Live demo:** https://dreamersdreaming.github.io/nicefarm-settlement-calculator/cloud9-fearless-draft-board/
- **Repo:** https://github.com/DreamersDreaming/nicefarm-settlement-calculator/tree/main/cloud9-fearless-draft-board
- **Entry:** NiceFarm (single entrant) · **License:** MIT (repository root `LICENSE`)

![Fearless Draft Board — Game 2 with the Fearless pool](docs/screenshots/02_game2_fearless_pool.jpg)

---

## The problem it solves

Preparing a Bo3 or Bo5 in the Fearless era means tracking two things at once: the 20-action draft of the current game, and the champion pool that keeps shrinking every game because anything picked earlier in the series is gone for both teams. Coaches do that on spreadsheets today — and a single mistake ("is Orianna still available in Game 3?") costs a ban or a pick.

Fearless Draft Board replaces the spreadsheet:

| Coach's question | What the board does |
| --- | --- |
| "What is the exact draft order — whose ban is this?" | 20-step tournament order (ban 1 ×6 → pick 1 ×6 → ban 2 ×4 → pick 2 ×4), Blue/Red lanes, the active slot glows |
| "Which champions are gone in Game 3?" | **Fearless pool** side panel lists every locked champion with its origin (`G1 · pick · B`), live `available / locked / used` counts and a shrinking-pool bar |
| "How much time is left on the clock?" | 30-second clock per action — pause, resume, reset (click the clock) |
| "Who won, and what's the score?" | "Complete game" → winner modal → series score, alternating sides for the next game, series-end banner |
| "Did I just fat-finger a ban?" | Undo button, `Ctrl/⌘+Z`, or click the most recent slot |
| "I need this in the coaching sheet" | `CSV` export (one row per action: game, step, action, side, team, champion), `Export JSON` / `Import JSON` (save & reload a series), `Copy summary` (plain-text series report) |

## Screenshots

| | |
| --- | --- |
| ![Board at Game 1 start](docs/screenshots/01_board_start.jpg) *Game 1 · 173 champions, 20-step order strip, 30 s clock* | ![Series done](docs/screenshots/04_series_done.jpg) *Series complete 2–0 — boards, series log, Fearless pool* |
| ![Winner modal](docs/screenshots/03_winner_modal.jpg) *After 20 actions: record the winner (feeds score + Fearless)* | ![Narrow layout](docs/screenshots/05_narrow_layout.jpg) *Narrow / tablet layout (stacks to one column)* |

---

## Features

- **Standard 20-step draft order** — Ban phase 1 (Blue–Red–Red–Blue–Blue–Red), Pick phase 1 (Blue–Red–Red–Blue–Blue–Red), Ban phase 2 (Red–Red–Blue–Blue), Pick phase 2 (Red–Blue–Blue–Red). Bans are greyed in the slot rows, picks keep team colour.
- **Fearless Draft (Global Ban) engine**
  - Default **LCK scope — picks only**: a champion *picked* in an earlier game of the series cannot be picked or banned again by either team. Bans do not carry over.
  - Optional strict scope — **picks + bans** locked too.
  - Fearless can be switched **off** (every game reopens the full pool).
  - Locked champions are disabled in the pool with a `G1` badge; the side panel lists every lock with its game, action and side.
  - **Shrinking pool stats**: `available of 173`, `locked n (%)`, `used this game`, plus a progress bar (Game 3 after two games = 20 picks locked, Game 5 up to 40).
- **Series flow**: Bo3 (first to 2) / Bo5 (first to 3); the team that starts on Blue in Game 1 is selectable; sides **alternate every game**; the winner modal records the result and opens the next game; series score, per-game log (both sides' bans/picks), and a series-end banner.
- **Draft clock**: 30 s per action, auto-restarts on every new step / undo; pause & resume; click the clock to reset; turns amber at ≤10 s and red at 0.
- **Champion pool**: 173 champions from Riot's Data Dragon (patch **16.24.1**, fetched 2026-12-31), bundled **with icons** so the board works offline on a coach's laptop; search by name/title (`/` to focus, `Enter` assigns the first available match), tag filters (Fighter / Mage / Assassin / Marksman / Support / Tank).
- **Persistence**: the whole series is saved to `localStorage` on every action; refresh and continue. JSON export/import moves a series between machines; CSV feeds spreadsheets.
- **Zero dependencies, zero build step, zero tracking** — plain ES modules + CSS, served as static files (GitHub Pages).

## Quick start

```bash
# 1) run locally (any static server; ES modules + fetch need http, not file://)
cd cloud9-fearless-draft-board
python3 -m http.server 8080          # or: npm start
# open http://localhost:8080/

# 2) run the engine tests (Node 18+; node:test, no dependencies)
npm test                             # → node --test   (15 tests)

# 3) optional browser smoke test (Playwright for Python, not required by the app)
#    loads the page, plays Game 1 + Game 2 through the UI, asserts the Fearless lock
```

Or just open the hosted demo: **https://dreamersdreaming.github.io/nicefarm-settlement-calculator/cloud9-fearless-draft-board/**

## Project structure

```
cloud9-fearless-draft-board/
├─ index.html              single-page board (semantic sections, ARIA labels)
├─ css/board.css           dark "war-room" theme, responsive (3-col → 2-col → 1-col)
├─ js/engine.js            PURE draft engine (no DOM / no I/O) — rules, Fearless, series, exports
├─ js/app.js               UI controller: render, events, clock, localStorage, file export/import
├─ data/champions.json     173 champions: id, key, name, title, tags (Riot Data Dragon 16.24.1)
├─ data/patch.json         patch version + attribution note
├─ assets/champions/*.png  173 champion icons (bundled for offline use)
├─ tests/engine.test.mjs   15 node:test cases for the engine
├─ docs/SOURCES.md         data source, Riot policy link, licence notes
├─ SUBMISSION.md           Devpost text: description, methodology write-up, tooling explanation
├─ .junie/guidelines.md    project guidelines for JetBrains AI Coding Agent Junie
├─ .run/                   shared JetBrains run configurations
└─ package.json            scripts: start, test
```

### Engine API (`js/engine.js`)

Every function is pure — it takes a series snapshot and returns a new one — so the same rules run in the browser and in Node tests:

`createSeries(opts)` · `currentStep(series)` · `stepIndex(series)` · `draftComplete(series)` · `assign(series, championId, champions)` · `undo(series)` · `completeGame(series, winnerTeam)` · `updateSettings(series, patch)` · `championStatus(series, id)` · `fearlessLocks(series, gameIndex)` · `poolStats(series, champions)` · `availableChampions(series, champions)` · `seriesScore(series)` · `seriesWinner(series)` · `exportCsv(series)` · `summaryText(series)` · `exportSeries(series)` · `importSeries(json)`

Errors are typed `DraftError` with codes: `CHAMPION_TAKEN`, `CHAMPION_LOCKED`, `CHAMPION_UNKNOWN`, `DRAFT_COMPLETE`, `DRAFT_INCOMPLETE`, `GAME_CLOSED`, `SERIES_DONE`, `NOTHING_TO_UNDO`, `BAD_WINNER`, `BAD_JSON`, `BAD_SERIES`.

## Rules implemented (and the assumptions)

**Draft order (per game)** — the standard competitive order used in League of Legends esports:

| # | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 | 13 | 14 | 15 | 16 | 17 | 18 | 19 | 20 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Action | BAN | BAN | BAN | BAN | BAN | BAN | PICK | PICK | PICK | PICK | PICK | PICK | BAN | BAN | BAN | BAN | PICK | PICK | PICK | PICK |
| Side | Blue | Red | Red | Blue | Blue | Red | Blue | Red | Red | Blue | Blue | Red | Red | Red | Blue | Blue | Red | Blue | Blue | Red |

**Fearless Draft (Global Ban)** — default: a champion **picked** in an earlier game of the series is unavailable (for pick *and* ban) to both teams in later games; bans reset each game. Optional strict mode locks earlier bans as well. (The LCK's Fearless Draft is implemented as the default "picks only" scope; switch the *Scope* selector for the strict variant.)

**Series** — Bo3 = first to 2 wins, Bo5 = first to 3. Sides alternate every game starting from the team selected as "Game 1 Blue"; a winner must be recorded for each completed draft before the next game opens. Changing the format or the Game 1 side mid-series asks before resetting the draft.

## Testing

```
$ npm test
# tests 15
# pass 15
# fail 0
```

Covered: draft order shape (20 steps · 10 bans/10 picks · 5 of each per side, exact B/R sequence), Bo3/Bo5 wins needed, side alternation per game, assign validation (duplicate / unknown champion), undo, completion after 20 actions, **Fearless picks-only lock (picks locked, bans free)**, strict picks+bans lock, Fearless off, shrinking pool in Game 3 (20 locked after two games), series end & winner, completeGame guards, export/import round-trip + bad input, CSV (incl. quoting), summary text.

A headless-Chromium smoke run of the real UI (Playwright) played Game 1 → winner modal → Game 2 (10 locked, 163 available, `G1` badges) → 2–0 series end → reload persistence → new series, with **0 console errors**.

## Data & attribution

Champion names, titles, tags and icons come from **Riot Games' Data Dragon**, patch **16.24.1** (`https://ddragon.leagueoflegends.com/cdn/16.24.1/data/en_US/champion.json`), fetched 2026-12-31 and bundled offline. GRID esports data is optional for this category and is **not** used — the board is a draft *organizer*, not a stats feed.

> League of Legends is a trademark of Riot Games. This project isn't endorsed by Riot Games and doesn't reflect the views or opinions of Riot Games or anyone officially involved in producing or managing League of Legends.

## JetBrains tooling

This folder is a ready-to-open **JetBrains WebStorm / IntelliJ IDEA** project:

- Open the `cloud9-fearless-draft-board/` folder in WebStorm (free for non-commercial use) or IntelliJ IDEA; WebStorm creates `.idea/` (commit it as tooling evidence).
- Shared run configurations are in `.run/` (`Board (local server)` opens `http://localhost:8080/`, `Engine tests` runs `npm test`).
- `.junie/guidelines.md` tells **AI Coding Agent Junie** how the project is laid out and which rules the engine must keep (so an agent can safely add features).
- See `SUBMISSION.md` → "Tooling explanation" for the text Devpost asks for (which JetBrains tools were used and what each did).

## Roadmap

- GRID integration: opponent draft tendencies (ban/pick frequency, Game 1 vs Game 3 shifts) and a "recommend ban" panel next to the board.
- Live draft win-rate delta per pick/ban (model-light baseline, clearly labeled as an estimate).
- Role / lane filter and per-player comfort tags for the pool grid.
- Multi-coach session (shared series state) and a printable draft sheet.

## License

MIT — see the repository root `LICENSE`. © 2026 NiceFarm.
