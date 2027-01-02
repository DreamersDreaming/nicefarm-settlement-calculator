# TeamBrain — One Memory, Every Coding Agent

**HackerEarth ContextCon: Remember Everything** (Yugabyte / Meko) · **Challenge 01 — One Memory, Every Coding Agent** · entrant **NiceFarm** (solo) · MIT (repo root `LICENSE`)

- **Live demo (static):** https://dreamersdreaming.github.io/nicefarm-settlement-calculator/contextcon-mvp/
- **Source:** https://github.com/DreamersDreaming/nicefarm-settlement-calculator/tree/main/contextcon-mvp
- **Live Meko Cloud datapack:** `teambrain-orders-api` · id `4bbd4d8c-7f09-46ee-9902-4150688185a7` (evidence: [`benchmark/meko_datapack_evidence.json`](benchmark/meko_datapack_evidence.json))

---

## The problem

A team now codes with several agents at once — Claude Code in the terminal, Codex for background tasks, Cursor in the IDE. Each session starts from zero:

- the team's standards live in separate rule files that drift apart,
- an architecture decision made in one agent's session is lost to the next agent,
- a new agent repeats errors the team already fixed,
- and nobody can say *which rule or memory* an agent followed.

Meko is Yugabyte's context engine: one datapack per project holding conversations, memory, knowledge, artifacts and decision traces, reached through one MCP endpoint (`https://mcp.mekodata.ai/mcp`). **TeamBrain** is the working system built on it: it codifies the project once, lets Claude Code and Codex read and write the same datapack, measures the before/after, and reviews generated code against the team memory.

## What is in this folder

| Path | What it is |
| --- | --- |
| `teambrain/meko.py` | Meko Cloud client: MCP `tools/call` over HTTP (SSE) + `GET/POST /datapacks`, KB upload (S3 POST policy), all stdlib |
| `teambrain/memory.py` | `ProjectMemory` — codify (KB + rule/ADR memories), recall (`context_search`), record turns, artifacts, token traces |
| `teambrain/agents.py` | `CodingAgent` (claude_code / codex, prompt built from Meko context) and `ReviewAgent` |
| `teambrain/standards.py` | Deterministic checker for the six team standards R1–R6 + over-claimed-citation detection |
| `teambrain/bench.py` | Before/after benchmark (same tickets, ± Meko context) → `results.json` + `RESULTS.md` |
| `teambrain/local_meko.py` | Offline adapter with the same method surface, for tests / zero-setup demo |
| `teambrain/llm.py` | `AnthropicLLM` (Claude Messages API) and `ScriptedLLM` (deterministic test replies) |
| `teambrain/cli.py` | CLI: `init`, `remember`, `recall`, `check`, `learn-once`, `bench`, `demo` |
| `sample-project/` | The `orders-api` standards (R1–R6) and ADRs that are codified into Meko |
| `benchmark/` | Tasks, recorded run (`run_scripted/`), Meko datapack evidence read back from the cloud |
| `index.html` | GitHub Pages demo built from the recorded data by `tools/build_demo.py` |
| `docs/` | Architecture, how Meko is used, benchmark method, 2-minute judge walkthrough |
| `tests/` | 22 unit tests (`python3 -m unittest discover -s tests`) |

## Quick start

```bash
# no dependencies — Python 3.11+ and the standard library only
python3 -m unittest discover -s tests     # 22 tests, fully offline
python3 -m teambrain --offline demo       # codify → learn once → another agent applies → review → artifact
python3 -m teambrain --offline bench      # before/after run with the local adapter (scripted LLM)
```

Against **Meko Cloud** (free account → Settings → API Keys → `mko_tkn_...`):

```bash
export MEKO_API_KEY=mko_tkn_...
python3 -m teambrain init                 # create/reuse datapack, upload STANDARDS.md + 5 ADRs, seed 11 rule/ADR memories
python3 -m teambrain learn-once           # claude_code saves ADR-006 in a session (memory_add)
python3 -m teambrain recall "how is an order cancelled?"   # codex recalls ADR-006 + the rules (context_search)
python3 -m teambrain check path/to/file.py                  # R1–R6 checker
```

Live before/after with Claude (needs a funded `ANTHROPIC_API_KEY`):

```bash
export ANTHROPIC_API_KEY=sk-ant-...
python3 -m teambrain bench --live --out benchmark/run_live
```

## How TeamBrain uses Meko

| Meko feature | Where TeamBrain uses it |
| --- | --- |
| Datapack | `teambrain-orders-api` — one workspace for standards, decisions and history |
| Knowledge base | `STANDARDS.md` + ADR-001…005 uploaded (`knowledgebase_upload_document` → S3 POST → indexed), searched by `context_search` / `knowledgebase_search` |
| Memory | each rule / ADR and session decisions stored with `memory_add`; `claude_code` saves **ADR-006** (soft cancel) in its session, `codex` recalls it on ticket T3 |
| `context_search` | one call returns memory + knowledge_base + conversation buckets, `match_quality`, and `token_savings` |
| Conversations | `conversation_create` / `conversation_add_message` (seeded, deduplicated) — Meko extracts extra memories from them (4 were auto-extracted in the recorded run) |
| Artifacts | review reports stored with `artifact_put` (whole-file retrieval) |
| Traces & tokens | `track_token_usage` per model call; conversations are trace-nested in the portal |
| Postgres inside the context | Meko runs on YugabyteDB (SQL + vector + full-text); the datapack is provisioned Postgres context (~300 ms) |

Details and the exact tool calls: [`docs/MEKO_USAGE.md`](docs/MEKO_USAGE.md).

## Recorded evidence (read back from Meko Cloud)

- datapack `teambrain-orders-api` (`4bbd4d8c-…`), owner **NiceFarm TeamBrain**
- **6 knowledge documents**, all `COMPLETED`: `STANDARDS.md`, `ADR-001…005`
- **16 memories**: 6 rule memories (R1–R6), 5 ADR memories, 1 decision memory **ADR-006** (saved by `claude_code:orders-api`), 4 auto-extracted from saved conversations
- review artifacts for T1–T4 (`review_meko_T*.md`) stored by the review agent
- `context_search` for T3 by `codex:orders-api` returns ADR-006 as its second hit (score ≈ 0.58), plus all six rules

See [`benchmark/meko_datapack_evidence.json`](benchmark/meko_datapack_evidence.json) and [`docs/JUDGE_GUIDE.md`](docs/JUDGE_GUIDE.md).

## Benchmark — what is measured, and what is not (read this)

`python3 -m teambrain bench` runs the same 4 tickets twice — **baseline** (ticket + repo facts only) and **with Meko** (`context_search` payload placed in the prompt, session stored in the datapack) — and scores the generated code with the deterministic R1–R6 checker.

The recorded run in [`benchmark/run_scripted/`](benchmark/run_scripted/RESULTS.md) ran against the **live Meko Cloud datapack** but with the **`ScriptedLLM`** backend (pre-written replies; `llm: scripted`), because the Anthropic API key available at build time had no credit. It proves retrieval, datapack writes, the checker and the review loop end to end:

| Metric | Baseline | With Meko |
| --- | ---: | ---: |
| Standard violations (4 tickets) | 21 | 0 |
| Tasks with 0 violations | 0 / 4 | 4 / 4 |
| Over-claimed rule citations | 21 | 0 |
| Meko context tokens sent / search (avg, Meko-reported) | — | 5,050 |

**These are not language-model measurements.** With a funded key, `bench --live` runs the identical prompts, checker and datapack against Claude (`claude-haiku-4-5-20251001`) and writes the same `results.json` / `RESULTS.md` format; the method and the report format are in [`docs/BENCHMARK.md`](docs/BENCHMARK.md).

## Privacy & safety

- No personal data, real name, phone number or company secrets: the project is written under the **NiceFarm** name, with synthetic `orders-api` tickets.
- Credentials (`MEKO_API_KEY`, `ANTHROPIC_API_KEY`) are read from the environment only; nothing secret is committed. `.teambrain/config.json` holds only the datapack id and is git-ignored.
- The public GitHub Pages page is static and contains no keys — it embeds only the recorded run data.

---

© NiceFarm · MIT
