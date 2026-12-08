#!/usr/bin/env python3
"""
decide.py — the MoneyLock Long Tail valuation and risk policy.

Takes one Coingecko oracle snapshot (api/oracle-snapshot.json) plus the
settlement batch (data/lots.json) and produces, deterministically:

  * a per-lot decision   PASS | REVIEW | HOLD | CONFLICT
  * the USDC advance the policy allows for that lot
  * every check that produced the decision, with its value, limit and the
    Coingecko source it came from
  * one canonical record + SHA-256 that is anchored on Solana devnet

The same rules run in the browser (js/decide.mjs) so a visitor can move the
policy and watch the decisions change; that file must stay numerically
identical to this one, and the page self-tests against the published JSON.

Usage:
    python3 tools/decide.py                    # write api/decisions.json
    python3 tools/decide.py --now              # evaluate against the clock (staleness)
    python3 tools/decide.py --policy-rate 0.6  # what-if on the advance rate

Stdlib only.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import math
import os
import sys
from datetime import datetime, timezone

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

# ── Policy v1.0.0 ────────────────────────────────────────────────────────────
# Every number here is a business limit, not a market value. Changing one
# changes the record hash, so a published attestation always names its policy.
POLICY = {
    "version": "1.0.0",
    "pool_usdc": 50000.0,          # USDC available to the facility
    "advance_rate_pass": 0.50,     # of the verified receivable
    "advance_rate_watch": 0.45,    # when the lot carries a review flag
    "max_advance_rate": 0.60,      # hard ceiling, never exceeded
    "peg_warn": 0.003,             # |USDC - 1| above this -> REVIEW
    "peg_fail": 0.010,             # above this -> CONFLICT
    "onchain_gap_warn": 0.003,     # oracle vs Solana DEX price
    "onchain_gap_fail": 0.010,
    "fx_gap_warn": 0.005,          # USD/KRW from two Coingecko paths
    "fx_gap_fail": 0.015,
    "fresh_sec_ok": 900,           # snapshot age, 15 min
    "fresh_sec_warn": 21600,       # 6 h
    "tenor_days_ok": 30,
    "tenor_days_warn": 45,
    "lot_cap_of_pool": 0.25,
    "buyer_cap_of_pool": 0.40,
    "sol_vol_warn": 0.90,          # annualised, if a lot is SOL-secured
    "hist_peg_warn": 0.005,        # USDC peg on the shipment date
}

STATUS_RANK = {"info": 0, "ok": 0, "warn": 1, "hold": 2, "conflict": 3}
RANK_DECISION = {0: "PASS", 1: "REVIEW", 2: "HOLD", 3: "CONFLICT"}


# ── deterministic number helpers (mirrored in js/decide.mjs) ─────────────────
def r6(x: float) -> float:
    return math.floor(float(x) * 1_000_000 + 0.5) / 1_000_000


def cents(x: float) -> int:
    """Money as integer cents, half-up, so two engines cannot drift."""
    return int(math.floor(float(x) * 100 + 0.5))


def s2(c: int) -> str:
    """Integer cents -> fixed 2-decimal string (no float printing)."""
    sign = "-" if c < 0 else ""
    c = abs(c)
    return f"{sign}{c // 100}.{c % 100:02d}"


def s6(x: float) -> str:
    v = int(math.floor(float(x) * 1_000_000 + 0.5))
    sign = "-" if v < 0 else ""
    v = abs(v)
    return f"{sign}{v // 1_000_000}.{v % 1_000_000:06d}"


def pct(x: float) -> str:
    return s2(cents(x * 100)) + "%"


def canonical(obj) -> str:
    return json.dumps(obj, sort_keys=True, separators=(",", ":"), ensure_ascii=True)


def sha256_hex(s: str) -> str:
    return hashlib.sha256(s.encode("utf-8")).hexdigest()


def policy_for_hash(p: dict) -> dict:
    """Numbers as fixed strings so Python and JS hash the same bytes."""
    return {k: (s6(v) if isinstance(v, float) else str(v)) for k, v in p.items()}


def days_between(a: str, b: str) -> int:
    da = datetime.strptime(a, "%Y-%m-%d").replace(tzinfo=timezone.utc)
    db = datetime.strptime(b, "%Y-%m-%d").replace(tzinfo=timezone.utc)
    return (db - da).days


def parse_iso(s: str) -> datetime:
    return datetime.fromisoformat(s.replace("Z", "+00:00"))


# ── the engine ───────────────────────────────────────────────────────────────
def decide(snapshot: dict, batch_doc: dict, policy: dict | None = None, evaluated_at: str | None = None) -> dict:
    p = dict(POLICY)
    if policy:
        p.update({k: v for k, v in policy.items() if k in POLICY})

    prices = snapshot.get("prices") or {}
    usd_krw = float(prices["usd_krw"])
    usdc_usd = float(prices["usdc_usd"])
    usdc_krw = float(prices["usdc_krw"])
    onchain = prices.get("onchain_usdc_usd")
    vol = snapshot.get("sol_vol_30d_annualized")
    gen_at = parse_iso(snapshot["generated_at"])
    ev_at = parse_iso(evaluated_at) if evaluated_at else gen_at
    age_sec = max(0, int((ev_at - gen_at).total_seconds()))

    # ── market-level checks, computed once ────────────────────────────────
    implied_fx = usdc_krw / usdc_usd
    fx_gap = abs(implied_fx - usd_krw) / usd_krw
    fx_check = status3(fx_gap <= p["fx_gap_warn"], fx_gap <= p["fx_gap_fail"], "warn", "hold")
    peg_dev = abs(usdc_usd - 1.0)
    peg_check = status3(peg_dev <= p["peg_warn"], peg_dev <= p["peg_fail"], "warn", "conflict")
    if onchain is None:
        onchain_gap, onchain_check = None, "warn"
    else:
        onchain_gap = abs(float(onchain) - usdc_usd) / usdc_usd
        onchain_check = status3(
            onchain_gap <= p["onchain_gap_warn"], onchain_gap <= p["onchain_gap_fail"], "warn", "conflict"
        )
    fresh_check = status3(
        age_sec <= p["fresh_sec_ok"], age_sec <= p["fresh_sec_warn"], "warn", "hold"
    )
    # Collateral context only: no lot in this batch is SOL-secured, so this check
    # informs the reader and sizes a future haircut instead of moving a decision.
    vol_check = "info"

    market_checks = [
        {
            "id": "fx_basis",
            "label": "USD/KRW cross-check",
            "status": fx_check,
            "value": "gap " + s6(fx_gap),
            "limit": "warn >" + pct(p["fx_gap_warn"]) + " · hold >" + pct(p["fx_gap_fail"]),
            "detail": f"BTC-table rate {s6(usd_krw)} KRW/USD vs USDC-implied {s6(implied_fx)} KRW/USD",
            "source": ["fx", "spot"],
        },
        {
            "id": "usdc_peg",
            "label": "USDC peg (oracle)",
            "status": peg_check,
            "value": "dev " + s6(peg_dev),
            "limit": "warn >" + pct(p["peg_warn"]) + " · conflict >" + pct(p["peg_fail"]),
            "detail": f"USDC trades at {s6(usdc_usd)} USD",
            "source": ["spot"],
        },
        {
            "id": "onchain_basis",
            "label": "USDC off-chain vs Solana DEX",
            "status": onchain_check,
            "value": ("gap " + s6(onchain_gap)) if onchain_gap is not None else "unavailable",
            "limit": "warn >" + pct(p["onchain_gap_warn"]) + " · conflict >" + pct(p["onchain_gap_fail"]),
            "detail": (
                f"Solana token price {s6(float(onchain))} USD against oracle {s6(usdc_usd)} USD"
                if onchain is not None
                else "Onchain token price endpoint returned no value for the USDC mint"
            ),
            "source": ["onchain"],
        },
        {
            "id": "snapshot_age",
            "label": "Snapshot age at evaluation",
            "status": fresh_check,
            "value": f"{age_sec}s",
            "limit": f"warn >{p['fresh_sec_ok']}s · hold >{p['fresh_sec_warn']}s",
            "detail": "A stale snapshot cannot be anchored as current",
            "source": ["snapshot"],
        },
        {
            "id": "sol_volatility",
            "label": "SOL volatility (collateral context)",
            "status": vol_check,
            "value": (s6(float(vol)) if vol is not None else "n/a"),
            "limit": "haircut trigger >" + s6(p["sol_vol_warn"]) + " annualised",
            "detail": "Context only: no lot here is SOL-secured. Above the trigger a SOL-secured lot takes a haircut.",
            "source": ["sol-range"],
        },
    ]

    # ── per-lot checks ────────────────────────────────────────────────────
    pool_cents = cents(p["pool_usdc"])
    lot_cap_cents = int(round(pool_cents * p["lot_cap_of_pool"]))
    buyer_cap_cents = int(round(pool_cents * p["buyer_cap_of_pool"]))
    buyer_used: dict[str, int] = {}
    lots_out = []

    for lot in sorted(batch_doc["lots"], key=lambda l: (l["shipped"], l["id"])):
        idx = len(lots_out)
        verdict = lot["settlement"]["verdict"]
        tenor = days_between(lot["shipped"], lot["due"])
        hist = ((snapshot.get("history") or {}).get(lot["shipped"]) or {}).get("usdc_usd")
        hist_dev = abs(float(hist) - 1.0) if hist is not None else None

        checks = list(market_checks)

        checks.insert(
            0,
            {
                "id": "settlement",
                "label": "Settlement reconciliation",
                "status": {"PASS": "ok", "REVIEW": "warn", "HOLD": "hold", "CONFLICT": "conflict"}.get(verdict, "hold"),
                "value": verdict,
                "limit": "PASS required for an advance",
                "detail": lot["settlement"]["reason"],
                "source": ["moneylock-settlement"],
            },
        )
        checks.append(
            {
                "id": "historical_peg",
                "label": "USDC peg on shipment date",
                "status": "ok" if hist_dev is not None and hist_dev <= p["hist_peg_warn"] else "warn",
                "value": (s6(float(hist)) if hist is not None else "unavailable"),
                "limit": "warn if |price-1| >" + pct(p["hist_peg_warn"]),
                "detail": f"USDC close on {lot['shipped']}, the day this lot shipped",
                "source": ["hist-" + lot["shipped"]],
            }
        )
        checks.append(
            {
                "id": "tenor",
                "label": "Financing tenor",
                "status": status3(tenor <= p["tenor_days_ok"], tenor <= p["tenor_days_warn"], "warn", "hold"),
                "value": f"{tenor}d",
                "limit": f"warn >{p['tenor_days_ok']}d · hold >{p['tenor_days_warn']}d",
                "detail": f"Shipped {lot['shipped']}, buyer due {lot['due']}",
                "source": ["policy"],
            }
        )

        worst = max(STATUS_RANK[c["status"]] for c in checks)
        decision = RANK_DECISION[worst]

        rate = p["advance_rate_pass"] if decision == "PASS" else (
            p["advance_rate_watch"] if decision == "REVIEW" else 0.0
        )
        rate = min(rate, p["max_advance_rate"])

        usd_cents = cents(lot["verified_krw"] / usd_krw)
        advance_usd_cents = cents((usd_cents / 100.0) * rate)
        advance_usdc_cents = cents((advance_usd_cents / 100.0) / usdc_usd) if advance_usd_cents else 0

        # A declined lot gets no money at all; the reason is already in the checks.
        declined = decision in ("HOLD", "CONFLICT")
        if declined:
            advance_usdc_cents = 0

        # exposure caps, applied in lot order so the book is deterministic
        cap_note = None
        if advance_usdc_cents > lot_cap_cents:
            advance_usdc_cents = lot_cap_cents
            cap_note = "lot cap"
        used = buyer_used.get(lot["buyer"], 0)
        if used + advance_usdc_cents > buyer_cap_cents:
            advance_usdc_cents = max(0, buyer_cap_cents - used)
            cap_note = (cap_note + " + " if cap_note else "") + "buyer cap"
        buyer_used[lot["buyer"]] = used + advance_usdc_cents

        exposure_status = "ok" if (cap_note is None and not declined) else "warn"
        checks.append(
            {
                "id": "exposure",
                "label": "Facility exposure",
                "status": exposure_status,
                "value": s2(advance_usdc_cents) + " USDC",
                "limit": f"lot ≤{s2(lot_cap_cents)} · buyer ≤{s2(buyer_cap_cents)} USDC",
                "detail": (
                    "No advance: the lot was declined"
                    if declined
                    else ("Within the facility caps" if cap_note is None else "Clipped by the " + cap_note)
                ),
                "source": ["policy"],
            }
        )

        advance_usd_cents = cents((advance_usdc_cents / 100.0) * usdc_usd) if advance_usdc_cents else 0
        advance_krw_cents = cents((advance_usdc_cents / 100.0) * usd_krw)

        reasons = [
            f"{c['label']}: {c['detail']}"
            for c in checks
            if c["status"] in ("warn", "hold", "conflict") and c["id"] not in ("snapshot_age",)
        ]

        lots_out.append(
            {
                "index": idx,
                "id": lot["id"],
                "crop": lot["crop"],
                "grade": lot["grade"],
                "buyer": lot["buyer"],
                "shipped": lot["shipped"],
                "due": lot["due"],
                "tenor_days": tenor,
                "invoice_krw": lot["invoice_krw"],
                "verified_krw": lot["verified_krw"],
                "settlement": lot["settlement"],
                "docs": lot["docs"],
                "decision": decision,
                "advance_rate": s6(rate),
                "verified_usd": s2(usd_cents),
                "advance_usdc": s2(advance_usdc_cents),
                "advance_usd": s2(advance_usd_cents),
                "advance_krw": s2(advance_krw_cents),
                "checks": checks,
                "reasons": reasons,
            }
        )

    # ── book ─────────────────────────────────────────────────────────────
    book_krw = sum(int(l["verified_krw"]) for l in lots_out)
    approved_usdc_cents = sum(cents(float(l["advance_usdc"])) for l in lots_out)
    approved_krw_cents = sum(cents(float(l["advance_krw"])) for l in lots_out)
    book_usd_cents = sum(cents(float(l["verified_usd"])) for l in lots_out)
    worst_book = max(STATUS_RANK[{"PASS": "ok", "REVIEW": "warn", "HOLD": "hold", "CONFLICT": "conflict"}[l["decision"]]] for l in lots_out)
    book_decision = RANK_DECISION[worst_book]
    counts = {d: sum(1 for l in lots_out if l["decision"] == d) for d in ("PASS", "REVIEW", "HOLD", "CONFLICT")}

    declined_krw = sum(int(l["verified_krw"]) for l in lots_out if l["decision"] in ("HOLD", "CONFLICT"))
    totals = {
        "book_krw": str(book_krw),
        "book_usd": s2(book_usd_cents),
        "approved_usdc": s2(approved_usdc_cents),
        "approved_krw": s2(approved_krw_cents),
        "blocked_krw": str(book_krw - int(round(approved_krw_cents / 100.0))),
        "declined_krw": str(declined_krw),
        "pool_usdc": s2(pool_cents),
        "pool_utilisation": s6(approved_usdc_cents / pool_cents if pool_cents else 0),
        "lots": str(len(lots_out)),
        "counts": counts,
    }

    record = {
        "schema": "moneylock.longtail.record/1",
        "policy_version": p["version"],
        "policy_sha256": sha256_hex(canonical(policy_for_hash(p))),
        "snapshot_id": snapshot["snapshot_id"],
        "snapshot_payload_sha256": snapshot["payload_sha256"],
        "batch_id": batch_doc["batch"]["id"],
        "evaluated_at": ev_at.replace(microsecond=0).isoformat().replace("+00:00", "Z"),
        "book_decision": book_decision,
        "totals": {
            "book_krw": totals["book_krw"],
            "book_usd": totals["book_usd"],
            "approved_usdc": totals["approved_usdc"],
            "approved_krw": totals["approved_krw"],
            "blocked_krw": totals["blocked_krw"],
            "declined_krw": totals["declined_krw"],
        },
        "lots": [
            {
                "id": l["id"],
                "decision": l["decision"],
                "verified_krw": str(l["verified_krw"]),
                "advance_usdc": l["advance_usdc"],
                "checks": [
                    {"id": c["id"], "status": c["status"], "value": c["value"]} for c in l["checks"]
                ],
            }
            for l in lots_out
        ],
    }
    record_hash = sha256_hex(canonical(record))
    memo = "MONEYLOCK/LT1|BATCH={b}|POL={v}|DEC={d}|ADV={a}|LOTS={n}|H={h}".format(
        b=record["batch_id"],
        v=p["version"],
        d=book_decision,
        a=totals["approved_usdc"].replace(".", ""),
        n=len(lots_out),
        h=record_hash,
    )

    return {
        "schema": "moneylock.longtail.decisions/1",
        "policy": p,
        "snapshot_ref": {
            "snapshot_id": snapshot["snapshot_id"],
            "generated_at": snapshot["generated_at"],
            "payload_sha256": snapshot["payload_sha256"],
            "base_url": snapshot["base_url"],
        },
        "prices": prices,
        "sol_vol_30d_annualized": vol,
        "evaluated_at": record["evaluated_at"],
        "snapshot_age_sec": age_sec,
        "batch": batch_doc["batch"],
        "book_decision": book_decision,
        "totals": totals,
        "lots": lots_out,
        "record": record,
        "record_sha256": record_hash,
        "anchor_memo": memo,
    }


def status3(ok: bool, warn_ok: bool, warn_status: str, fail_status: str) -> str:
    if ok:
        return "ok"
    return warn_status if warn_ok else fail_status


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--snapshot", default=os.path.join(ROOT, "api", "oracle-snapshot.json"))
    ap.add_argument("--lots", default=os.path.join(ROOT, "data", "lots.json"))
    ap.add_argument("--out", default=os.path.join(ROOT, "api", "decisions.json"))
    ap.add_argument("--now", action="store_true", help="evaluate against the current clock instead of the snapshot time")
    ap.add_argument("--policy-rate", type=float, help="override advance_rate_pass for a what-if run")
    ap.add_argument("--stdout", action="store_true")
    args = ap.parse_args()

    with open(args.snapshot, encoding="utf-8") as f:
        snapshot = json.load(f)
    with open(args.lots, encoding="utf-8") as f:
        batch_doc = json.load(f)

    policy = dict(POLICY)
    if args.policy_rate is not None:
        policy["advance_rate_pass"] = args.policy_rate

    evaluated = None
    if args.now:
        evaluated = datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")

    out = decide(snapshot, batch_doc, policy, evaluated)
    text = json.dumps(out, ensure_ascii=False, indent=2) + "\n"

    if args.stdout:
        print(text)
    else:
        with open(args.out, "w", encoding="utf-8") as f:
            f.write(text)

    t = out["totals"]
    print(f"book {out['book_decision']} · {t['lots']} lots · KRW {int(t['book_krw']):,} → {t['approved_usdc']} USDC approved · blocked KRW {int(t['blocked_krw']):,}")
    for l in out["lots"]:
        print(f"  {l['id']}  {l['decision']:<8} {l['advance_usdc']:>9} USDC  {l['settlement']['reason'][:60]}")
    print(f"record sha256 {out['record_sha256']}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
