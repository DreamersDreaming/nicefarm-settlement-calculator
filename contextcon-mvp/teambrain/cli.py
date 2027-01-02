"""TeamBrain command line interface.

    python -m teambrain init                      create the Meko datapack, upload STANDARDS.md + ADRs
    python -m teambrain remember "text"           save a decision to shared memory (memory_add)
    python -m teambrain recall "question"         context_search across memory + knowledge base
    python -m teambrain check path/to/file.py     run the R1–R6 checker on a file
    python -m teambrain learn-once                Agent A (claude_code) records the cancellation decision
    python -m teambrain bench --scripted          before/after benchmark (offline, deterministic)
    python -m teambrain bench --live              before/after benchmark with Claude
    python -m teambrain demo --offline            full lifecycle demo without any key

Environment: MEKO_API_KEY (Meko Cloud), ANTHROPIC_API_KEY (only for --live).
"""

from __future__ import annotations

import argparse
import json
import os
import pathlib
import sys

from . import bench
from .agents import CodingAgent, ReviewAgent
from .local_meko import LocalMeko
from .meko import MekoClient, MekoError
from .memory import ProjectMemory
from .scripted import SCRIPTED
from .llm import AnthropicLLM, ScriptedLLM
from .standards import check_source

ROOT = pathlib.Path(__file__).resolve().parent.parent
DEFAULT_DATAPACK = "teambrain-orders-api"
CONFIG_PATH = pathlib.Path(".teambrain") / "config.json"

LEARNED_DECISION = (
    "DECISION (ADR-006, made in the claude_code design session): "
    "Cancelling an order is a soft state change, never a DELETE. "
    "Set orders.status='cancelled' and orders.cancelled_at=now(). "
    "Only orders in status 'pending' or 'paid' may be cancelled; guard the transition with "
    "can_transition(status, 'cancelled') from domain/order.py. "
    "Cancelling an order that is already cancelled or shipped returns HTTP 409 in application/problem+json."
)


def _load_config() -> dict:
    if CONFIG_PATH.exists():
        return json.loads(CONFIG_PATH.read_text(encoding="utf-8"))
    return {}


def _save_config(data: dict) -> None:
    CONFIG_PATH.parent.mkdir(parents=True, exist_ok=True)
    CONFIG_PATH.write_text(json.dumps(data, indent=2), encoding="utf-8")


def get_memory(args) -> ProjectMemory:
    if getattr(args, "offline", False):
        client = LocalMeko()
        return ProjectMemory.open(client, args.name, "TeamBrain offline demo")
    cfg = _load_config()
    client = MekoClient()
    datapack_name = args.name or cfg.get("datapack_name") or DEFAULT_DATAPACK
    memory = ProjectMemory.open(client, datapack_name, "TeamBrain — shared project memory for coding agents (ContextCon)")
    cfg.update({"datapack_name": datapack_name, "datapack_id": memory.datapack_id,
                "control_conversation_id": memory.control_conversation_id})
    _save_config(cfg)
    return memory


def cmd_init(args) -> int:
    memory = get_memory(args)
    uploads = memory.seed_curriculum(args.project)
    print(f"datapack: {memory.datapack_id}")
    for u in uploads:
        print(f"  uploaded {u['filename']} → {u['state']}")
    return 0


def cmd_remember(args) -> int:
    memory = get_memory(args)
    conv = memory.session(args.agent, f"manual remember by {args.agent}")
    res = memory.remember(args.text, args.agent, conv, metadata={"kind": "decision"})
    ids = [r.get("id") for r in res.get("results", [])]
    print(f"remembered in {memory.datapack_id}: {', '.join(i for i in ids if i) or res}")
    return 0


def cmd_recall(args) -> int:
    memory = get_memory(args)
    conv = memory.session(args.agent, f"manual recall by {args.agent}")
    res = memory.recall(args.query, args.agent, conv, limit=args.limit)
    items = ProjectMemory.context_items(res)
    for it in items:
        label = it.get("document") or ("memory " + it["id"][:8])
        print(f"[{it['source']}] {label} score={it.get('score')} :: {it['text'][:140]}")
    if not items:
        print("(no results)")
    savings = res.get("token_savings")
    if savings:
        print(f"meko token_savings: sent {savings.get('tokens_sent')} of {savings.get('total_tokens')} datapack tokens")
    return 0


def cmd_check(args) -> int:
    src = pathlib.Path(args.file).read_text(encoding="utf-8")
    result = check_source(src)
    print(json.dumps(result, ensure_ascii=False, indent=2))
    return 0 if not result["violations"] else 1


def learn_once(memory: ProjectMemory) -> dict:
    """Agent A (claude_code) records a decision made in a design session (memory_add).

    Idempotent: if a memory already carries ADR-006, it is reused instead of added twice.
    """
    conv = memory.session("claude_code:orders-api", "design review — order cancellation")
    existing = memory.client.memory_search(memory.datapack_id, conv, "claude_code:orders-api", "ADR-006 cancellation", 5)
    for row in existing.get("results", []):
        if "ADR-006" in (row.get("memory") or "") and (row.get("metadata") or {}).get("adr") == "ADR-006":
            return {"conversation_id": conv, "memory_id": row.get("id", ""), "deduplicated": True}
    res = memory.remember(LEARNED_DECISION, "claude_code:orders-api", conv, metadata={"kind": "decision", "adr": "ADR-006"})
    memory.record_turn(
        conv, "claude_code:orders-api",
        input_text="Design review: how should order cancellation work? (no ADR exists yet)",
        output_text=LEARNED_DECISION,
        reasoning="Decision made in this claude_code session; saved with memory_add so other agents follow it.",
        seed="learn-once:ADR-006",
    )
    ids = [r.get("id") for r in res.get("results", [])]
    return {"conversation_id": conv, "memory_id": ids[0] if ids else ""}


def cmd_learn_once(args) -> int:
    memory = get_memory(args)
    out = learn_once(memory)
    print(json.dumps(out))
    return 0


def _make_llm(args):
    if getattr(args, "live", False):
        return AnthropicLLM(model=args.model or AnthropicLLM.__init__.__defaults__[0])
    return ScriptedLLM(SCRIPTED)


def cmd_bench(args) -> int:
    memory = get_memory(args)
    if not getattr(args, "skip_seed", False):
        memory.seed_curriculum(args.project)
    learn_once(memory)
    tasks = bench.load_tasks(args.tasks)
    llm = _make_llm(args)
    engine = "meko-cloud" if isinstance(memory.client, MekoClient) else "local-offline"
    results = bench.run_benchmark(memory, llm, tasks, args.out, engine)
    print(bench.render_results_md(results))
    return 0


def cmd_demo(args) -> int:
    """End-to-end lifecycle: codify → learn once → another agent applies it → review → artifact."""
    memory = get_memory(args)
    uploads = memory.seed_curriculum(args.project)
    learned = learn_once(memory)
    task = next(t for t in bench.load_tasks(args.tasks) if t["id"] == "T3")
    agent_b = CodingAgent("codex", "codex:orders-api", ScriptedLLM(SCRIPTED), memory)
    session = memory.session("codex:orders-api", "demo — cancel order (codex)")
    run = agent_b.implement(task, session, use_memory=True)
    review = ReviewAgent().review(task, run)
    memory.save_artifact("review_meko_T3.md", review["report"], session, "teambrain:review")
    print(f"1. codified: {len(uploads)} documents in knowledge base")
    print(f"2. learned once by claude_code: memory {learned['memory_id']} (ADR-006)")
    print(f"3. codex recalled {len(run['context_items'])} context items and implemented T3:")
    for it in run["context_items"]:
        print(f"   - [{it['source']}] {(it.get('document') or it['id'][:8])} score={it.get('score')} :: {it['text'][:110]}")
    print(f"4. review: {run['violations']} violations; claimed rules {run['claimed_rules']}")
    print(f"5. artifact saved: review_meko_T3.md (conversation {session})")
    return 0 if run["violations"] == 0 else 1


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(prog="teambrain", description="TeamBrain — shared memory for coding agents on Meko")
    p.add_argument("--offline", action="store_true", help="use the in-process LocalMeko adapter (no network)")
    p.add_argument("--name", default=None, help="datapack name (default teambrain-orders-api)")
    sub = p.add_subparsers(dest="command", required=True)

    sp = sub.add_parser("init"); sp.add_argument("--project", default=str(ROOT / "sample-project")); sp.set_defaults(func=cmd_init)
    sp = sub.add_parser("remember"); sp.add_argument("text"); sp.add_argument("--agent", default="claude_code:orders-api"); sp.set_defaults(func=cmd_remember)
    sp = sub.add_parser("recall"); sp.add_argument("query"); sp.add_argument("--agent", default="codex:orders-api"); sp.add_argument("--limit", type=int, default=6); sp.set_defaults(func=cmd_recall)
    sp = sub.add_parser("check"); sp.add_argument("file"); sp.set_defaults(func=cmd_check)
    sp = sub.add_parser("learn-once"); sp.set_defaults(func=cmd_learn_once)
    sp = sub.add_parser("bench"); sp.add_argument("--tasks", default=str(ROOT / "benchmark" / "tasks.json")); sp.add_argument("--out", default=str(ROOT / "benchmark" / "run")); sp.add_argument("--project", default=str(ROOT / "sample-project")); sp.add_argument("--live", action="store_true"); sp.add_argument("--model", default=None); sp.add_argument("--skip-seed", action="store_true"); sp.set_defaults(func=cmd_bench)
    sp = sub.add_parser("demo"); sp.add_argument("--tasks", default=str(ROOT / "benchmark" / "tasks.json")); sp.add_argument("--project", default=str(ROOT / "sample-project")); sp.set_defaults(func=cmd_demo)
    return p


def main(argv=None) -> int:
    args = build_parser().parse_args(argv)
    try:
        return args.func(args)
    except MekoError as exc:
        print(f"Meko error: {exc}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
