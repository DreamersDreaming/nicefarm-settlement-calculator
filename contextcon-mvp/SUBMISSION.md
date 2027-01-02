# ContextCon submission — TeamBrain

**HackerEarth ContextCon: Remember Everything** (Yugabyte / Meko) · **Challenge 01 — One Memory, Every Coding Agent** · entrant **NiceFarm** (solo) · submission deadline 2027-01-17 09:30 PT (2027-01-18 02:30 KST)

## Submission fields

| Field | Value |
| --- | --- |
| Project name | **TeamBrain — One Memory, Every Coding Agent** |
| Challenge / theme | 01 · One Memory, Every Coding Agent (Coding agents and ADLC) |
| Demo video (≤ 5 min) | **Recorded (3:46.94, 1920×1080, 25 fps, H.264+AAC, English narration + captions) — YouTube upload pending**; upload title/description/tags/chapters are in `09_유튜브_업로드_문안_EN.md` alongside the deliverables · **[paste YouTube link here]** |
| GitHub repository (public) | https://github.com/DreamersDreaming/nicefarm-settlement-calculator/tree/main/contextcon-mvp |
| Live demo (static) | https://dreamersdreaming.github.io/nicefarm-settlement-calculator/contextcon-mvp/ |
| Documentation | `README.md`, `docs/ARCHITECTURE.md`, `docs/MEKO_USAGE.md`, `docs/BENCHMARK.md`, `docs/JUDGE_GUIDE.md` |
| Live Meko datapack | `teambrain-orders-api` · `4bbd4d8c-7f09-46ee-9902-4150688185a7` (evidence: `benchmark/meko_datapack_evidence.json`) |

## Short description (for the submission form)

TeamBrain gives every coding agent on a project the same memory. Project standards, ADRs and the decisions an agent makes in a session live in one **Meko datapack**; Claude Code and Codex both connect to it. In the demo, `claude_code` decides in a design-review session that order cancellation is a soft state change (ADR-006) and saves it with `memory_add`; on the next ticket, `codex` calls `context_search`, gets ADR-006 plus the six team rules, and writes code that follows them — reviewed by a review agent against the same memory, with the report saved as a Meko artifact. A deterministic checker (R1–R6) scores the same four tickets with and without the Meko context (21 → 0 violations in the recorded run) and the whole loop is a stdlib-only Python CLI anyone can re-run with a free Meko key.

## How it uses Meko (judging criterion 1 — 30%)

| Meko capability | Use in TeamBrain |
| --- | --- |
| **Datapack** | `teambrain-orders-api` — one governed workspace per project |
| **Knowledge base** | `STANDARDS.md` + ADR-001…005 uploaded via `knowledgebase_upload_document` (S3 POST policy → polled to `COMPLETED`), searched via `context_search` / `knowledgebase_search` |
| **Memory** | rule and ADR memories plus session decisions (`memory_add`); **ADR-006 written by `claude_code:orders-api` is recalled by `codex:orders-api`** (cross-agent). Meko also auto-extracted 4 memories from saved conversation turns |
| **Conversations** | every agent session stored with `conversation_create` / `conversation_add_message` (seeded, deduplicated) → trace tree in the portal |
| **Artifacts** | review reports stored with `artifact_put` |
| **Decision traces & tokens** | `track_token_usage` per model call; `context_search` returns `match_quality` and `token_savings` per query |
| **Postgres context** | Meko provisions YugabyteDB-backed context per datapack (SQL + vector + full-text) |
| **MCP** | one endpoint `https://mcp.mekodata.ai/mcp`, JSON-RPC `tools/call` over HTTP (SSE) — no vendor SDK, no vector DB, no RAG glue |

## Evidence in the repository

- `benchmark/meko_datapack_evidence.json` — datapack state read back from Meko Cloud: 6 documents `COMPLETED`, 16 memories (6 rule, 5 ADR, 1 decision, 4 auto-extracted), review artifacts.
- `benchmark/run_scripted/results.json` + `RESULTS.md` — 4 tickets × {baseline, with Meko}: per-task context items with real Meko scores, generated code, R1–R6 checker results, token numbers (labelled `llm: scripted`).
- `benchmark/run_scripted/*.py` — the exact code files scored by the checker.
- `index.html` — static demo built from the recorded data (`tools/build_demo.py`).

## Evaluation status — read before scoring

- **What ran for real:** the Meko Cloud datapack (creation, knowledge upload, memory seeding, ADR-006 learn-once, `context_search` for all four tickets by both agents, session turns, token traces, artifacts) and the deterministic checker.
- **What is scripted:** the coding agents' code replies in the recorded benchmark (`ScriptedLLM`: pre-written baseline vs compliant replies) because the Anthropic API key available at build time had no credit. The benchmark is therefore an end-to-end **pipeline/retrieval** demonstration, not a measurement of a model.
- **Live model run ready to execute:** `python3 -m teambrain bench --live` (Claude `claude-haiku-4-5-20251001`) runs the identical prompts, checker and datapack and writes `benchmark/run_live/` in the same format when `ANTHROPIC_API_KEY` is funded.

## Submission checklist

| Required item | Status |
| --- | --- |
| 1. Demo video, under 5 minutes | ✅ Recorded: `ContextCon_TeamBrain_Demo_4min.mp4` (3:46.94) + thumbnail `ContextCon_TeamBrain_thumbnail.png` — ⏳ **YouTube upload pending** (user's Google account); paste the link above and in the HackerEarth form |
| 2. Public repository with setup instructions | ✅ https://github.com/DreamersDreaming/nicefarm-settlement-calculator/tree/main/contextcon-mvp (`README.md`, `docs/JUDGE_GUIDE.md`) |
| 3. (Optional) Docs — architecture, Meko usage, measured metrics | ✅ `docs/ARCHITECTURE.md`, `docs/MEKO_USAGE.md`, `docs/BENCHMARK.md`, `benchmark/run_scripted/RESULTS.md` |
| Honest label `llm: scripted` shown in the video and on the slides | ✅ title card, benchmark slides, links slide, thumbnail, and the recorded-run note |

## Reproduce

```bash
git clone https://github.com/DreamersDreaming/nicefarm-settlement-calculator.git
cd nicefarm-settlement-calculator/contextcon-mvp
python3 -m unittest discover -s tests       # 22 tests, offline
python3 -m teambrain --offline demo         # full lifecycle without any key
export MEKO_API_KEY=mko_tkn_...             # free: https://cloud.mekodata.ai → Settings → API Keys
python3 -m teambrain init && python3 -m teambrain learn-once
python3 -m teambrain recall "how is an order cancelled?"
```
