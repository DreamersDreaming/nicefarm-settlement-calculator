# Devpost submission text — Fearless Draft Board

> **Note (not part of the submission):** 다섯 항목을 그대로 복사해 Devpost 폼에 붙이면 됩니다.
> **제출 전 확인할 것 2가지**
> 1. **Tooling explanation** — 이 프로젝트는 JetBrains WebStorm 프로젝트로 열고 실행/테스트할 수 있게 구성되어 있습니다(`.run/`, `.junie/guidelines.md`, `package.json`). 대회 규칙은 "built using at least one JetBrains tool" 이므로, **제출 전 WebStorm(비상업 무료)에서 폴더를 한 번 열어 실행하고 `.idea/`를 커밋**한 뒤 실제로 쓴 내용만 남기세요. 아래 문단의 [대괄호] 부분은 실제 세션 내용으로 고치거나 지우세요.
> 2. **Demo video** — 3분 이하, YouTube Public, 본인 목소리 내레이션. `SUBMISSION.md` 맨 아래 "Video outline"을 참고하세요.

---

## 1. Category

**Category 2 (LoL): Macro Scouting & Draft Management System** — blueprint: *Modular Draft Organizer supporting Fearless Draft rules*.

## 2. Text description (features + which JetBrains tools were used and what each one did)

**Fearless Draft Board — a LoL draft organizer that makes the shrinking Fearless pool obvious.**

**Live demo:** https://dreamersdreaming.github.io/nicefarm-settlement-calculator/cloud9-fearless-draft-board/
**Code:** https://github.com/DreamersDreaming/nicefarm-settlement-calculator/tree/main/cloud9-fearless-draft-board

Preparing a Bo3 or Bo5 in the Fearless era means tracking two things at once: the 20-action draft of the current game, and the champion pool that keeps shrinking every game because anything picked earlier in the series is gone for both teams. Coaches run that on spreadsheets today, and one slip ("is Orianna still available in Game 3?") costs a ban. Fearless Draft Board replaces that spreadsheet with a single coach-friendly screen.

**Features**

- **Exact 20-step tournament draft order** — ban 1 (6) → pick 1 (6) → ban 2 (4) → pick 2 (4) with Blue/Red lanes; the active slot glows and the order strip highlights the current action (and shows the locked-in champion).
- **Fearless Draft (Global Ban) pool** — a champion *picked* in an earlier game of the series is locked for both teams in every later game (LCK convention). The side panel lists every locked champion with its origin (`G1 · pick · B`), and shows live `available / locked / used` counts with a shrinking-pool bar. A Scope selector switches to the stricter variant (earlier bans locked too) and Fearless can be turned off entirely.
- **Series flow** — Bo3 / Bo5 with alternating sides, series score, a winner modal after the 20th action, a per-game log of both teams' bans and picks, and a series-end banner.
- **30-second draft clock** — auto-restarts on every new step, pause/resume, click to reset, amber at ≤10 s, red at 0.
- **Champion pool** — all 173 champions of patch 16.24.1 with icons, bundled offline; search by name/title (`/` to focus, `Enter` assigns the first available match) and role-tag filters (Fighter, Mage, Assassin, Marksman, Support, Tank). Used and Fearless-locked champions are disabled with `BAN` / `PICK` / `G1` badges.
- **Coach exports** — `CSV` (one row per action: game, step, action, side, team, champion), `Export/Import JSON` (move a series between machines), `Copy summary` (plain-text series report). Everything also autosaves to `localStorage`, so a refresh never loses a draft.
- **Undo everywhere** — Undo button, `Ctrl/⌘+Z`, or click the most recent slot.
- **Zero dependencies, zero build step, zero tracking** — plain ES modules, a pure rules engine (`js/engine.js`, 15 `node:test` cases) and a static page. Works offline on a coach's laptop and on GitHub Pages.

**Which JetBrains tools were used and what each one did**

- **JetBrains WebStorm** — the project was developed and run as a WebStorm project (shared run configurations in `.run/`: “Board (local server)” and “Engine tests”). [WebStorm의 코드 인스펙션/디버거로 `js/engine.js`의 Fearless 락 로직을 추적하고, JavaScript Debug run configuration으로 보드 화면을 디버깅함 — 실제로 한 만큼만 적기]
- **AI Coding Agent Junie** — [Junie에게 `.junie/guidelines.md`를 읽히고 X 기능을 구현/테스트하도록 시킨 내용을 한두 줄로. 사용하지 않았다면 이 줄 삭제]
- `.idea/` (WebStorm 프로젝트 설정) — committed to the repository as tooling evidence.

## 3. Methodology write-up (how the tool solves the category's problem)

**Approach.** I started from the one event in a Fearless series that coaches most often get wrong: the champion pool of Game 3–5. So the rules engine is built around *pool availability* rather than around the UI.

1. **Model the rules as data, not as screen state.** `js/engine.js` holds the 20-step draft order, the series structure (Bo3/Bo5, alternating sides), and the Fearless rule as pure functions: `fearlessLocks(series, gameIndex)` walks the *previous* games' recorded steps and returns a map `championId → {game, side, action}`; `championStatus` / `availableChampions` / `poolStats` derive everything on screen from that map. The UI never decides who is locked — it only renders the engine's answer. The same module runs in Node tests and in the browser, so a rule is written once and verified.
2. **Make the shrinking pool visible, not memorised.** Every champion tile that is gone carries its reason (`BAN`, `PICK`, `G1`), the Fearless panel counts `available / locked / used` and draws the share of the pool that is locked, and the side panel lists each lock with its origin so a coach can explain it to a player in one glance.
3. **Treat the draft as a sequence with a clock.** The board keeps the official order and lights only the slot on the clock; assigning a champion is one click (or type + Enter). Undo is always one keystroke away, because coaches correct themselves live during scrims.
4. **Leave the board ready for a spreadsheet.** Coaches already live in sheets, so the output is a CSV with one row per action plus a JSON snapshot that can be re-imported, and a plain-text summary for chat.
5. **Keep it booth/laptop-proof.** No build, no network calls, no dependencies; champion data and icons are bundled from Riot's Data Dragon (patch 16.24.1). It opens from GitHub Pages or `python3 -m http.server`.

**What it answers for Cloud9's coaches.**

- *"What is the exact pick/ban order and whose turn is it?"* → the order strip + glowing slot + clock.
- *"What is still available in Game 3 after two games?"* → Fearless pool panel: 20 locks after two games, `available / 173` with the locked share and each lock's origin.
- *"What did we and the opponent pick in Game 1?"* → series log per game (Blue and Red picks), and CSV/JSON for the sheet.
- *"Did I just misclick a ban?"* → Undo (button, Ctrl/⌘+Z, click-last-slot).

**Tested.** 15 engine tests (`npm test`) cover the draft order, side alternation, duplicate/unknown champion rejection, undo, completion, Fearless picks-only (picks locked, bans free), strict picks+bans, Fearless off, Game 3 shrinking pool, series end, export/import and CSV; a Playwright smoke run plays Game 1 → Game 2 (10 locked, 163 available) → series 2–0 through the real UI with 0 console errors.

**Next steps with GRID data.** The same engine is the substrate for tendency analysis: feed GRID draft history into `series` snapshots to compute opponent ban/pick frequency by game number, and add a "recommend ban" strip next to the board that shows how an opponent's Game 3 pool changes under Fearless.

## 4. Tooling explanation (separate Devpost field)

See the **"Which JetBrains tools were used"** block in §2 — copy that text here (edit the bracketed parts to what was actually done in WebStorm/Junie, and commit `.idea/` before submitting).

## 5. Optional Bonus Prize — Best AI-Powered Workflow Story

Not submitted by default. If the build session with Junie/WebStorm AI is used, a short case study can be added as `docs/AI_WORKFLOW.md` and linked. Do not claim AI tool usage that did not happen.

---

## Video outline (up to 3 minutes, YouTube Public, your own voice)

1. **0:00–0:20 — Problem.** Fearless Draft: picks carry over; spreadsheet mistakes in Game 3/5.
2. **0:20–0:50 — Game 1 draft.** Open the live board, pick Team names, Bo3; show order strip, click champions for bans and picks (search + Enter), pause/reset the clock, undo a mistake.
3. **0:50–1:20 — Complete Game 1.** Click *Complete game → pick winner*; point out the series score and that sides swap for Game 2.
4. **1:20–1:55 — Game 2, the Fearless pool.** Show `163 available of 173 · locked 10`, the Fearless panel list (`G1 · pick · B`), the greyed tiles with `G1` badges; try the Scope selector (picks only vs picks+bans).
5. **1:55–2:20 — Export & persistence.** CSV, JSON export/import, Copy summary, refresh the page (draft survives), reset series.
6. **2:20–2:45 — How it is built.** `js/engine.js` pure functions, 15 tests (`npm test`), offline Data Dragon data.
7. **2:45–3:00 — Tooling + close.** JetBrains WebStorm / Junie usage, live URL and repo links on screen.
