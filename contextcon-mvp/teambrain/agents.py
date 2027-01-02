"""Coding agents and the review agent.

A coding agent here is an LLM with a prompt.  Its *only* difference between the
two benchmark conditions is the context block: the baseline agent gets the
ticket and the repo layout; the Meko agent gets the same plus the items Meko
`context_search` returned for the ticket (team standards, ADRs, decisions
saved by other agents in earlier sessions).
"""

from __future__ import annotations

import re

from .memory import ProjectMemory
from .standards import check_citations, check_source, claimed_rules

SYSTEM_PROMPT = (
    "You are a coding agent working in the `orders-api` FastAPI service (Python 3.12, FastAPI, "
    "Pydantic v2, PostgreSQL). Implement the ticket as a single Python module.\n"
    "Repo layout: app/main.py, app/routers/, app/services/, app/repo/. Tests use pytest.\n"
    "Reply with ONE ```python fenced code block and nothing else."
)

REPO_FACTS = (
    "Repository facts: PostgreSQL tables `orders(id, customer_id, status, total_cents, created_at, cancelled_at)` and "
    "`order_items(order_id, sku, quantity, unit_price_cents)`. A connection is available to request handlers as "
    "`conn` (FastAPI dependency `get_conn`). `request.state.trace_id` carries the request trace id."
)


def build_prompt(task: dict, context_block: str | None = None) -> str:
    parts = [f"# Ticket {task['id']}: {task['title']}", task["ticket"], REPO_FACTS]
    if context_block:
        parts.append(context_block)
        parts.append("Write the code now, following the team context above.")
    else:
        parts.append("Write the code now.")
    return "\n\n".join(parts)


def extract_code(text: str) -> str:
    """Pull the first ```python fenced block out of a model reply (or return the text)."""
    match = re.search(r"```(?:python|py)?\s*\n(.*?)```", text, re.S)
    return (match.group(1) if match else text).strip() + "\n"


class CodingAgent:
    """One named coding agent (e.g. ``claude_code`` or ``codex``) working in a session."""

    def __init__(self, name: str, agent_id: str, llm, memory: ProjectMemory | None = None):
        self.name = name
        self.agent_id = agent_id
        self.llm = llm
        self.memory = memory

    def implement(self, task: dict, conversation_id: str, use_memory: bool = True) -> dict:
        """Run one ticket.  Returns code, usage, retrieval evidence and checker result."""
        context_block, recall, items = None, None, []
        if use_memory and self.memory is not None:
            query = f"{task['ticket']} Team standards, rules and architecture decisions that apply to this ticket"
            recall = self.memory.recall(query, self.agent_id, conversation_id, limit=20)
            items = ProjectMemory.context_items(recall)
            context_block = ProjectMemory.format_context(recall)
        user_prompt = build_prompt(task, context_block)
        meta = {"task_id": task["id"], "has_context": bool(context_block)}
        try:
            reply = self.llm.complete(SYSTEM_PROMPT, user_prompt, meta=meta)
        except TypeError:  # a plain callable llm without meta
            reply = self.llm.complete(SYSTEM_PROMPT, user_prompt)
        code = extract_code(reply["text"])
        result = check_source(code)
        if self.memory is not None:
            self.memory.record_turn(
                conversation_id,
                self.agent_id,
                input_text=f"[{task['id']}] {task['title']}",
                output_text=code,
                reasoning="Implemented from ticket" + (" + Meko context" if context_block else " only"),
                seed=f"{task['id']}:{self.agent_id}:{'meko' if context_block else 'baseline'}",
            )
            self.memory.trace_tokens(
                conversation_id, "LLM Response", reply.get("input_tokens", 0), reply.get("output_tokens", 0),
                model=reply.get("model", ""),
            )
        return {
            "task_id": task["id"],
            "agent": self.name,
            "agent_id": self.agent_id,
            "conversation_id": conversation_id,
            "used_memory": bool(context_block),
            "context_items": items,
            "token_savings": (recall or {}).get("token_savings"),
            "match_quality": (recall or {}).get("match_quality"),
            "code": code,
            "claimed_rules": claimed_rules(code),
            "checker": result,
            "violations": len(result["violations"]),
            "input_tokens": reply.get("input_tokens", 0),
            "output_tokens": reply.get("output_tokens", 0),
            "latency_ms": reply.get("latency_ms", 0),
            "model": reply.get("model", ""),
        }


class ReviewAgent:
    """Checks generated code against the team standards and cites the sources it used."""

    def __init__(self, agent_id: str = "teambrain:review"):
        self.agent_id = agent_id

    def review(self, task: dict, run: dict) -> dict:
        code = run["code"]
        result = check_source(code)
        overclaimed = check_citations(code, result)
        notes = []
        if result["violations"]:
            for v in result["violations"]:
                notes.append(f"- ❌ **{v['rule']}** {v['title']} — {v['evidence']}")
        else:
            notes.append("- ✅ All six standards (R1–R6) hold.")
        if overclaimed:
            notes.append(f"- ⚠️ Agent claimed {', '.join(overclaimed)} but the code fails that rule.")
        sources = run.get("context_items") or []
        lines = [f"# Review — {task['id']} {task['title']}", "", f"Agent: `{run['agent_id']}` · reviewer: `{self.agent_id}`", ""]
        lines.append("## Checker result")
        lines.append(f"- violations: **{len(result['violations'])}** / {result['checked']} rules checked")
        lines += notes
        if sources:
            lines.append("")
            lines.append("## Meko sources consulted")
            for s in sources[:8]:
                label = s.get("document") or ("memory " + s["id"][:8])
                lines.append(f"- [{s['source']}] {label} (score {s.get('score')})")
        report = "\n".join(lines) + "\n"
        return {
            "report": report,
            "violations": result["violations"],
            "overclaimed": overclaimed,
            "passed": result["passed"],
        }
