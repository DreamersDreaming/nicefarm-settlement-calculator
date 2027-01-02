"""ProjectMemory — the TeamBrain view of one Meko datapack.

A datapack is the governed context store of the project (see Meko docs,
"Datapacks").  TeamBrain puts three kinds of context in it:

* **Knowledge base** — the written standards: STANDARDS.md and the ADRs.
* **Memory** — decisions an agent made *in a session* (``memory_add``), so a
  different agent picks them up without being told again.
* **Conversations / artifacts / token traces** — what each agent was asked,
  what it produced, and what it cost (``conversation_add_message``,
  ``artifact_put``, ``track_token_usage``).
"""

from __future__ import annotations

import os
import pathlib

CONTEXT_HEADER = """## Team context retrieved from Meko (project datapack)

The items below were retrieved with Meko `context_search` for this ticket.
They are the team's standards and decisions: follow them, and cite the rule
ids you applied in a `# rules: R1, R3, ...` comment at the top of the file.
"""


class ProjectMemory:
    def __init__(self, client, datapack_id: str, control_conversation_id: str, agent_id: str = "teambrain:coordinator"):
        self.client = client
        self.datapack_id = datapack_id
        self.control_conversation_id = control_conversation_id
        self.agent_id = agent_id
        self._sessions: dict[str, str] = {}

    # ------------------------------------------------------------------ lifecycle
    @classmethod
    def open(cls, client, name: str, description: str = "") -> "ProjectMemory":
        datapack_id = client.ensure_datapack(name, description)
        control = client.conversation_create(
            datapack_id=datapack_id,
            agent_id="teambrain:coordinator",
            title="TeamBrain coordinator",
            session_id=f"control:{datapack_id}",
        )
        return cls(client, datapack_id, control)

    def session(self, agent_id: str, title: str, session_id: str = "") -> str:
        """Return the conversation id for this agent's session (created once)."""
        key = f"{agent_id}|{session_id or title}"
        if key not in self._sessions:
            self._sessions[key] = self.client.conversation_create(
                datapack_id=self.datapack_id, agent_id=agent_id, title=title, session_id=session_id or key
            )
        return self._sessions[key]

    # ------------------------------------------------------------------ knowledge
    def upload_knowledge(self, path: str, conversation_id: str | None = None, agent_id: str = "teambrain:coordinator") -> dict:
        p = pathlib.Path(path)
        return self.client.knowledgebase_upload_document(
            self.datapack_id,
            conversation_id or self.control_conversation_id,
            agent_id,
            p.name,
            p.read_bytes(),
        )

    def seed_curriculum(self, project_dir: str) -> list[dict]:
        """Codify the project: upload STANDARDS.md + ADRs to the knowledge base and
        record each rule / ADR as a durable memory so every connected agent's
        `context_search` returns the full rulebook, not just one semantic slice."""
        project = pathlib.Path(project_dir)
        files = [project / "STANDARDS.md"] + sorted((project / "adr").glob("*.md"))
        results = [self.upload_knowledge(str(f)) for f in files if f.exists()]
        self.seed_memories(project_dir)
        return results

    def seed_memories(self, project_dir: str) -> int:
        """Add one memory per rule / ADR (idempotent: skipped when already present)."""
        import re

        project = pathlib.Path(project_dir)
        entries: list[tuple[str, dict]] = []
        standards = project / "STANDARDS.md"
        if standards.exists():
            text = standards.read_text(encoding="utf-8")
            for m in re.finditer(r"\*\*(R\d) — (.+?)\*\*\s*(.+?)(?=\n\n\*\*R\d|\Z)", text, re.S):
                rule, title, body = m.group(1), m.group(2).strip(), " ".join(m.group(3).split())
                entries.append((f"TEAM RULE {rule}: {title}. {body}", {"kind": "standard", "rule": rule}))
        for adr in sorted((project / "adr").glob("*.md")):
            body = " ".join(adr.read_text(encoding="utf-8").split())
            entries.append((f"TEAM ADR ({adr.stem}): {body}", {"kind": "adr", "adr": adr.stem.split("-")[0] + "-" + adr.stem.split("-")[1]}))
        added = 0
        existing_texts = self._all_memory_texts()
        for text, metadata in entries:
            prefix = text[:28]
            if any(prefix in t for t in existing_texts):
                continue
            self.remember(text, self.agent_id, self.control_conversation_id, metadata)
            added += 1
        return added

    def _all_memory_texts(self) -> list[str]:
        """Every memory text in the datapack (paged), used to keep seeding idempotent."""
        texts: list[str] = []
        page = 1
        while True:
            res = self.client.memory_get_all(self.datapack_id, self.control_conversation_id, page=page, page_size=100)
            rows = res.get("memories") or res.get("results") or []
            for row in rows:
                texts.append(row.get("data") or row.get("memory") or "")
            total_pages = res.get("total_pages") or 1
            if page >= total_pages or not rows:
                break
            page += 1
        return texts

    # ------------------------------------------------------------------ memory
    def remember(self, text: str, agent_id: str, conversation_id: str, metadata: dict | None = None) -> dict:
        return self.client.memory_add(self.datapack_id, conversation_id, agent_id, text, metadata)

    def recall(self, query: str, agent_id: str, conversation_id: str, limit: int = 12) -> dict:
        result = self.client.context_search(self.datapack_id, conversation_id, agent_id, query, limit)
        return result

    def knowledgebase_search(self, query: str, agent_id: str, conversation_id: str, limit: int = 6) -> dict:
        return self.client.knowledgebase_search(self.datapack_id, conversation_id, agent_id, query, limit)

    def record_turn(self, conversation_id: str, agent_id: str, input_text: str, output_text: str, reasoning: str = "", seed: str = "") -> dict:
        return self.client.conversation_add_message(
            self.datapack_id, conversation_id, agent_id, input_text, output_text, reasoning=reasoning, seed=seed
        )

    def save_artifact(self, filename: str, content: str, conversation_id: str, agent_id: str, content_type: str = "text/markdown") -> dict:
        return self.client.artifact_put(
            self.datapack_id, conversation_id, agent_id, filename, content.encode("utf-8"), content_type
        )

    def trace_tokens(self, conversation_id: str, name: str, input_tokens: int, output_tokens: int, model: str = "") -> dict:
        return self.client.track_token_usage(
            self.datapack_id, conversation_id, name, input_tokens, output_tokens, model=model
        )

    # ------------------------------------------------------------------ context formatting
    @staticmethod
    def format_context(recall: dict, max_chars: int = 6000) -> str:
        """Turn a context_search payload into the prompt block given to an agent."""
        results = recall.get("results", recall)
        knowledge = results.get("knowledge_base", []) or []
        memories = results.get("memory", []) or []
        lines = [CONTEXT_HEADER]
        used = 0
        if memories:
            lines.append("### Decisions saved by other agents (Meko memory)")
            for item in memories:
                text = (item.get("memory") or item.get("text") or "").strip()
                if not text:
                    continue
                meta = item.get("metadata") or {}
                tag = meta.get("adr") or meta.get("kind") or "decision"
                line = f"- [{tag}] {text}"
                if used + len(line) > max_chars:
                    break
                used += len(line)
                lines.append(line)
        if knowledge:
            lines.append("### Project standards and ADRs (Meko knowledge base)")
            for item in knowledge:
                text = (item.get("chunk_text") or item.get("text") or "").strip()
                if not text:
                    continue
                name = item.get("document_name") or item.get("filename") or "doc"
                line = f"- ({name}) {text}"
                if used + len(line) > max_chars:
                    break
                used += len(line)
                lines.append(line)
        if len(lines) == 1:
            lines.append("(no matching team context was found)")
        return "\n".join(lines)

    @staticmethod
    def context_items(recall: dict) -> list[dict]:
        """Flat, serialisable list of retrieved items for reports and the demo."""
        results = recall.get("results", recall)
        items = []
        for m in results.get("memory", []) or []:
            items.append({"source": "memory", "id": m.get("id", ""), "score": m.get("score"),
                          "agent_id": m.get("agent_id", ""), "text": (m.get("memory") or "")[:400]})
        for k in results.get("knowledge_base", []) or []:
            items.append({"source": "knowledge_base", "id": k.get("id", ""),
                          "score": k.get("rerank_score") if k.get("rerank_score") is not None else (k.get("rank") if k.get("rank") is not None else k.get("score")),
                          "document": k.get("document_name", ""), "text": (k.get("chunk_text") or "")[:400]})
        return items
