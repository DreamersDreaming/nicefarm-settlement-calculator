"""ClaimLine deterministic domain math — NiceFarm settlement desk.

Every amount the caller hears is computed here from data/orders.json. The JavaScript
engine (engine.js) implements the same formulas; a parity check compares replies.
"""
from __future__ import annotations

import json
import math
from pathlib import Path
from typing import Any, Dict, Optional

PROJECT_ROOT = Path(__file__).resolve().parent.parent
DATA_PATH = PROJECT_ROOT / "data" / "orders.json"

MONTHS = [
    "January", "February", "March", "April", "May", "June",
    "July", "August", "September", "October", "November", "December",
]


def half_up(x: float) -> int:
    return math.floor(x + 0.5 + 1e-9)


def round2(x: float) -> float:
    return half_up(x * 100) / 100


def format_won(n: Optional[int]) -> str:
    if n is None:
        return ""
    return f"{int(n):,}"


def fmt_num(v: Optional[float]) -> str:
    if v is None:
        return ""
    r = round2(v)
    if abs(r - round(r)) < 1e-9:
        return str(int(round(r)))
    return str(r)


def format_date(iso: str) -> str:
    y, m, d = str(iso).split("-")
    return f"{MONTHS[int(m) - 1]} {int(d)}, {y}"


def load_dataset(path: Path | str | None = None) -> Dict[str, Any]:
    with open(path or DATA_PATH, "r", encoding="utf-8") as f:
        return json.load(f)


def compute_claim(order: Dict[str, Any], slots: Dict[str, Any], desk: Dict[str, Any]) -> Dict[str, Any]:
    """Deterministic claim arithmetic + policy. Mirrors computeClaim() in engine.js."""
    unit = order["grade_prices_krw_per_kg"][order["grade"]]
    gross = half_up(order["delivered_kg"] * unit)
    fee = half_up(gross * order["fee_rate"])
    payout = gross - fee
    base: Dict[str, Any] = {
        "claim_type": slots["claimType"],
        "order_id": order["order_id"],
        "delivered_kg": order["delivered_kg"],
        "unit_price_krw": unit,
        "gross_krw": gross,
        "fee_krw": fee,
        "payout_krw": payout,
        "invoiced_grade": order["grade"],
    }
    limit = desk["auto_approve_limit_krw"]

    def policy_for(adj: int) -> str:
        return "auto_approve" if adj <= limit else "senior_review"

    ctype = slots["claimType"]
    if ctype == "short_weight":
        short_kg = slots["shortKg"]
        pct = round2(short_kg / order["delivered_kg"] * 100)
        tol_pct = round2(desk["weight_tolerance_rate"] * 100)
        tol_kg = round2(order["delivered_kg"] * desk["weight_tolerance_rate"])
        extra = {"short_kg": short_kg, "percent": pct, "tolerance_percent": tol_pct, "tolerance_kg": tol_kg}
        if short_kg > order["delivered_kg"]:
            return {**base, **extra, "policy": "out_of_range", "adjustment_krw": None, "revised_payout_krw": None}
        if short_kg <= tol_kg:
            return {**base, **extra, "policy": "within_tolerance", "adjustment_krw": 0, "revised_payout_krw": payout}
        adj = half_up(short_kg * unit)
        return {**base, **extra, "adjustment_krw": adj, "revised_payout_krw": payout - adj, "policy": policy_for(adj)}

    if ctype == "grade_mismatch":
        obs = slots["observedGrade"]
        obs_price = order["grade_prices_krw_per_kg"][obs]
        diff = unit - obs_price
        affected = slots["affectedKg"]
        kg = affected if affected is not None else order["delivered_kg"]
        g_extra = {"observed_grade": obs, "price_diff_krw": diff, "affected_kg": kg, "full_order": affected is None}
        if diff <= 0:
            return {**base, **g_extra, "policy": "no_discrepancy", "adjustment_krw": 0, "revised_payout_krw": payout}
        if kg > order["delivered_kg"]:
            return {**base, **g_extra, "policy": "out_of_range", "adjustment_krw": None, "revised_payout_krw": None}
        adj = half_up(diff * kg)
        return {**base, **g_extra, "adjustment_krw": adj, "revised_payout_krw": payout - adj, "policy": policy_for(adj)}

    if ctype == "damaged":
        boxes = slots["damagedBoxes"]
        dkg = round2(boxes * order["kg_per_box"]) if boxes is not None else slots["damagedKg"]
        d_extra = {"damaged_boxes": boxes, "damaged_kg": dkg}
        if dkg > order["delivered_kg"]:
            return {**base, **d_extra, "policy": "out_of_range", "adjustment_krw": None, "revised_payout_krw": None}
        adj = half_up(dkg * unit)
        return {**base, **d_extra, "adjustment_krw": adj, "revised_payout_krw": payout - adj, "policy": policy_for(adj)}

    raise ValueError(f"unknown claim type: {ctype}")
