"""Before / after benchmark: the same tickets with and without Meko context."""

from __future__ import annotations

import json
import pathlib
import time

from .agents import CodingAgent, ReviewAgent
from .memory import ProjectMemory


def load_tasks(path: str | pathlib.Path) -> list[dict]:
    return json.loads(pathlib.Path(path).read_text(encoding="utf-8"))["tasks"]


def summarize(runs: list[dict]) -> dict:
    summary = {}
    for condition in ("baseline", "meko"):
        rows = [r for r in runs if r["condition"] == condition]
        if not rows:
            continue
        summary[condition] = {
            "tasks": len(rows),
            "violations_total": sum(r["violations"] for r in rows),
            "violations_per_task": round(sum(r["violations"] for r in rows) / len(rows), 2),
            "tasks_with_zero_violations": sum(1 for r in rows if r["violations"] == 0),
            "overclaimed_citations": sum(len(r.get("overclaimed") or []) for r in rows),
            "input_tokens_total": sum(r["input_tokens"] for r in rows),
            "output_tokens_total": sum(r["output_tokens"] for r in rows),
            "tokens_per_task": round(sum(r["input_tokens"] + r["output_tokens"] for r in rows) / len(rows)),
            "avg_latency_ms": round(sum(r["latency_ms"] for r in rows) / len(rows)),
        }
    if "meko" in summary:
        savings = [r["token_savings"] for r in runs if r["condition"] == "meko" and r.get("token_savings")]
        if savings:
            def sent(s):
                if s.get("tokens_sent") is not None:
                    return s["tokens_sent"]
                return sum(v.get("tokens_sent", 0) for v in s.values() if isinstance(v, dict))
            summary["meko"]["context_tokens_sent_avg"] = round(sum(sent(s) for s in savings) / len(savings))
            summary["meko"]["datapack_tokens_in_scope_avg"] = round(sum(s.get("total_tokens", 0) for s in savings) / len(savings))
            summary["meko"]["tokens_saved_reported_sum"] = sum(s.get("tokens_saved", 0) for s in savings)
    return summary


def render_results_md(results: dict) -> str:
    s = results["summary"]
    scripted = results.get("llm") == "scripted"
    lines = [
        "# TeamBrain benchmark results",
        "",
        f"- engine: **{results['engine']}** · llm: **{results['llm']}** · model: `{results['model']}`",
        f"- run at: {results['run_at']} · tasks: {len(results['tasks'])} · condition pairs: {results['summary'].get('baseline', {}).get('tasks', 0)}",
    ]
    if scripted:
        lines += [
            "",
            "> **Note — scripted backend.** These runs use the deterministic `ScriptedLLM` replies (no model call). They prove the",
            "> Meko retrieval, the datapack writes and the checker end to end; they are **not** a measurement of a language model.",
            "> Token columns are character-based estimates. Run `python -m teambrain bench --live` with a funded `ANTHROPIC_API_KEY`",
            "> for real model numbers.",
        ]
    lines += [
        "",
        "| Metric | Baseline (no Meko) | With Meko |",
        "| --- | ---: | ---: |",
    ]
    b, m = s.get("baseline", {}), s.get("meko", {})
    rows = [
        ("Team-standard violations (total)", "violations_total"),
        ("Violations per task", "violations_per_task"),
        ("Tasks with 0 violations", "tasks_with_zero_violations"),
        ("Over-claimed rule citations", "overclaimed_citations"),
        ("Input tokens (total)", "input_tokens_total"),
        ("Output tokens (total)", "output_tokens_total"),
        ("Tokens per task (in+out)", "tokens_per_task"),
        ("Avg latency (ms)", "avg_latency_ms"),
    ]
    for label, key in rows:
        lines.append(f"| {label} | {b.get(key, '—')} | {m.get(key, '—')} |")
    if "context_tokens_sent_avg" in m:
        lines.append(f"| Meko-reported context tokens sent per search (avg, all buckets) | — | {m['context_tokens_sent_avg']} |")
        lines.append(f"| Meko-reported token_savings.tokens_saved (sum of 4 searches) | — | {m.get('tokens_saved_reported_sum', '—')} |")
    lines += ["", "## Per-task results", "", "| Task | Condition | Agent | Violations | Failed rules | Tokens in/out | Latency ms |", "| --- | --- | --- | ---: | --- | --- | ---: |"]
    for r in results["runs"]:
        failed = ", ".join(v["rule"] for v in r["failed_rules"]) or "—"
        lines.append(
            f"| {r['task_id']} | {r['condition']} | {r['agent']} | {r['violations']} | {failed} | "
            f"{r['input_tokens']}/{r['output_tokens']} | {r['latency_ms']} |"
        )
    lines += ["", "## Method", "",
              "1. Same 4 tickets, same system prompt and same agent roster (claude_code for T1–T2, codex for T3–T4); the only "
              "difference is whether the Meko `context_search` payload for the ticket is placed in the prompt (and the session is "
              "stored in the datapack).",
              "2. Violations come from `teambrain.standards.check_source` — a deterministic checker for R1–R6 that anyone can re-run: "
              "`python -m teambrain check <file.py>`.",
              "3. Token counts come from the model provider's `usage` numbers (character-based estimates with the scripted backend); "
              "Meko context numbers come from the `token_savings` block of the `context_search` response.",
              ""]
    return "\n".join(lines) + "\n"


def run_benchmark(memory: ProjectMemory, llm, tasks: list[dict], out_dir: str | pathlib.Path, engine: str) -> dict:
    out = pathlib.Path(out_dir)
    out.mkdir(parents=True, exist_ok=True)
    runs = []
    reviewer = ReviewAgent()
    for condition in ("baseline", "meko"):
        for task in tasks:
            agent_name = task["agent"]
            agent_id = f"{agent_name}:orders-api"
            session = memory.session(agent_id, f"bench:{condition}:{task['id']}", session_id=f"bench:{condition}:{task['id']}")
            agent = CodingAgent(agent_name, agent_id, llm, memory if condition == "meko" else None)
            started = time.time()
            run = agent.implement(task, session, use_memory=(condition == "meko"))
            review = reviewer.review(task, run)
            if condition == "meko":
                memory.save_artifact(f"review_{condition}_{task['id']}.md", review["report"], session, "teambrain:review")
            code_path = out / f"{condition}_{task['id']}.py"
            code_path.write_text(run["code"], encoding="utf-8")
            runs.append(
                {
                    "task_id": task["id"],
                    "title": task["title"],
                    "condition": condition,
                    "agent": run["agent"],
                    "agent_id": run["agent_id"],
                    "conversation_id": run["conversation_id"],
                    "violations": run["violations"],
                    "failed_rules": run["checker"]["violations"],
                    "passed_rules": run["checker"]["passed"],
                    "claimed_rules": run["claimed_rules"],
                    "overclaimed": review["overclaimed"],
                    "context_items": run["context_items"],
                    "token_savings": run["token_savings"],
                    "match_quality": run["match_quality"],
                    "input_tokens": run["input_tokens"],
                    "output_tokens": run["output_tokens"],
                    "latency_ms": run["latency_ms"],
                    "model": run["model"],
                    "code_file": code_path.name,
                    "wall_ms": int((time.time() - started) * 1000),
                }
            )
    results = {
        "run_at": time.strftime("%Y-%m-%d %H:%M:%S %Z"),
        "engine": engine,
        "llm": getattr(llm, "name", "scripted"),
        "model": getattr(llm, "model", "scripted"),
        "datapack_id": memory.datapack_id,
        "tasks": tasks,
        "runs": runs,
        "summary": summarize(runs),
    }
    (out / "results.json").write_text(json.dumps(results, ensure_ascii=False, indent=2), encoding="utf-8")
    (out / "RESULTS.md").write_text(render_results_md(results), encoding="utf-8")
    return results
