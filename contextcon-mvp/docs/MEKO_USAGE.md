# How TeamBrain uses Meko

Everything below was executed against **Meko Cloud** (datapack `teambrain-orders-api`, id `4bbd4d8c-7f09-46ee-9902-4150688185a7`). Credentials are never written here; the client reads `MEKO_API_KEY`.

## Endpoints

| Surface | URL | Used for |
| --- | --- | --- |
| MCP | `https://mcp.mekodata.ai/mcp` | JSON-RPC `tools/call` (stateless POST, response is `text/event-stream`) |
| REST | `https://api.mekodata.ai/api/v1` | `GET/POST /datapacks`, `GET /datapacks/{id}/knowledge-bases/documents`, `GET /datapacks/{id}/artifacts` (evidence) |

## Tool calls actually made

| Phase | Tool | Arguments (as sent) |
| --- | --- | --- |
| Create datapack | REST `POST /datapacks` | `{"name":"teambrain-orders-api","description":"TeamBrain — shared project memory for coding agents (ContextCon)"}` |
| Coordinator conversation | `conversation_create` | `datapack_id, agent_id="teambrain:coordinator", title, session_id="control:<datapack_id>"` |
| Codify (documents) | `knowledgebase_upload_document` → S3 multipart POST → `knowledgebase_document_status` | `filename, size, content_hash(sha256), content_head_base64(first 3072 bytes), conversation_id, datapack_id, agent_id` |
| Codify (rule memories) | `memory_add` × 11 | `text="TEAM RULE R1: …"` / `"TEAM ADR (ADR-001…): …"`, `metadata='{"kind":"standard","rule":"R1"}'` |
| Learn once | `conversation_create` + `memory_add` + `conversation_add_message` | `claude_code:orders-api` saves ADR-006; turn seeded `learn-once:ADR-006` |
| Recall (per ticket) | `context_search` | `query = "<ticket> Team standards, rules and architecture decisions that apply to this ticket"`, `limit=20`, `agent_id="codex:orders-api"` / `"claude_code:orders-api"` |
| Session record | `conversation_add_message` | `input="[T3] POST /orders/{order_id}/cancel …"`, `output=<code>`, `reasoning`, `seed="T3:codex:orders-api:meko"` |
| Token trace | `track_token_usage` | `name="LLM Response"`, `input_tokens`, `output_tokens`, `model` |
| Review artifact | `artifact_put` | `filename="review_meko_T3.md"`, `content_base64`, `content_type="text/markdown"` |
| Evidence read-back | `memory_get_all` (paged), `memory_search`, REST documents/artifacts | see `benchmark/meko_datapack_evidence.json` |

## What Meko returns that TeamBrain uses

`context_search` response (trimmed, from the recorded run):

```json
{
  "results": {
    "knowledge_base": [{"chunk_text": "Section: orders-api — Engineering Standards …", "rerank_score": 0.61}],
    "memory": [
      {"id": "030421cc-…", "memory": "The API specification includes a T3 endpoint …", "score": 0.77, "agent_id": "codex:orders-api"},
      {"id": "61a4ea15-…", "memory": "DECISION (ADR-006, made in the claude_code design session): Cancelling an order is a soft state change, never a DELETE …", "score": 0.58, "agent_id": "claude_code:orders-api"}
    ],
    "conversation": {"hits": [], "thread": []}
  },
  "token_savings": {"total_tokens": 1000, "knowledge_base": {"tokens_sent": 1000, "tokens_saved": 0},
                    "memory": {"tokens_sent": 3200, "tokens_saved": 0}, "conversation": {"tokens_sent": 1000, "tokens_saved": 0},
                    "tokens_saved": 6800},
  "match_quality": "high",
  "agent_hint": "Strong match: answer from these results."
}
```

- `memory` is **cross-agent**: the ADR-006 memory was written under `claude_code:orders-api` and is returned to `codex:orders-api` (Meko: `memory_search` is cross-agent, scoped by datapack + user).
- Meko **auto-extracted** additional memories from the saved conversation turns (4 in the recorded run, e.g. "The API specification includes a T3 endpoint…") — they show up in later `context_search` results.
- Knowledge-base results come from Meko's hybrid retrieval + rerank; with a relevance cut only the top 1–2 chunks of `STANDARDS.md` come back per ticket, which is why each rule is also stored as a memory (see `docs/ARCHITECTURE.md`, decision 1).

## The datapack after the recorded run

| Item | Count | Notes |
| --- | ---: | --- |
| Knowledge documents | 6 | `STANDARDS.md`, `ADR-001…005`, all `COMPLETED` |
| Memories | 16 | 6 rule, 5 ADR, 1 decision (ADR-006), 4 auto-extracted |
| Artifacts | 4+ | `review_meko_T1..T4.md` (plus demo reruns) |
| Conversations | per session | `design review — order cancellation`, `bench:baseline:T1…`, `bench:meko:T1…` |

Raw read-back: `benchmark/meko_datapack_evidence.json`.

## Free-tier notes

Meko Free gives one-time allowances (1,000 context searches, 10,000 memory adds, 10 datapacks…). The whole recorded run (seeding + 4 tickets × 2 conditions + demo) used roughly 60 context searches and ~60 memory adds — far inside the free tier. The verification scripts / evidence read-back are part of building the project, not its runtime.
