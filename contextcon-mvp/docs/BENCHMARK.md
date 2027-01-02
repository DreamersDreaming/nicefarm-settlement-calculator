# Benchmark — before vs after Meko

## Question

Do coding agents that read the team's Meko context (standards, ADRs, decisions saved by other agents) produce code that follows the team standards more often than the same agents with only the ticket?

## Setup

| | Baseline | With Meko |
| --- | --- | --- |
| System prompt | identical | identical |
| Repo facts (tables, `conn` dependency, `trace_id`) | identical | identical |
| Ticket | identical | identical |
| Team context in prompt | none | `context_search` payload (memories + knowledge chunks), `limit=20` |
| Session stored in Meko | no | `conversation_add_message` + `track_token_usage` |
| Model | same | same |

- **Tasks** (`benchmark/tasks.json`): T1 `POST /orders` (claude_code), T2 `GET /orders/{id}` (claude_code), T3 `POST /orders/{id}/cancel` (codex), T4 `GET /customers/{id}/orders` (codex).
- **Team memory seeded before the run**: `STANDARDS.md` (R1–R6) and ADR-001…005 in the knowledge base, rule + ADR memories, and **ADR-006** saved by `claude_code` in its design-review session ("cancel is a soft state change, never a DELETE; only pending/paid may be cancelled; 409 problem+json otherwise"). ADR-006 exists **only as a Meko memory** — no document contains it.
- **Scoring**: `teambrain.standards.check_source` — a mechanical checker with 6 rules:
  - R1 error responses use `application/problem+json` with `type`, `title`, `status`, `detail`, `trace_id`
  - R2 route handlers are named `handle_<resource>_<action>` (named AST check on route decorators)
  - R3 bodies are Pydantic v2 models with `ConfigDict(extra="forbid")`
  - R4 money is integer cents (no float/round on money)
  - R5 order ids carry the `ord_` prefix
  - R6 DB access goes through a repository function that takes `conn` (no direct `connect(`)
  - A rule applies only when the code touches the concept (e.g. R4 is skipped when no money appears — this is why the baseline T2–T4 come out at 5 violations, T1 at 6).
  - `check_citations` also flags rules the code claims in its `# rules:` header but fails.

## Recorded run — live Meko Cloud, scripted agent replies

`benchmark/run_scripted/` · run at **2026-12-31 11:58 KST** · engine **meko-cloud** · llm **scripted** · model `scripted`

> **Read this first.** The retrieval, the datapack writes and the checker are real (live Meko Cloud datapack `teambrain-orders-api`). The coding agent's replies in this run are the deterministic `ScriptedLLM` replies in `teambrain/scripted.py`, because the Anthropic API key available at build time had no credit. **The numbers below are not language-model measurements**, and token columns are character-based estimates.

| Metric | Baseline (no Meko) | With Meko |
| --- | ---: | ---: |
| Team-standard violations (total) | 21 | 0 |
| Violations per task | 5.25 | 0.0 |
| Tasks with 0 violations | 0 | 4 |
| Over-claimed rule citations | 21 | 0 |
| Tokens per task (est.) | 348 | 1,952 |
| Meko-reported context tokens sent / search (avg) | — | 5,050 |
| Meko-reported `token_savings.tokens_saved` (Σ 4 searches) | — | 28,800 |

Per-task (see `benchmark/run_scripted/RESULTS.md`):

| Task | Condition | Agent | Violations | Failed rules |
| --- | --- | --- | ---: | --- |
| T1 | baseline | claude_code | 6 | R1 R2 R3 R4 R5 R6 |
| T2 | baseline | claude_code | 5 | R1 R2 R3 R5 R6 |
| T3 | baseline | codex | 5 | R1 R2 R3 R5 R6 |
| T4 | baseline | codex | 5 | R1 R2 R3 R5 R6 |
| T1 | meko | claude_code | 0 | — |
| T2 | meko | claude_code | 0 | — |
| T3 | meko | codex | 0 | — |
| T4 | meko | codex | 0 | — |

What the recorded run does prove (all against the live datapack):

- Each Meko run's prompt context contained **all six rules and ADR-006** (16–17 retrieved items; `match_quality` high/mid).
- On T3 (codex) the top memory hit is ADR-006 saved by **claude_code** — the cross-agent recall works.
- Review reports were stored as Meko artifacts and the session turns + token usage were recorded.

## Running the live model benchmark

```bash
export MEKO_API_KEY=mko_tkn_...        # Meko Cloud key
export ANTHROPIC_API_KEY=sk-ant-...    # funded Anthropic key
python3 -m teambrain bench --live --out benchmark/run_live
```

This runs the identical prompts, checker and datapack against `claude-haiku-4-5-20251001` (override with `--model`), records the provider's real `usage` tokens and latencies, and writes `benchmark/run_live/results.json` + `RESULTS.md` in the same format as above (the scripted-backend note disappears automatically because `llm` is no longer `scripted`).

## Honest limitations

- One deterministic checker of six rules is a proxy for "team standards followed", not a code-quality measure.
- Sample size is 4 tickets; a real evaluation should use 20+ tickets and a second reviewer.
- With a real model the gap will be smaller than the scripted 21 → 0: a strong model improvises conventions. The interesting number from the live run will be *per-rule* compliance (especially R2 naming, R5 `ord_` prefix and the R4 integer-cents rule) and the over-claimed-citation count.
- Meko `token_savings` fields are Meko's own accounting (per-bucket `tokens_sent`/`tokens_saved`); they are reported as returned, not as an independently controlled measurement.
