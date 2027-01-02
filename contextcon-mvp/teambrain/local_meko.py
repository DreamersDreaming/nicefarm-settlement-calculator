"""Offline stand-in for :class:`teambrain.meko.MekoClient`.

The live product talks to Meko Cloud.  Unit tests and the zero-setup demo need
something that behaves the same without a network or an API key, so this
adapter keeps the same method names and payload shapes with a tiny in-process
store and a lexical (token overlap) scorer in place of Meko's hybrid retrieval.

It is **not** a Meko replacement: benchmark numbers published for TeamBrain
are produced against Meko Cloud and say so; results from this adapter are
labelled ``"engine": "local-offline"``.
"""

from __future__ import annotations

import hashlib
import json
import re
import uuid

_TOKEN = re.compile(r"[a-z0-9]+")
_STOP = {"the", "a", "an", "and", "or", "of", "to", "in", "on", "for", "with", "is", "are", "be", "must"}


def _tokens(text: str) -> set[str]:
    return {t for t in _TOKEN.findall(text.lower()) if t not in _STOP and len(t) > 1}


def _score(query: str, text: str) -> float:
    q, t = _tokens(query), _tokens(text)
    if not q or not t:
        return 0.0
    return len(q & t) / (len(q) ** 0.5 * len(t) ** 0.5)


class LocalMeko:
    """Same method surface as MekoClient, backed by an in-memory dict."""

    engine = "local-offline"

    def __init__(self):
        self.datapacks: dict[str, dict] = {}
        self.conversations: dict[str, dict] = {}
        self.memories: list[dict] = []
        self.documents: list[dict] = []
        self.artifacts: list[dict] = []
        self.token_usage: list[dict] = []

    # datapacks
    def list_datapacks(self):
        return [{"datapack_name": d["name"], "datapack_id": d["datapack_id"]} for d in self.datapacks.values()]

    def create_datapack(self, name: str, description: str = "") -> dict:
        for d in self.datapacks.values():
            if d["name"] == name:
                raise RuntimeError(f"datapack {name} already exists")
        dpid = str(uuid.uuid4())
        self.datapacks[dpid] = {"datapack_id": dpid, "name": name, "description": description}
        return {"datapack_id": dpid, "name": name}

    def ensure_datapack(self, name: str, description: str = "") -> str:
        for d in self.datapacks.values():
            if d["name"] == name:
                return d["datapack_id"]
        return self.create_datapack(name, description)["datapack_id"]

    # conversations
    def conversation_create(self, datapack_id, agent_id, title, session_id="") -> str:
        if session_id:
            for c in self.conversations.values():
                if c["session_id"] == session_id and c["agent_id"] == agent_id:
                    return c["id"]
        cid = uuid.uuid4().hex
        self.conversations[cid] = {
            "id": cid,
            "datapack_id": datapack_id,
            "agent_id": agent_id,
            "title": title,
            "session_id": session_id,
            "messages": [],
        }
        return cid

    def conversation_add_message(
        self, datapack_id, conversation_id, agent_id, input_text, output_text,
        reasoning="", seed="", plan=None,
    ) -> dict:
        conv = self.conversations[conversation_id]
        mid = hashlib.sha1((seed or uuid.uuid4().hex).encode()).hexdigest()
        if any(m["id"] == mid for m in conv["messages"]):
            return {"id": mid, "deduplicated": True}
        conv["messages"].append(
            {"id": mid, "input": input_text, "output": output_text, "reasoning": reasoning, "agent_id": agent_id}
        )
        return {"id": mid}

    # memory
    def memory_add(self, datapack_id, conversation_id, agent_id, text, metadata=None) -> dict:
        memory_id = str(uuid.uuid4())
        self.memories.append(
            {
                "id": memory_id,
                "datapack_id": datapack_id,
                "agent_id": agent_id,
                "memory": text,
                "metadata": metadata or {},
                "run_id": conversation_id,
            }
        )
        return {"results": [{"id": memory_id, "memory": text, "event": "ADD"}]}

    def memory_search(self, datapack_id, conversation_id, agent_id, query, limit=5) -> dict:
        rows = [m for m in self.memories if m["datapack_id"] == datapack_id]
        scored = sorted(((_score(query, m["memory"]), m) for m in rows), key=lambda x: -x[0])
        results = [
            {**m, "score": round(s, 4)} for s, m in scored if s > 0
        ][:limit]
        return {"results": results}

    def knowledgebase_search(self, datapack_id, conversation_id, agent_id, query, limit=5) -> dict:
        rows = [d for d in self.documents if d["datapack_id"] == datapack_id]
        scored = sorted(((_score(query, d["text"]), d) for d in rows), key=lambda x: -x[0])
        results = [
            {"id": d["id"], "chunk_text": d["text"], "document_name": d["filename"], "score": round(s, 4)}
            for s, d in scored
            if s > 0
        ][:limit]
        return {"results": results, "count": len(results)}

    def context_search(self, datapack_id, conversation_id, agent_id, query, limit=5) -> dict:
        mem = self.memory_search(datapack_id, conversation_id, agent_id, query, limit)["results"]
        kb = self.knowledgebase_search(datapack_id, conversation_id, agent_id, query, limit)["results"]
        total = sum(len(d["text"]) for d in self.documents if d["datapack_id"] == datapack_id) // 4
        sent = sum(len(r.get("memory") or r.get("chunk_text") or "") for r in mem + kb) // 4
        return {
            "results": {"knowledge_base": kb, "memory": mem, "conversation": {"hits": [], "thread": []}},
            "token_savings": {"total_tokens": total, "tokens_sent": sent, "tokens_saved": max(total - sent, 0)},
            "match_quality": "high" if (mem or kb) else "none",
        }

    # knowledge upload
    def knowledgebase_upload_document(
        self, datapack_id, conversation_id, agent_id, filename, content: bytes,
        poll=True, poll_seconds=30,
    ) -> dict:
        text = content.decode("utf-8")
        digest = hashlib.sha256(content).hexdigest()
        if any(d["datapack_id"] == datapack_id and d["sha256"] == digest for d in self.documents):
            return {"filename": filename, "state": "already_uploaded", "key": digest}
        self.documents.append(
            {"id": str(uuid.uuid4()), "datapack_id": datapack_id, "filename": filename,
             "text": text, "sha256": digest}
        )
        return {"filename": filename, "state": "completed", "key": digest}

    # artifacts & tokens
    def artifact_put(self, datapack_id, conversation_id, agent_id, filename, content: bytes,
                     content_type="text/markdown") -> dict:
        digest = hashlib.sha256(content).hexdigest()
        self.artifacts.append({"artifact_id": str(uuid.uuid4()), "content_hash": digest, "filename": filename,
                               "datapack_id": datapack_id, "size_bytes": len(content), "content": content})
        return {"artifact_id": self.artifacts[-1]["artifact_id"], "content_hash": digest, "filename": filename,
                "size_bytes": len(content)}

    def track_token_usage(self, datapack_id, conversation_id, name, input_tokens, output_tokens,
                          model="", message_id="") -> dict:
        self.token_usage.append({"conversation_id": conversation_id, "name": name, "input_tokens": input_tokens,
                                 "output_tokens": output_tokens, "model": model})
        return {"ok": True}

    def memory_promote(self, datapack_id, conversation_id, memory_ids) -> dict:
        return {"promoted": len(memory_ids)}

    def memory_get_all(self, datapack_id, conversation_id, page=1, page_size=100) -> dict:
        rows = [
            {"id": m["id"], "data": m["memory"], "agent_id": m["agent_id"], "metadata": m["metadata"]}
            for m in self.memories
            if m["datapack_id"] == datapack_id
        ]
        start = (page - 1) * page_size
        return {"memories": rows[start:start + page_size], "total_pages": max(1, (len(rows) + page_size - 1) // page_size),
                "total": len(rows)}

    def memory_delete_by_id(self, datapack_id, conversation_id, memory_id) -> dict:
        self.memories = [m for m in self.memories if m["id"] != memory_id]
        return {"deleted": True}

    # convenience
    def dump(self) -> str:
        return json.dumps({"memories": self.memories, "documents": [d["filename"] for d in self.documents]}, ensure_ascii=False)
