# TeamBrain benchmark results

- engine: **meko-cloud** · llm: **scripted** · model: `scripted`
- run at: 2026-12-31 11:59:47 KST · tasks: 4 · condition pairs: 4

> **Note — scripted backend.** These runs use the deterministic `ScriptedLLM` replies (no model call). They prove the
> Meko retrieval, the datapack writes and the checker end to end; they are **not** a measurement of a language model.
> Token columns are character-based estimates. Run `python -m teambrain bench --live` with a funded `ANTHROPIC_API_KEY`
> for real model numbers.

| Metric | Baseline (no Meko) | With Meko |
| --- | ---: | ---: |
| Team-standard violations (total) | 21 | 0 |
| Violations per task | 5.25 | 0.0 |
| Tasks with 0 violations | 0 | 4 |
| Over-claimed rule citations | 21 | 0 |
| Input tokens (total) | 975 | 7103 |
| Output tokens (total) | 416 | 1670 |
| Tokens per task (in+out) | 348 | 2193 |
| Avg latency (ms) | 1 | 1 |
| Meko-reported context tokens sent per search (avg, all buckets) | — | 5050 |
| Meko-reported token_savings.tokens_saved (sum of 4 searches) | — | 28800 |

## Per-task results

| Task | Condition | Agent | Violations | Failed rules | Tokens in/out | Latency ms |
| --- | --- | --- | ---: | --- | --- | ---: |
| T1 | baseline | claude_code | 6 | R1, R2, R3, R4, R5, R6 | 265/164 | 1 |
| T2 | baseline | claude_code | 5 | R1, R2, R3, R5, R6 | 230/74 | 1 |
| T3 | baseline | codex | 5 | R1, R2, R3, R5, R6 | 241/98 | 1 |
| T4 | baseline | codex | 5 | R1, R2, R3, R5, R6 | 239/80 | 1 |
| T1 | meko | claude_code | 0 | — | 1857/522 | 1 |
| T2 | meko | claude_code | 0 | — | 1742/331 | 1 |
| T3 | meko | codex | 0 | — | 1753/452 | 1 |
| T4 | meko | codex | 0 | — | 1751/365 | 1 |

## Method

1. Same 4 tickets, same system prompt and same agent roster (claude_code for T1–T2, codex for T3–T4); the only difference is whether the Meko `context_search` payload for the ticket is placed in the prompt (and the session is stored in the datapack).
2. Violations come from `teambrain.standards.check_source` — a deterministic checker for R1–R6 that anyone can re-run: `python -m teambrain check <file.py>`.
3. Token counts come from the model provider's `usage` numbers (character-based estimates with the scripted backend); Meko context numbers come from the `token_savings` block of the `context_search` response.

