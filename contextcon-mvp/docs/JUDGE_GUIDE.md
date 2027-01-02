# 2-minute judge walkthrough

**Project:** TeamBrain — One Memory, Every Coding Agent (Challenge 01)
**Live page:** https://dreamersdreaming.github.io/nicefarm-settlement-calculator/contextcon-mvp/
**Code:** https://github.com/DreamersDreaming/nicefarm-settlement-calculator/tree/main/contextcon-mvp

## 0:00–0:20 — The problem

Claude Code, Codex and Cursor each start from zero. Team standards drift across rule files; a decision made in one agent's session never reaches the next agent.

## 0:20–0:50 — What TeamBrain is

- One **Meko datapack** (`teambrain-orders-api`) per project.
- **Knowledge base**: `STANDARDS.md` (R1–R6) and ADR-001…005 — uploaded and indexed in Meko.
- **Memory**: each rule/ADR plus decisions agents make in their sessions (`memory_add`).
- Two named coding agents — `claude_code:orders-api` and `codex:orders-api` — and a **review agent**.

## 0:50–1:30 — Learn once, apply everywhere (the live trace)

1. In a design-review session **claude_code** decides how order cancellation works and saves it with `memory_add`:

   > DECISION (ADR-006): cancelling an order is a soft state change, never a DELETE; set `status='cancelled'`, `cancelled_at=now()`; only `pending`/`paid` may be cancelled via `can_transition()`; otherwise 409 problem+json.

2. Later, **codex** gets ticket T3 (`POST /orders/{order_id}/cancel`). Its `context_search` returns **ADR-006 as hit #2 (score ≈ 0.58)** together with the six team rules.
3. Codex writes `handle_order_cancel` with `can_transition`, `cancelled_at`, `problem_response(409, …)` — no `DELETE` — and the review agent stores the report as a Meko **artifact** (`review_meko_T3.md`).
4. Anyone can read the trace back: `benchmark/meko_datapack_evidence.json` shows the 16 memories (6 rule, 5 ADR, 1 decision, 4 Meko-extracted) and which agent wrote which.

## 1:30–2:00 — Before vs after, and how to re-run it

- Same 4 tickets, same prompts, ± the Meko context: **21 violations → 0** with the deterministic R1–R6 checker in the recorded run (`benchmark/run_scripted/RESULTS.md`).
- That recorded run used the **live Meko Cloud datapack** but the **scripted** LLM backend (the Anthropic key at build time had no credit) — it is labelled `llm: scripted` everywhere and is not presented as model measurement.
- Re-run offline in 5 seconds:

  ```bash
  python3 -m unittest discover -s tests     # 22 tests
  python3 -m teambrain --offline demo       # codify → learn once → codex applies → review → artifact
  ```

- Re-run against Meko Cloud with your own free key: `export MEKO_API_KEY=…` then `python3 -m teambrain init`, `learn-once`, `bench --live`.

## Where to look (files)

| What | File |
| --- | --- |
| Meko client (MCP over HTTP + REST) | `teambrain/meko.py` |
| Context assembly & codify | `teambrain/memory.py` |
| Agents & prompts | `teambrain/agents.py` |
| R1–R6 checker | `teambrain/standards.py` |
| Benchmark | `teambrain/bench.py` · `benchmark/run_scripted/RESULTS.md` |
| Meko datapack evidence | `benchmark/meko_datapack_evidence.json` |
| How Meko is used (tool calls) | `docs/MEKO_USAGE.md` |
| Architecture | `docs/ARCHITECTURE.md` |
| Static demo source | `index.html` (built by `tools/build_demo.py`) |
