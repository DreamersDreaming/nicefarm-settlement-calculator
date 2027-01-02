#!/usr/bin/env python3
"""Publish the batch as machine-readable JSON, computed by the site's own engine.

The verdicts in api/lots.json and api/summary.json must be exactly what js/verdict.js
produces in the browser. Rather than re-implement the rules here, this script strips the
module syntax from js/lots.js and js/verdict.js, runs them in a small embedded JavaScript
engine, and writes the engine's own output.

Usage:  python3 tools/build_api.py [site_dir]
Needs:  pip install quickjs
"""

import json
import re
import sys
from pathlib import Path

import quickjs


def strip_module_syntax(source: str) -> str:
    source = re.sub(r"^\s*import\s+.*?;\s*$", "", source, flags=re.MULTILINE)
    source = re.sub(r"^\s*export\s+(const|class|function|let|var)\s", r"\1 ", source, flags=re.MULTILINE)
    return source


def main() -> int:
    site = Path(sys.argv[1] if len(sys.argv) > 1 else ".").resolve()
    lots_js = strip_module_syntax((site / "js" / "lots.js").read_text(encoding="utf-8"))
    verdict_js = strip_module_syntax((site / "js" / "verdict.js").read_text(encoding="utf-8"))

    context = quickjs.Context()
    context.eval(lots_js)
    context.eval(verdict_js)
    summary_json = context.eval("JSON.stringify(Verdict.batch(BATCH))")
    summary = json.loads(summary_json)

    (site / "api").mkdir(exist_ok=True)
    lots_doc = {
        "schema": "moneylock/batch/v1",
        "source": "computed by js/verdict.js at build time; the page recomputes it in the browser",
        "ruleVersion": summary["ruleVersion"],
        "batch": {
            "id": summary["batchId"],
            "asOf": summary["asOf"],
            "currency": "KRW",
            "seller": "S Agricultural Cooperative",
            "note": "Synthetic demonstration data. Not a real settlement, receivable or offer of credit.",
        },
        "totals": summary["totals"],
        "lots": [
            {
                "lot": entry["lot"],
                "verdict": entry["verdict"],
            }
            for entry in summary["lots"]
        ],
    }
    summary_doc = {
        "schema": "moneylock/summary/v1",
        "batchId": summary["batchId"],
        "asOf": summary["asOf"],
        "ruleVersion": summary["ruleVersion"],
        "totals": summary["totals"],
        "verdicts": [
            {
                "lotId": entry["lot"]["id"],
                "verdict": entry["verdict"]["verdict"],
                "reasonCodes": entry["verdict"]["reasonCodes"],
                "invoiced": entry["verdict"]["amounts"]["invoiced"],
                "collected": entry["verdict"]["amounts"]["collected"],
                "advanceAmount": entry["verdict"]["advance"]["amount"],
            }
            for entry in summary["lots"]
        ],
    }
    (site / "api" / "lots.json").write_text(json.dumps(lots_doc, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    (site / "api" / "summary.json").write_text(json.dumps(summary_doc, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    totals = summary["totals"]
    print(f"lots: {totals['lots']}  invoiced: {totals['invoiced']:,}  pass: {totals['passInvoiced']:,}  "
          f"held: {totals['heldInvoiced']:,}  advance: {totals['advanceAmount']:,}")
    for entry in summary["lots"]:
        verdict = entry["verdict"]
        print(f"  {entry['lot']['id']}  {verdict['verdict']:<8} {','.join(verdict['reasonCodes'])}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
