"""Shared scenario runner/checker for the Python test-suite (mirrors tools/js_scenarios.js)."""
from __future__ import annotations

import json
from pathlib import Path

from claimline.engine import ClaimEngine

ROOT = Path(__file__).resolve().parent.parent


def load_fixtures():
    return json.loads((ROOT / "fixtures" / "scenarios.json").read_text(encoding="utf-8"))


def load_dataset():
    return json.loads((ROOT / "data" / "orders.json").read_text(encoding="utf-8"))


def run_scenario(dataset, scenario, llm=None):
    engine = ClaimEngine(dataset, call_id="scenario-" + scenario["id"], llm=llm)
    engine.greeting()
    turns = []
    for t in scenario["turns"]:
        if "dtmf" in t:
            r = engine.handle_dtmf(t["dtmf"])
        else:
            r = engine.handle_utterance(t["say"])
        turns.append({"state": r["state"], "intent": r["intent"], "reply": r["reply"]})
    return {
        "id": scenario["id"],
        "turns": turns,
        "final_state": engine.state,
        "outcome": engine.outcome,
        "ticket": engine.ticket,
        "tickets": engine.tickets,
        "lastCalc": engine.last_calc,
    }


def ticket_subset_match(actual, expected):
    if expected is None:
        return actual is None
    if not isinstance(expected, dict):
        return actual == expected
    for k, v in expected.items():
        if k == "created_at":
            continue
        if actual is None or actual.get(k) != v:
            return False
    return True


def check_scenario(scenario, result):
    errs = []
    ex = scenario["expect"]
    if result["final_state"] != ex["final_state"]:
        errs.append(f"final_state {result['final_state']} != {ex['final_state']}")
    if result["outcome"] != ex["outcome"]:
        errs.append(f"outcome {result['outcome']} != {ex['outcome']}")
    if ex["ticket"] is None:
        if result["ticket"] is not None:
            errs.append(f"expected no ticket, got {result['ticket']}")
    elif not ticket_subset_match(result["ticket"], ex["ticket"]):
        errs.append(f"ticket mismatch: {result['ticket']}")
    states = [t["state"] for t in result["turns"]]
    intents = [t["intent"] for t in result["turns"]]
    if states != ex["turn_states"]:
        errs.append(f"turn_states {states} != {ex['turn_states']}")
    if intents != ex["turn_intents"]:
        errs.append(f"turn_intents {intents} != {ex['turn_intents']}")
    for i, phrases in enumerate(ex["must_say"]):
        reply = (result["turns"][i]["reply"] if i < len(result["turns"]) else "").lower()
        for p in phrases:
            if p.lower() not in reply:
                errs.append(f"turn {i + 1} missing {p!r} in: {result['turns'][i]['reply'] if i < len(result['turns']) else '(none)'}")
    return errs
