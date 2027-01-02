#!/usr/bin/env python3
"""
build_snapshot.py — fetch the Coingecko data basis for the MoneyLock Long Tail
settlement oracle and write it to a committed, verifiable snapshot.

The API key is read from the environment (COINGECKO_API_KEY) and never written
to disk, to the snapshot or to any page. Only the request path (no key), the
fetch time and a SHA-256 of the raw response body are recorded, so a reader can
re-request the same path with their own key and compare.

Usage:
    export COINGECKO_API_KEY=cg-...
    python3 tools/build_snapshot.py

Options:
    --out PATH        default: api/oracle-snapshot.json
    --base URL        default: https://pro-api.coingecko.com/api/v3
    --history-days N  default: 30 (window for the SOL volatility estimate)

Stdlib only.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import math
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone

USDC_SOLANA_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v"
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def now_iso() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def sha256_hex(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def fetch(base: str, key: str, path: str, params: dict | None = None) -> dict:
    """One GET. Returns {path, status, fetched_at, sha256, body, parsed}."""
    url = base + path
    if params:
        url += "?" + urllib.parse.urlencode(params)
    req = urllib.request.Request(
        url,
        headers={
            "accept": "application/json",
            "x-cg-pro-api-key": key,
            "user-agent": "moneylock-longtail/1.0 (+https://github.com/DreamersDreaming/nicefarm-settlement-calculator)",
        },
    )
    started = time.time()
    status, body = 0, b""
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            status = r.status
            body = r.read()
    except urllib.error.HTTPError as e:  # keep the response body for evidence
        status = e.code
        body = e.read()
    except Exception as e:  # network error, timeout
        return {
            "path": path,
            "query": params or {},
            "status": 0,
            "fetched_at": now_iso(),
            "elapsed_ms": int((time.time() - started) * 1000),
            "sha256": None,
            "error": f"{type(e).__name__}: {e}",
            "parsed": None,
        }

    parsed = None
    try:
        parsed = json.loads(body.decode("utf-8")) if body else None
    except Exception:
        parsed = None

    return {
        "path": path,
        "query": params or {},
        "status": status,
        "fetched_at": now_iso(),
        "elapsed_ms": int((time.time() - started) * 1000),
        "sha256": sha256_hex(body),
        "bytes": len(body),
        "parsed": parsed,
    }


def daily_last(prices: list) -> list:
    """Hourly [ms, price] -> one value per UTC day (last observation)."""
    by_day: dict[str, float] = {}
    for ms, price in prices:
        day = datetime.fromtimestamp(ms / 1000, tz=timezone.utc).strftime("%Y-%m-%d")
        by_day[day] = float(price)
    return [by_day[d] for d in sorted(by_day)]


def realized_vol_annualized(closes: list) -> float | None:
    """Stdev of daily log returns, annualised over 365 days."""
    if len(closes) < 5:
        return None
    rets = []
    for a, b in zip(closes, closes[1:]):
        if a > 0 and b > 0:
            rets.append(math.log(b / a))
    if len(rets) < 4:
        return None
    mean = sum(rets) / len(rets)
    var = sum((r - mean) ** 2 for r in rets) / (len(rets) - 1)
    return math.sqrt(var) * math.sqrt(365)


def r6(x: float) -> float:
    """Deterministic 6-decimal rounding shared with the JS engine."""
    return math.floor(float(x) * 1_000_000 + 0.5) / 1_000_000


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default=os.path.join(ROOT, "api", "oracle-snapshot.json"))
    ap.add_argument("--base", default="https://pro-api.coingecko.com/api/v3")
    ap.add_argument("--history-days", type=int, default=30)
    args = ap.parse_args()

    key = os.environ.get("COINGECKO_API_KEY", "").strip()
    if not key:
        print("COINGECKO_API_KEY is not set. Export your own hackathon key first.", file=sys.stderr)
        return 2

    with open(os.path.join(ROOT, "data", "lots.json"), encoding="utf-8") as f:
        lots = json.load(f)["lots"]

    sources: list[dict] = []
    values: dict = {}

    # 1. USD/KRW reference (BTC-denominated exchange-rate table, fiat section).
    fx = fetch(args.base, key, "/exchange_rates")
    if fx["parsed"] and fx["parsed"].get("rates"):
        r = fx["parsed"]["rates"]
        usd = float(r["usd"]["value"])
        krw = float(r["krw"]["value"])
        values["usd_krw"] = r6(krw / usd)
    sources.append({"id": "fx", "endpoint": "/exchange_rates", "use": "USD/KRW reference", **strip(fx)})

    # 2. Live spot: USDC, USDT and SOL in USD and KRW.
    spot = fetch(
        args.base,
        key,
        "/simple/price",
        {
            "ids": "usd-coin,tether,solana",
            "vs_currencies": "usd,krw",
            "include_last_updated_at": "true",
        },
    )
    if spot["parsed"]:
        p = spot["parsed"]
        values["usdc_usd"] = r6(p["usd-coin"]["usd"])
        values["usdc_krw"] = r6(p["usd-coin"]["krw"])
        values["usdt_usd"] = r6(p["tether"]["usd"])
        values["sol_usd"] = r6(p["solana"]["usd"])
        values["sol_krw"] = r6(p["solana"]["krw"])
        values["spot_last_updated_at"] = int(p["usd-coin"].get("last_updated_at", 0))
    sources.append(
        {"id": "spot", "endpoint": "/simple/price", "use": "USDC peg, USD/KRW cross-check, SOL price", **strip(spot)}
    )

    # 3. Onchain USDC price on Solana (DEX basis) — the same coin priced off-chain and onchain.
    onchain = fetch(
        args.base, key, f"/onchain/simple/networks/solana/token_price/{USDC_SOLANA_MINT}"
    )
    if onchain["parsed"]:
        try:
            prices = onchain["parsed"]["data"]["attributes"]["token_prices"]
            values["onchain_usdc_usd"] = r6(float(prices[USDC_SOLANA_MINT]))
        except Exception:
            values["onchain_usdc_usd"] = None
    sources.append(
        {
            "id": "onchain",
            "endpoint": f"/onchain/simple/networks/solana/token_price/{USDC_SOLANA_MINT}",
            "use": "USDC price on Solana DEX pools, compared with the off-chain oracle",
            **strip(onchain),
        }
    )

    # 4. USDC price on each lot's shipment date (historical basis).
    history: dict[str, dict] = {}
    for day in sorted({l["shipped"] for l in lots}):
        d, m, y = day.split("-")[2], day.split("-")[1], day.split("-")[0]
        h = fetch(args.base, key, "/coins/usd-coin/history", {"date": f"{d}-{m}-{y}", "localization": "false"})
        price = None
        if h["parsed"]:
            try:
                price = r6(float(h["parsed"]["market_data"]["current_price"]["usd"]))
            except Exception:
                price = None
        history[day] = {"usdc_usd": price, "source": "hist-" + day}
        sources.append(
            {
                "id": "hist-" + day,
                "endpoint": "/coins/usd-coin/history",
                "query": {"date": f"{d}-{m}-{y}"},
                "use": f"USDC price on {day} (lot shipment date)",
                **strip(h),
            }
        )

    # 5. SOL volatility over the window (collateral context if a lot is secured in SOL).
    until = int(time.time())
    since = until - args.history_days * 86400
    rng = fetch(
        args.base,
        key,
        "/coins/solana/market_chart/range",
        {"vs_currency": "usd", "from": since, "to": until},
    )
    vol = None
    if rng["parsed"] and rng["parsed"].get("prices"):
        vol = realized_vol_annualized(daily_last(rng["parsed"]["prices"]))
    sources.append(
        {
            "id": "sol-range",
            "endpoint": "/coins/solana/market_chart/range",
            "query": {"vs_currency": "usd", "from": since, "to": until},
            "use": f"SOL realised volatility, {args.history_days}d window, annualised",
            **strip(rng),
        }
    )

    generated_at = now_iso()
    snapshot = {
        "schema": "moneylock.longtail.oracle/1",
        "snapshot_id": "lt-" + generated_at.replace("-", "").replace(":", "").replace("Z", "Z"),
        "generated_at": generated_at,
        "network": "solana",
        "base_url": args.base,
        "plan": "Coingecko API · Analyst (Long Tail hackathon key, expires 2026-12-31)",
        "attribution": {
            "text": "Price data by CoinGecko API",
            "url": "https://www.coingecko.com/en/api",
            "guide": "https://docs.coingecko.com/docs/attribution-guide",
        },
        "key_policy": "The API key is read from COINGECKO_API_KEY and is never stored here. Re-request any path below with your own key and compare sha256_body.",
        "prices": values,
        "history": history,
        "sol_vol_30d_annualized": r6(vol) if vol is not None else None,
        "sol_vol_window_days": args.history_days,
        "sources": sources,
    }

    payload_hash = sha256_hex(canonical(snapshot).encode("utf-8"))
    snapshot["payload_sha256"] = payload_hash

    os.makedirs(os.path.dirname(args.out), exist_ok=True)
    with open(args.out, "w", encoding="utf-8") as f:
        json.dump(snapshot, f, ensure_ascii=False, indent=2)
        f.write("\n")

    failed = [s["id"] for s in sources if s.get("status") != 200]
    print(f"wrote {os.path.relpath(args.out, ROOT)}")
    print(f"  snapshot_id : {snapshot['snapshot_id']}")
    print(f"  prices      : {json.dumps({k: values.get(k) for k in ('usd_krw','usdc_usd','usdc_krw','sol_usd','onchain_usdc_usd')}, ensure_ascii=False)}")
    print(f"  sol vol     : {snapshot['sol_vol_30d_annualized']}")
    print(f"  sources     : {len(sources)} ({', '.join(s['id'] for s in sources if s.get('status') == 200)} ok)")
    if failed:
        print(f"  FAILED      : {', '.join(failed)}")
    print(f"  payload     : sha256 {payload_hash}")
    return 0 if not failed else 1


def strip(res: dict) -> dict:
    """Drop the parsed body (large); keep the evidence fields."""
    out = {k: v for k, v in res.items() if k != "parsed"}
    return out


def canonical(obj) -> str:
    return json.dumps(obj, sort_keys=True, separators=(",", ":"), ensure_ascii=True)


if __name__ == "__main__":
    sys.exit(main())
