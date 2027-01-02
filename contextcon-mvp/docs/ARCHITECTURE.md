# Architecture

TeamBrain is a small Python package (standard library only) plus a Meko Cloud datapack. Nothing runs as a server: the coding agent (Claude Code, Codex, …) is the caller, the CLI/library assembles context and records the session, and Meko holds the shared state.

```
            ┌────────────────────────── Meko Cloud datapack: teambrain-orders-api ──────────────────────────┐
            │  knowledge base: STANDARDS.md, ADR-001..005      memory: R1..R6, ADR-001..005, ADR-006, …         │
            │  conversations (per agent session)               artifacts: review_meko_T1..T4.md                 │
            └───────────────────────────────────────────────────────────────────────────────────────────────┘
                    ▲  knowledgebase_upload_document / memory_add / conversation_add_message / artifact_put
                    │  context_search / knowledgebase_search / memory_search
   ┌────────────────┴───────────────┐          ┌────────────────────────────────────────┐
   │  claude_code:orders-api        │          │  codex:orders-api                      │
   │  (CodingAgent, session 1..n)   │          │  (CodingAgent, session 1..n)           │
   │  design review → ADR-006 saved │          │  T3 cancel ticket → recalls ADR-006   │
   └────────────────────────────────┘          └────────────────────────────────────────┘
                    ▲                                              ▲
                    └──────────────┬───────────────────────────────┘
                                   │
                     teambrain (CLI / library)
                     ├─ MekoClient            MCP tools/call over HTTP (SSE) + REST /datapacks
                     ├─ ProjectMemory         codify / recall / record_turn / artifact / trace_tokens
                     ├─ CodingAgent           system prompt + ticket + (Meko context) → LLM → code
                     ├─ ReviewAgent           R1–R6 checker + citation check + sources → report
                     └─ bench                 baseline vs meko → results.json / RESULTS.md
```

## Modules

| Module | Responsibility |
| --- | --- |
| `teambrain/meko.py` | `MekoClient`: JSON-RPC 2.0 `tools/call` to `https://mcp.mekodata.ai/mcp` (parses `text/event-stream`), `POST/GET /datapacks`, 3-step knowledge upload (tool → S3 multipart POST with the returned policy fields in order → poll `knowledgebase_document_status`), artifacts, token tracking. Raises `MekoError` on `isError`/HTTP errors. |
| `teambrain/memory.py` | `ProjectMemory`: `open()` ensures the datapack and a coordinator conversation; `seed_curriculum()` uploads STANDARDS.md + ADRs and adds one idempotent durable memory per rule/ADR; `remember()`, `recall()`, `format_context()` (prompt block with sources), `record_turn()`, `save_artifact()`. |
| `teambrain/agents.py` | `CodingAgent.implement(task, conversation_id, use_memory)` — the only difference between conditions is whether `format_context(recall)` is in the prompt and whether the session is stored; `ReviewAgent.review()` produces a markdown report with violations, over-claimed citations and Meko sources. |
| `teambrain/standards.py` | `check_source()`: R1 problem+json/trace_id, R2 handler naming (AST route decorators), R3 Pydantic v2 + `ConfigDict(extra="forbid")`, R4 money as integer cents, R5 `ord_` prefix, R6 repository `conn` param; `check_citations()` flags rules the code claims but fails. |
| `teambrain/bench.py` | runs tasks × {baseline, meko}, writes per-task code files, `results.json`, `RESULTS.md`; `summarize()` adds Meko-reported token numbers. |
| `teambrain/llm.py` | `AnthropicLLM` (Messages API, usage + latency), `ScriptedLLM` (deterministic replies for tests). |
| `teambrain/local_meko.py` | in-process adapter with the same method names (lexical scoring) for tests and `--offline`. |
| `teambrain/cli.py` | `init`, `remember`, `recall`, `check`, `learn-once`, `bench [--live]`, `demo`. |

## Design decisions

1. **The rulebook is stored twice, on purpose.** Documents (STANDARDS.md, ADRs) go to the knowledge base for humans and semantic search; each rule/ADR is also a durable memory so `context_search` returns the complete rule set (knowledge-base hits are cut by a relevance threshold — in the recorded run only 1–2 chunks came back, while memory returned all six rules and the decisions). The rulebook is ~1.5k tokens, small enough to send whole.
2. **One call for recall.** The agent calls `context_search` once with the ticket text plus "team standards, rules and architecture decisions that apply to this ticket", `limit=20`. The response keeps `memory`, `knowledge_base` and `conversation` buckets separate, and carries `match_quality` and `token_savings`.
3. **The checker is the measuring instrument.** It is deterministic and mechanical, so before/after numbers can be recomputed by anyone (`python -m teambrain check file.py`). It is deliberately blunt; it measures compliance with six stated rules, not code quality.
4. **Everything an agent did is visible in Meko.** Sessions are conversations; model calls are `track_token_usage` traces; review reports are artifacts; code is committed under `benchmark/<run>/` or saved as an artifact.
5. **Remove anything the agent should not control.** No secrets in code or files; API keys come from the environment; `LocalMeko` is clearly labelled and never used for published Meko numbers.
6. **Idempotence.** `ensure_datapack` reuses by name; `seed_memories` checks `memory_get_all` before adding; `learn_once` reuses an existing ADR-006 memory; conversation turns use a `seed` so a retry does not duplicate a turn; re-uploading identical bytes returns `already_uploaded` at Meko.
