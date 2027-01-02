# Fearless Draft Board — guidelines for AI Coding Agent Junie

Project: a static single-page coach board for League of Legends **Fearless Draft** series
(Cloud9 x JetBrains Sky's The Limit Hackathon 2026, Category 2).

## Layout

- `js/engine.js` — **pure** rules engine (no DOM, no I/O, no Date-dependent logic except `updatedAt` stamps).
  Every exported function takes a series snapshot and returns a new one. Keep it that way.
- `js/app.js` — UI controller only. It must never decide draft rules; it renders what the engine returns.
- `tests/engine.test.mjs` — `node:test` cases (run with `npm test`). Add a test for every rule change.
- `data/champions.json`, `assets/champions/` — Riot Data Dragon snapshot (patch 16.24.1). Do not edit by hand.
- `index.html`, `css/board.css` — semantic markup, ARIA labels, dark responsive theme.

## Rules the engine must keep (do not "simplify" these)

1. 20-step draft order: ban1 (B,R,R,B,B,R) → pick1 (B,R,R,B,B,R) → ban2 (R,R,B,B) → pick2 (R,B,B,R).
2. Fearless (Global Ban), default scope `picks`: a champion PICKED in an earlier game of the series is
   unavailable for pick and ban in every later game. Bans do not carry over. `picksAndBans` locks both.
3. Only games strictly before `currentGameIndex` lock anything.
4. `completeGame` requires 20 assignments; Bo3 = first to 2 wins, Bo5 = first to 3; sides alternate each game
   from `firstBlue`.
5. Errors are `DraftError` with stable `code` values (`CHAMPION_TAKEN`, `CHAMPION_LOCKED`, ...). Do not change codes.
6. No network calls at runtime, no build step, no dependencies. ESLint/Prettier are optional.

## Commands

- `npm test` — engine tests (must stay green).
- `npm start` — `python3 -m http.server 8080`; open http://localhost:8080/
- Manual smoke: play Game 1 to 20 actions → record winner → Game 2 must show locked picks with `G1` badges.
