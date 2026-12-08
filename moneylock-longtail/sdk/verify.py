#!/usr/bin/env python3
"""
verify.py — recompute the MoneyLock Long Tail decisions from the committed
Coingecko snapshot and check them against the published record.

A judge (or anyone) runs this from the repository root:

    python3 sdk/verify.py

It does four things and exits non-zero if any of them fails:

  1. re-hashes the snapshot payload and compares it with payload_sha256
  2. re-runs the policy over the snapshot (tools/decide.py)
  3. compares the resulting record SHA-256 with api/decisions.json
  4. compares every lot decision and the USDC advance

No network access, no API key, stdlib only. If an anchored Solana memo is
recorded in api/attestation.json, its hash is compared too.
"""
from __future__ import annotations

import json
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "tools"))

from decide import canonical, decide, sha256_hex  # noqa: E402

GREEN, RED, DIM, RESET = "\033[32m", "\033[31m", "\033[2m", "\033[0m"


def load(path: str) -> dict:
    with open(os.path.join(ROOT, path), encoding="utf-8") as f:
        return json.load(f)


def main() -> int:
    snapshot = load("api/oracle-snapshot.json")
    batch = load("data/lots.json")
    published = load("api/decisions.json")

    failures: list[str] = []

    # 1 ─ snapshot integrity
    body = dict(snapshot)
    claimed = body.pop("payload_sha256", None)
    recomputed = sha256_hex(canonical(body))
    ok_snapshot = claimed == recomputed
    print(f"{'✓' if ok_snapshot else '✗'} snapshot payload sha256  {recomputed[:16]}…")
    if not ok_snapshot:
        failures.append("snapshot payload hash mismatch")

    bad_sources = [s["id"] for s in snapshot.get("sources", []) if not s.get("sha256")]
    if bad_sources:
        failures.append("sources without a response hash: " + ", ".join(bad_sources))

    # 2 ─ re-run the policy
    result = decide(snapshot, batch, published.get("policy"), published.get("evaluated_at"))

    # 3 ─ record hash
    ok_record = result["record_sha256"] == published["record_sha256"]
    print(f"{'✓' if ok_record else '✗'} record sha256           {result['record_sha256'][:16]}…")
    if not ok_record:
        failures.append(f"record hash {result['record_sha256']} != published {published['record_sha256']}")

    # 4 ─ per-lot agreement
    pub_lots = {l["id"]: l for l in published["lots"]}
    print()
    print(f"  {'lot':<10} {'decision':<9} {'advance USDC':>13}  {'published':>11}  settlement")
    for lot in result["lots"]:
        p = pub_lots.get(lot["id"], {})
        same = p.get("decision") == lot["decision"] and p.get("advance_usdc") == lot["advance_usdc"]
        if not same:
            failures.append(f"{lot['id']} differs from the published decision")
        mark = "✓" if same else "✗"
        print(
            f"  {lot['id']:<10} {lot['decision']:<9} {lot['advance_usdc']:>13}  {p.get('advance_usdc', '-'):>11}  "
            f"{lot['settlement']['verdict']} {mark}"
        )

    t, pt = result["totals"], published["totals"]
    ok_totals = t["approved_usdc"] == pt["approved_usdc"] and t["book_krw"] == pt["book_krw"]
    print()
    print(f"{'✓' if ok_totals else '✗'} totals  book KRW {t['book_krw']} · approved {t['approved_usdc']} USDC · declined KRW {t['declined_krw']}")
    if not ok_totals:
        failures.append("totals differ")

    # 5 ─ optional onchain attestation
    att_path = os.path.join(ROOT, "api", "attestation.json")
    if os.path.exists(att_path):
        att = load("api/attestation.json")
        ok_att = att.get("record_sha256") == published["record_sha256"]
        print(f"{'✓' if ok_att else '✗'} anchored memo hash matches  {att.get('signature','')[:20]}…")
        if not ok_att:
            failures.append("attestation hash mismatch")
    else:
        print(f"{DIM}· no api/attestation.json — the record has not been anchored on devnet yet{RESET}")

    print()
    if failures:
        print(f"{RED}FAIL{RESET} " + "; ".join(failures))
        return 1
    print(f"{GREEN}OK{RESET} {len(result['lots'])} lots · snapshot {snapshot['snapshot_id']} · policy {result['policy']['version']}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
