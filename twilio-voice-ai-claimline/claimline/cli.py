"""ClaimLine text simulator — talk to the engine with no Twilio account.

    python3 -m claimline.cli                                  # interactive REPL
    python3 -m claimline.cli --scenario short-weight-auto-approve
    python3 -m claimline.cli --list
    python3 -m claimline.cli --say "Claim on NF-1042 — 6 kilos short." --say "yes"

REPL commands: /orders  /trace  /new  /quit
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

from . import domain
from .engine import ClaimEngine
from .store import TicketStore

ROOT = Path(__file__).resolve().parent.parent


def run_turns(engine: ClaimEngine, turns) -> None:
    print("SORI   >", engine.last_reply)
    for t in turns:
        if "dtmf" in t:
            print(f"CALLER > [keypad {t['dtmf']}]")
            r = engine.handle_dtmf(str(t["dtmf"]))
        else:
            print("CALLER >", t["say"])
            r = engine.handle_utterance(t["say"])
        if r["reply"]:
            print("SORI   >", r["reply"])
        if r.get("ticket") and r["reply"].startswith(("Filed", "Of course", "I'm sorry", "That's more")):
            pass
    print("\n--- result ---")
    print("state :", engine.state)
    print("outcome:", engine.outcome)
    print("ticket :", json.dumps(engine.ticket, ensure_ascii=False) if engine.ticket else None)
    if engine.last_calc:
        print("calc   :", json.dumps(engine.last_calc, ensure_ascii=False))


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description="ClaimLine text simulator")
    ap.add_argument("--scenario", help="run a fixture scenario id")
    ap.add_argument("--list", action="store_true", help="list fixture scenario ids")
    ap.add_argument("--say", action="append", help="one caller utterance (repeatable)")
    ap.add_argument("--llm", action="store_true", help="enable the optional LLM adapter from env")
    args = ap.parse_args(argv)

    dataset = domain.load_dataset()
    fixtures = json.loads((ROOT / "fixtures" / "scenarios.json").read_text(encoding="utf-8"))
    if args.list:
        for sc in fixtures["scenarios"]:
            print(f"{sc['id']:<32} {sc['title']}")
        return 0

    llm = None
    if args.llm:
        from .llm import adapter_from_env
        llm = adapter_from_env()

    engine = ClaimEngine(dataset, store=TicketStore(None), llm=llm)

    if args.scenario:
        sc = next((s for s in fixtures["scenarios"] if s["id"] == args.scenario), None)
        if sc is None:
            print("unknown scenario:", args.scenario)
            return 2
        print("== " + sc["title"] + " ==")
        engine.greeting()
        run_turns(engine, sc["turns"])
        return 0

    if args.say:
        engine.greeting()
        turns = [{"say": s} for s in args.say]
        run_turns(engine, turns)
        return 0

    print("ClaimLine text simulator · type a caller utterance (/orders /trace /new /quit)")
    engine.greeting()
    print("SORI   >", engine.last_reply)
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        if line in ("/quit", "/exit", "/q"):
            break
        if line == "/orders":
            for o in dataset["orders"]:
                print(f"  {o['order_id']}  {o['crop']:<13} {o['grade']:<8} {o['delivered_kg']:>5} kg  {o['status']}")
            continue
        if line == "/trace":
            for t in engine.trace[-30:]:
                print(f"  {t['step']:<14} {t['detail']}")
            continue
        if line == "/new":
            engine = ClaimEngine(dataset, store=engine.store, llm=llm)
            engine.greeting()
            print("SORI   >", engine.last_reply)
            continue
        if line.startswith("/dtmf "):
            r = engine.handle_dtmf(line.split(" ", 1)[1].strip())
            print("CALLER > [keypad]", line.split(" ", 1)[1].strip())
        else:
            print("CALLER >", line)
            r = engine.handle_utterance(line)
        if r["reply"]:
            print("SORI   >", r["reply"])
        if r.get("ticket"):
            print(f"         [ticket {r['ticket']['reference']} · {r['ticket']['type']} · {r['ticket']['status']}]")
    print("bye")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
