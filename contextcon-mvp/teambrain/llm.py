"""LLM backends for the coding agents.

Two backends:

* :class:`AnthropicLLM` — live Claude Messages API over HTTPS (stdlib urllib).
  Reads the key from ``ANTHROPIC_API_KEY`` (never printed, never logged).
* :class:`ScriptedLLM` — deterministic canned replies for unit tests and the
  offline demo.  Results produced with it are reported as
  ``"llm": "scripted"`` and are never presented as model measurements.
"""

from __future__ import annotations

import json
import os
import time
import urllib.error
import urllib.request

ANTHROPIC_URL = "https://api.anthropic.com/v1/messages"
ANTHROPIC_VERSION = "2023-06-01"
DEFAULT_MODEL = "claude-haiku-4-5-20251001"


class LLMError(RuntimeError):
    pass


class AnthropicLLM:
    name = "anthropic"

    def __init__(self, model: str = DEFAULT_MODEL, api_key: str | None = None, max_tokens: int = 1600):
        self.model = model
        self.api_key = api_key or os.environ.get("ANTHROPIC_API_KEY", "")
        if not self.api_key:
            raise LLMError("ANTHROPIC_API_KEY is not set")
        self.max_tokens = max_tokens

    def complete(self, system: str, user: str) -> dict:
        body = {
            "model": self.model,
            "max_tokens": self.max_tokens,
            "system": system,
            "messages": [{"role": "user", "content": user}],
        }
        req = urllib.request.Request(
            ANTHROPIC_URL,
            data=json.dumps(body).encode(),
            method="POST",
            headers={
                "x-api-key": self.api_key,
                "anthropic-version": ANTHROPIC_VERSION,
                "content-type": "application/json",
            },
        )
        started = time.time()
        try:
            with urllib.request.urlopen(req, timeout=120) as resp:
                payload = json.loads(resp.read().decode())
        except urllib.error.HTTPError as exc:  # pragma: no cover - network path
            detail = exc.read().decode(errors="replace")[:400]
            raise LLMError(f"Anthropic API HTTP {exc.code}: {detail}") from exc
        except urllib.error.URLError as exc:  # pragma: no cover - network path
            raise LLMError(f"Anthropic API unreachable: {exc.reason}") from exc
        text = "".join(block.get("text", "") for block in payload.get("content", []))
        usage = payload.get("usage", {})
        return {
            "text": text,
            "input_tokens": int(usage.get("input_tokens", 0)),
            "output_tokens": int(usage.get("output_tokens", 0)),
            "model": payload.get("model", self.model),
            "latency_ms": int((time.time() - started) * 1000),
            "stop_reason": payload.get("stop_reason", ""),
        }


class ScriptedLLM:
    """Deterministic replies keyed by (task id, has_meko_context)."""

    name = "scripted"
    model = "scripted"

    def __init__(self, table: dict):
        self.table = table

    def complete(self, system: str, user: str, meta: dict | None = None) -> dict:
        meta = meta or {}
        key = (meta.get("task_id", ""), bool(meta.get("has_context", False)))
        text = self.table.get(key, self.table.get((meta.get("task_id", ""), False), "# no scripted reply\n"))
        return {
            "text": text,
            "input_tokens": len(user) // 4 + len(system) // 4,
            "output_tokens": len(text) // 4,
            "model": "scripted",
            "latency_ms": 1,
            "stop_reason": "end_turn",
        }
