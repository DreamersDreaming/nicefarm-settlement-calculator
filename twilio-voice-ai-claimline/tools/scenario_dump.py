#!/usr/bin/env python3
"""Run the golden scenarios on the Python engine and dump transcripts as JSON."""
from __future__ import annotations

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from claimline.engine import ClaimEngine  # noqa: E402


def main() -> int:
    dataset = json.loads((ROOT / "data" / "orders.json").read_text(encoding="utf-8"))
    fixtures = json.loads((ROOT / "fixtures" / "scenarios.json").read_text(encoding="utf-8"))
    out = {"engine": "py", "scenarios": []}
    for sc in fixtures["scenarios"]:
        engine = ClaimEngine(dataset, call_id="scenario-" + sc["id"])
        engine.greeting()
        turns = []
        for t in sc["turns"]:
            r = engine.handle_dtmf(t["dtmf"]) if "dtmf" in t else engine.handle_utterance(t["say"])
            turns.append({"state": r["state"], "intent": r["intent"], "reply": r["reply"]})
        ticket = None
        if engine.ticket:
            ticket = {k: engine.ticket.get(k) for k in ("reference", "type", "order_id", "status", "adjustment_krw", "revised_payout_krw")}
        out["scenarios"].append({"id": sc["id"], "turns": turns, "final_state": engine.state,
                                 "outcome": engine.outcome, "ticket": ticket})
    dest = sys.argv[1] if len(sys.argv) > 1 else None
    text = json.dumps(out, ensure_ascii=False, indent=2)
    if dest:
        Path(dest).write_text(text, encoding="utf-8")
        print("wrote " + dest)
    else:
        print(text)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
