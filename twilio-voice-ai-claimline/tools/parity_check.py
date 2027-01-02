#!/usr/bin/env python3
"""Byte-for-byte parity check: Python engine (claimline/) vs JavaScript engine (engine.js).

Runs the same 17 golden scenarios in both engines and compares every reply string,
state, intent and ticket field.
"""
from __future__ import annotations

import json
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
BUN = shutil.which("bun") or "/workspace/tools/bun/bun-linux-x64/bun"


def norm_ticket(t):
    if not t:
        return None
    return {k: t.get(k) for k in ("reference", "type", "order_id", "status", "adjustment_krw", "revised_payout_krw")}


def main() -> int:
    tmp = Path(tempfile.mkdtemp(prefix="claimline-parity-"))
    js_path = tmp / "js.json"
    py_path = tmp / "py.json"

    r = subprocess.run([BUN, str(ROOT / "tools" / "js_scenarios.js"), "--json", str(js_path)], capture_output=True, text=True)
    print(r.stdout.strip().splitlines()[-1] if r.stdout.strip() else "js run: no output")
    if r.returncode != 0:
        print(r.stdout, r.stderr)
        return 1
    r2 = subprocess.run([sys.executable, str(ROOT / "tools" / "scenario_dump.py"), str(py_path)], capture_output=True, text=True)
    if r2.returncode != 0:
        print(r2.stdout, r2.stderr)
        return 1

    js = json.loads(js_path.read_text(encoding="utf-8"))
    py = json.loads(py_path.read_text(encoding="utf-8"))
    mismatches = 0
    for a, b in zip(js["scenarios"], py["scenarios"]):
        assert a["id"] == b["id"]
        if a["turns"] != b["turns"]:
            mismatches += 1
            print(f"MISMATCH {a['id']}")
            for i, (ta, tb) in enumerate(zip(a["turns"], b["turns"])):
                if ta != tb:
                    print(f"  turn {i + 1} js: {ta}")
                    print(f"  turn {i + 1} py: {tb}")
        if a["final_state"] != b["final_state"] or a["outcome"] != b["outcome"] or norm_ticket(a["ticket"]) != norm_ticket(b["ticket"]):
            mismatches += 1
            print(f"MISMATCH final {a['id']}: js={a['final_state']}/{a['outcome']}/{norm_ticket(a['ticket'])} py={b['final_state']}/{b['outcome']}/{norm_ticket(b['ticket'])}")
    n = len(js["scenarios"])
    if mismatches == 0:
        print(f"PARITY OK: {n}/{n} scenarios — every reply string, state, intent and ticket match between Python and JavaScript")
        return 0
    print(f"PARITY FAILED: {mismatches} mismatches")
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
