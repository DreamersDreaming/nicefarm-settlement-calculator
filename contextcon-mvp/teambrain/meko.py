"""Meko Cloud client (MCP over HTTP + the small REST surface TeamBrain needs).

Everything here is standard library only.  Two Meko surfaces are used:

* MCP server, ``https://mcp.mekodata.ai/mcp`` — JSON-RPC 2.0 ``tools/call`` for
  conversations, memories, knowledge search, knowledge upload and artifacts.
  The server answers with ``text/event-stream`` (SSE); each response is parsed
  back into the tool's JSON payload.
* REST API, ``https://api.mekodata.ai/api/v1`` — only ``GET/POST /datapacks``
  (the tools that stay on the MCP server do the rest).

Auth: a Meko personal access token (``mko_tkn_...``) from
Settings > API Keys, passed as ``MEKO_API_KEY``.  Never commit it.
"""

from __future__ import annotations

import base64
import hashlib
import json
import os
import time
import urllib.error
import urllib.request
import uuid

DEFAULT_MCP_URL = "https://mcp.mekodata.ai/mcp"
DEFAULT_API_BASE = "https://api.mekodata.ai/api/v1"
USER_AGENT = "NiceFarm-TeamBrain/1.0 (ContextCon)"


class MekoError(RuntimeError):
    """Raised when Meko answers with an error or an unusable payload."""


def _parse_sse(body: str):
    """Return the JSON-RPC message(s) in an SSE or plain-JSON body."""
    messages = []
    for line in body.splitlines():
        if line.startswith("data:"):
            chunk = line[5:].strip()
            if chunk:
                messages.append(json.loads(chunk))
    if not messages and body.strip():
        messages.append(json.loads(body))
    return messages


def _multipart(fields: dict, filename: str, content: bytes, content_type: str):
    boundary = "----teambrain" + uuid.uuid4().hex
    parts = []
    for key, value in fields.items():  # order matters for the S3 POST policy
        parts.append(
            (
                f"--{boundary}\r\n"
                f'Content-Disposition: form-data; name="{key}"\r\n\r\n'
                f"{value}\r\n"
            ).encode()
        )
    parts.append(
        (
            f"--{boundary}\r\n"
            f'Content-Disposition: form-data; name="file"; filename="{filename}"\r\n'
            f"Content-Type: {content_type}\r\n\r\n"
        ).encode()
        + content
        + b"\r\n"
    )
    parts.append(f"--{boundary}--\r\n".encode())
    return b"".join(parts), f"multipart/form-data; boundary={boundary}"


class MekoClient:
    """Thin, typed wrapper over the Meko MCP tools TeamBrain uses."""

    def __init__(
        self,
        api_key: str | None = None,
        mcp_url: str = DEFAULT_MCP_URL,
        api_base: str = DEFAULT_API_BASE,
        timeout: int = 120,
    ):
        self.api_key = api_key or os.environ.get("MEKO_API_KEY", "")
        if not self.api_key:
            raise MekoError(
                "MEKO_API_KEY is not set. Create a free key at "
                "https://cloud.mekodata.ai (Settings > API Keys) and export it."
            )
        self.mcp_url = mcp_url
        self.api_base = api_base
        self.timeout = timeout
        self._rpc_id = 0

    # ------------------------------------------------------------------ transport
    def _mcp(self, tool: str, arguments: dict) -> dict:
        """Call one Meko MCP tool and return its parsed JSON payload."""
        self._rpc_id += 1
        payload = {
            "jsonrpc": "2.0",
            "id": self._rpc_id,
            "method": "tools/call",
            "params": {"name": tool, "arguments": arguments},
        }
        req = urllib.request.Request(
            self.mcp_url,
            data=json.dumps(payload).encode(),
            method="POST",
            headers={
                "Authorization": "Bearer " + self.api_key,
                "User-Agent": USER_AGENT,
                "Content-Type": "application/json",
                "Accept": "application/json, text/event-stream",
            },
        )
        try:
            with urllib.request.urlopen(req, timeout=self.timeout) as resp:
                body = resp.read().decode()
        except urllib.error.HTTPError as exc:  # pragma: no cover - network path
            detail = exc.read().decode(errors="replace")[:500]
            raise MekoError(f"MCP {tool} failed with HTTP {exc.code}: {detail}") from exc
        except urllib.error.URLError as exc:  # pragma: no cover - network path
            raise MekoError(f"MCP {tool} unreachable: {exc.reason}") from exc

        messages = _parse_sse(body)
        if not messages:
            raise MekoError(f"MCP {tool}: empty response")
        message = messages[0]
        if "error" in message:
            raise MekoError(f"MCP {tool}: {message['error']}")
        result = message.get("result", {})
        if result.get("isError"):
            text = "".join(c.get("text", "") for c in result.get("content", []))
            raise MekoError(f"MCP {tool} returned an error: {text[:400]}")
        content = result.get("content", [])
        if content and content[0].get("type") == "text":
            text = content[0].get("text", "")
            try:
                return json.loads(text)
            except json.JSONDecodeError:
                return {"text": text}
        return result

    def _rest(self, method: str, path: str, body: dict | None = None) -> dict:
        data = json.dumps(body).encode() if body is not None else None
        req = urllib.request.Request(
            self.api_base + path,
            data=data,
            method=method,
            headers={
                "Authorization": "Bearer " + self.api_key,
                "User-Agent": USER_AGENT,
                "Content-Type": "application/json",
            },
        )
        try:
            with urllib.request.urlopen(req, timeout=self.timeout) as resp:
                return json.loads(resp.read().decode() or "{}")
        except urllib.error.HTTPError as exc:  # pragma: no cover - network path
            detail = exc.read().decode(errors="replace")[:500]
            raise MekoError(f"REST {method} {path} failed with HTTP {exc.code}: {detail}") from exc
        except urllib.error.URLError as exc:  # pragma: no cover - network path
            raise MekoError(f"REST {method} {path} unreachable: {exc.reason}") from exc

    # ------------------------------------------------------------------ datapacks
    def list_datapacks(self) -> list[dict]:
        payload = self._rest("GET", "/datapacks")
        return payload.get("data") or []

    def create_datapack(self, name: str, description: str = "") -> dict:
        payload = self._rest("POST", "/datapacks", {"name": name, "description": description})
        return payload.get("data") or {}

    def ensure_datapack(self, name: str, description: str = "") -> str:
        """Return the datapack id for *name*, creating the datapack when absent."""
        for row in self.list_datapacks():
            if row.get("datapack_name") == name:
                return row["datapack_id"]
        created = self.create_datapack(name, description)
        return created["datapack_id"]

    # ------------------------------------------------------------------ conversations
    def conversation_create(
        self, datapack_id: str, agent_id: str, title: str, session_id: str = ""
    ) -> str:
        args = {
            "datapack_id": datapack_id,
            "agent_id": agent_id,
            "title": title,
            "session_id": session_id,
        }
        res = self._mcp("conversation_create", args)
        conversation_id = res.get("id") or res.get("conversation_id")
        if not conversation_id:
            raise MekoError(f"conversation_create returned no id: {res}")
        return conversation_id

    def conversation_add_message(
        self,
        datapack_id: str,
        conversation_id: str,
        agent_id: str,
        input_text: str,
        output_text: str,
        reasoning: str = "",
        seed: str = "",
        plan: list[str] | None = None,
    ) -> dict:
        args = {
            "datapack_id": datapack_id,
            "conversation_id": conversation_id,
            "agent_id": agent_id,
            "input": input_text,
            "output": output_text,
            "reasoning": reasoning,
        }
        if seed:
            args["seed"] = seed
        if plan:
            args["plan"] = plan
        return self._mcp("conversation_add_message", args)

    # ------------------------------------------------------------------ memory
    def memory_add(
        self,
        datapack_id: str,
        conversation_id: str,
        agent_id: str,
        text: str,
        metadata: dict | None = None,
    ) -> dict:
        args = {
            "datapack_id": datapack_id,
            "conversation_id": conversation_id,
            "agent_id": agent_id,
            "text": text,
        }
        if metadata:
            args["metadata"] = json.dumps(metadata)
        return self._mcp("memory_add", args)

    def memory_search(
        self, datapack_id: str, conversation_id: str, agent_id: str, query: str, limit: int = 5
    ) -> dict:
        return self._mcp(
            "memory_search",
            {
                "datapack_id": datapack_id,
                "conversation_id": conversation_id,
                "agent_id": agent_id,
                "query": query,
                "limit": limit,
            },
        )

    def context_search(
        self,
        datapack_id: str,
        conversation_id: str,
        agent_id: str,
        query: str,
        limit: int = 5,
    ) -> dict:
        return self._mcp(
            "context_search",
            {
                "datapack_id": datapack_id,
                "conversation_id": conversation_id,
                "agent_id": agent_id,
                "query": query,
                "limit": limit,
            },
        )

    def knowledgebase_search(
        self, datapack_id: str, conversation_id: str, agent_id: str, query: str, limit: int = 5
    ) -> dict:
        return self._mcp(
            "knowledgebase_search",
            {
                "datapack_id": datapack_id,
                "conversation_id": conversation_id,
                "agent_id": agent_id,
                "query": query,
                "limit": limit,
            },
        )

    # ------------------------------------------------------------------ knowledge upload
    def knowledgebase_upload_document(
        self,
        datapack_id: str,
        conversation_id: str,
        agent_id: str,
        filename: str,
        content: bytes,
        poll: bool = True,
        poll_seconds: int = 30,
    ) -> dict:
        """Upload one text document to the datapack knowledge base and wait for indexing."""
        digest = hashlib.sha256(content).hexdigest()
        res = self._mcp(
            "knowledgebase_upload_document",
            {
                "datapack_id": datapack_id,
                "conversation_id": conversation_id,
                "agent_id": agent_id,
                "filename": filename,
                "size": len(content),
                "content_hash": digest,
                "content_head_base64": base64.b64encode(content[:3072]).decode(),
            },
        )
        if res.get("already_uploaded"):
            return {"filename": filename, "state": "already_uploaded", "key": res.get("key", "")}
        url, fields = res.get("url"), res.get("fields") or {}
        key = res.get("key") or fields.get("key", "")
        if not url:
            raise MekoError(f"knowledgebase_upload_document returned no upload url: {res}")
        body, content_type = _multipart(fields, filename, content, "text/plain")
        req = urllib.request.Request(
            url, data=body, method="POST", headers={"Content-Type": content_type, "User-Agent": USER_AGENT}
        )
        try:
            with urllib.request.urlopen(req, timeout=self.timeout) as resp:
                resp.read()
        except urllib.error.HTTPError as exc:  # pragma: no cover - network path
            detail = exc.read().decode(errors="replace")[:500]
            raise MekoError(f"S3 upload for {filename} failed with HTTP {exc.code}: {detail}") from exc

        result = {"filename": filename, "key": key, "state": "uploaded"}
        if poll:
            state = self._wait_for_document(datapack_id, conversation_id, key, poll_seconds)
            result["state"] = state
        return result

    def _wait_for_document(
        self, datapack_id: str, conversation_id: str, document_key: str, max_wait: int
    ) -> str:
        deadline = time.time() + max_wait
        state = "uploaded"
        while time.time() < deadline:
            status = self._mcp(
                "knowledgebase_document_status",
                {
                    "datapack_id": datapack_id,
                    "conversation_id": conversation_id,
                    "document_key": document_key,
                },
            )
            state = status.get("state") or status.get("status") or state
            if state in {"completed", "indexed", "ready", "failed", "error"}:
                return state
            time.sleep(3)
        return state

    # ------------------------------------------------------------------ artifacts & tokens
    def artifact_put(
        self,
        datapack_id: str,
        conversation_id: str,
        agent_id: str,
        filename: str,
        content: bytes,
        content_type: str = "text/markdown",
    ) -> dict:
        return self._mcp(
            "artifact_put",
            {
                "datapack_id": datapack_id,
                "conversation_id": conversation_id,
                "agent_id": agent_id,
                "filename": filename,
                "content_base64": base64.b64encode(content).decode(),
                "content_type": content_type,
            },
        )

    def track_token_usage(
        self,
        datapack_id: str,
        conversation_id: str,
        name: str,
        input_tokens: int,
        output_tokens: int,
        model: str = "",
        message_id: str = "",
    ) -> dict:
        args = {
            "datapack_id": datapack_id,
            "conversation_id": conversation_id,
            "name": name,
            "input_tokens": input_tokens,
            "output_tokens": output_tokens,
            "total_tokens": input_tokens + output_tokens,
        }
        if model:
            args["model"] = model
        if message_id:
            args["message_id"] = message_id
        return self._mcp("track_token_usage", args)

    def memory_promote(self, datapack_id: str, conversation_id: str, memory_ids: list[str]) -> dict:
        return self._mcp(
            "memory_promote",
            {
                "datapack_id": datapack_id,
                "conversation_id": conversation_id,
                "memory_ids": memory_ids,
            },
        )

    def memory_get_all(self, datapack_id: str, conversation_id: str, page: int = 1, page_size: int = 100) -> dict:
        return self._mcp(
            "memory_get_all",
            {
                "datapack_id": datapack_id,
                "conversation_id": conversation_id,
                "page": page,
                "page_size": page_size,
            },
        )

    def memory_delete_by_id(self, datapack_id: str, conversation_id: str, memory_id: str) -> dict:
        return self._mcp(
            "memory_delete_by_id",
            {"datapack_id": datapack_id, "conversation_id": conversation_id, "memory_id": memory_id},
        )
