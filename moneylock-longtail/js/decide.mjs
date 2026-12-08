/* decide.mjs — browser twin of tools/decide.py.
   Same policy, same rounding, same check order, so the record hash computed
   here equals the one the Python engine published. The page self-tests this
   on load against api/decisions.json and shows the result. */

import { sha256Hex } from "./sha256.mjs";

export const POLICY = {
  version: "1.0.0",
  pool_usdc: 50000.0,
  advance_rate_pass: 0.5,
  advance_rate_watch: 0.45,
  max_advance_rate: 0.6,
  peg_warn: 0.003,
  peg_fail: 0.01,
  onchain_gap_warn: 0.003,
  onchain_gap_fail: 0.01,
  fx_gap_warn: 0.005,
  fx_gap_fail: 0.015,
  fresh_sec_ok: 900,
  fresh_sec_warn: 21600,
  tenor_days_ok: 30,
  tenor_days_warn: 45,
  lot_cap_of_pool: 0.25,
  buyer_cap_of_pool: 0.4,
  sol_vol_warn: 0.9,
  hist_peg_warn: 0.005,
};

export const STATUS_RANK = { info: 0, ok: 0, warn: 1, hold: 2, conflict: 3 };
export const RANK_DECISION = { 0: "PASS", 1: "REVIEW", 2: "HOLD", 3: "CONFLICT" };
const VERDICT_STATUS = { PASS: "ok", REVIEW: "warn", HOLD: "hold", CONFLICT: "conflict" };
const DECISION_STATUS = { PASS: "ok", REVIEW: "warn", HOLD: "hold", CONFLICT: "conflict" };

export const r6 = (x) => Math.floor(Number(x) * 1e6 + 0.5) / 1e6;
export const cents = (x) => Math.floor(Number(x) * 100 + 0.5);

export function s2(c) {
  const sign = c < 0 ? "-" : "";
  c = Math.abs(Math.round(c));
  return sign + Math.floor(c / 100) + "." + String(c % 100).padStart(2, "0");
}

export function s6(x) {
  let v = Math.floor(Number(x) * 1e6 + 0.5);
  const sign = v < 0 ? "-" : "";
  v = Math.abs(v);
  return sign + Math.floor(v / 1e6) + "." + String(v % 1e6).padStart(6, "0");
}

export const pct = (x) => s2(cents(x * 100)) + "%";

function quote(s) {
  let out = '"';
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    const c = s.charCodeAt(i);
    if (ch === '"') out += '\\"';
    else if (ch === "\\") out += "\\\\";
    else if (c < 0x20 || c > 0x7e) out += "\\u" + c.toString(16).padStart(4, "0");
    else out += ch;
  }
  return out + '"';
}

/* Canonical JSON: sorted keys, no whitespace, ASCII-only — the same string
   Python's json.dumps(sort_keys=True, separators=(",",":"), ensure_ascii=True)
   produces for the same object. */
export function canonical(v) {
  if (v === null || v === undefined) return "null";
  if (typeof v === "boolean") return v ? "true" : "false";
  if (typeof v === "number") return Number.isInteger(v) ? String(v) : String(v);
  if (typeof v === "string") return quote(v);
  if (Array.isArray(v)) return "[" + v.map(canonical).join(",") + "]";
  const keys = Object.keys(v).sort();
  return "{" + keys.map((k) => quote(k) + ":" + canonical(v[k])).join(",") + "}";
}

export const sha256 = (obj) => sha256Hex(canonical(obj));

function policyForHash(p) {
  const out = {};
  for (const k of Object.keys(p).sort()) {
    const v = p[k];
    out[k] = typeof v === "number" ? (Number.isInteger(v) ? String(v) : s6(v)) : String(v);
  }
  return out;
}

const status3 = (ok, warnOk, warnStatus, failStatus) => (ok ? "ok" : warnOk ? warnStatus : failStatus);

function daysBetween(a, b) {
  const da = Date.parse(a + "T00:00:00Z");
  const db = Date.parse(b + "T00:00:00Z");
  return Math.round((db - da) / 86400000);
}

export function decide(snapshot, batchDoc, overrides = {}, evaluatedAt = null) {
  const p = { ...POLICY, ...Object.fromEntries(Object.entries(overrides).filter(([k]) => k in POLICY)) };
  const prices = snapshot.prices || {};
  const usdKrw = Number(prices.usd_krw);
  const usdcUsd = Number(prices.usdc_usd);
  const usdcKrw = Number(prices.usdc_krw);
  const onchain = prices.onchain_usdc_usd === null || prices.onchain_usdc_usd === undefined ? null : Number(prices.onchain_usdc_usd);
  const vol = snapshot.sol_vol_30d_annualized;
  const genAt = Date.parse(snapshot.generated_at);
  const evAt = evaluatedAt ? Date.parse(evaluatedAt) : genAt;
  const ageSec = Math.max(0, Math.round((evAt - genAt) / 1000));

  const impliedFx = usdcKrw / usdcUsd;
  const fxGap = Math.abs(impliedFx - usdKrw) / usdKrw;
  const fxCheck = status3(fxGap <= p.fx_gap_warn, fxGap <= p.fx_gap_fail, "warn", "hold");
  const pegDev = Math.abs(usdcUsd - 1);
  const pegCheck = status3(pegDev <= p.peg_warn, pegDev <= p.peg_fail, "warn", "conflict");
  let onchainGap = null;
  let onchainCheck;
  if (onchain === null) onchainCheck = "warn";
  else {
    onchainGap = Math.abs(onchain - usdcUsd) / usdcUsd;
    onchainCheck = status3(onchainGap <= p.onchain_gap_warn, onchainGap <= p.onchain_gap_fail, "warn", "conflict");
  }
  const freshCheck = status3(ageSec <= p.fresh_sec_ok, ageSec <= p.fresh_sec_warn, "warn", "hold");

  const marketChecks = [
    {
      id: "fx_basis",
      label: "USD/KRW cross-check",
      status: fxCheck,
      value: "gap " + s6(fxGap),
      limit: "warn >" + pct(p.fx_gap_warn) + " · hold >" + pct(p.fx_gap_fail),
      detail: `BTC-table rate ${s6(usdKrw)} KRW/USD vs USDC-implied ${s6(impliedFx)} KRW/USD`,
      source: ["fx", "spot"],
    },
    {
      id: "usdc_peg",
      label: "USDC peg (oracle)",
      status: pegCheck,
      value: "dev " + s6(pegDev),
      limit: "warn >" + pct(p.peg_warn) + " · conflict >" + pct(p.peg_fail),
      detail: `USDC trades at ${s6(usdcUsd)} USD`,
      source: ["spot"],
    },
    {
      id: "onchain_basis",
      label: "USDC off-chain vs Solana DEX",
      status: onchainCheck,
      value: onchainGap === null ? "unavailable" : "gap " + s6(onchainGap),
      limit: "warn >" + pct(p.onchain_gap_warn) + " · conflict >" + pct(p.onchain_gap_fail),
      detail:
        onchain === null
          ? "Onchain token price endpoint returned no value for the USDC mint"
          : `Solana token price ${s6(onchain)} USD against oracle ${s6(usdcUsd)} USD`,
      source: ["onchain"],
    },
    {
      id: "snapshot_age",
      label: "Snapshot age at evaluation",
      status: freshCheck,
      value: ageSec + "s",
      limit: `warn >${p.fresh_sec_ok}s · hold >${p.fresh_sec_warn}s`,
      detail: "A stale snapshot cannot be anchored as current",
      source: ["snapshot"],
    },
    {
      id: "sol_volatility",
      label: "SOL volatility (collateral context)",
      status: "info",
      value: vol === null || vol === undefined ? "n/a" : s6(vol),
      limit: "haircut trigger >" + s6(p.sol_vol_warn) + " annualised",
      detail: "Context only: no lot here is SOL-secured. Above the trigger a SOL-secured lot takes a haircut.",
      source: ["sol-range"],
    },
  ];

  const poolCents = cents(p.pool_usdc);
  const lotCapCents = Math.round(poolCents * p.lot_cap_of_pool);
  const buyerCapCents = Math.round(poolCents * p.buyer_cap_of_pool);
  const buyerUsed = {};
  const lotsOut = [];

  const ordered = [...batchDoc.lots].sort((a, b) => (a.shipped < b.shipped ? -1 : a.shipped > b.shipped ? 1 : a.id < b.id ? -1 : 1));

  ordered.forEach((lot, idx) => {
    const verdict = lot.settlement.verdict;
    const tenor = daysBetween(lot.shipped, lot.due);
    const hist = ((snapshot.history || {})[lot.shipped] || {}).usdc_usd;
    const histDev = hist === null || hist === undefined ? null : Math.abs(Number(hist) - 1);

    const checks = [...marketChecks];
    checks.unshift({
      id: "settlement",
      label: "Settlement reconciliation",
      status: VERDICT_STATUS[verdict] || "hold",
      value: verdict,
      limit: "PASS required for an advance",
      detail: lot.settlement.reason,
      source: ["moneylock-settlement"],
    });
    checks.push({
      id: "historical_peg",
      label: "USDC peg on shipment date",
      status: histDev !== null && histDev <= p.hist_peg_warn ? "ok" : "warn",
      value: hist === null || hist === undefined ? "unavailable" : s6(Number(hist)),
      limit: "warn if |price-1| >" + pct(p.hist_peg_warn),
      detail: `USDC close on ${lot.shipped}, the day this lot shipped`,
      source: ["hist-" + lot.shipped],
    });
    checks.push({
      id: "tenor",
      label: "Financing tenor",
      status: status3(tenor <= p.tenor_days_ok, tenor <= p.tenor_days_warn, "warn", "hold"),
      value: tenor + "d",
      limit: `warn >${p.tenor_days_ok}d · hold >${p.tenor_days_warn}d`,
      detail: `Shipped ${lot.shipped}, buyer due ${lot.due}`,
      source: ["policy"],
    });

    const worst = Math.max(...checks.map((c) => STATUS_RANK[c.status]));
    const decision = RANK_DECISION[worst];
    let rate = decision === "PASS" ? p.advance_rate_pass : decision === "REVIEW" ? p.advance_rate_watch : 0;
    rate = Math.min(rate, p.max_advance_rate);

    const usdCents = cents(lot.verified_krw / usdKrw);
    let advanceUsdCents = cents((usdCents / 100) * rate);
    let advanceUsdcCents = advanceUsdCents ? cents((advanceUsdCents / 100) / usdcUsd) : 0;

    const declined = decision === "HOLD" || decision === "CONFLICT";
    if (declined) advanceUsdcCents = 0;

    let capNote = null;
    if (advanceUsdcCents > lotCapCents) {
      advanceUsdcCents = lotCapCents;
      capNote = "lot cap";
    }
    const used = buyerUsed[lot.buyer] || 0;
    if (used + advanceUsdcCents > buyerCapCents) {
      advanceUsdcCents = Math.max(0, buyerCapCents - used);
      capNote = (capNote ? capNote + " + " : "") + "buyer cap";
    }
    buyerUsed[lot.buyer] = used + advanceUsdcCents;

    checks.push({
      id: "exposure",
      label: "Facility exposure",
      status: capNote === null && !declined ? "ok" : "warn",
      value: s2(advanceUsdcCents) + " USDC",
      limit: `lot ≤${s2(lotCapCents)} · buyer ≤${s2(buyerCapCents)} USDC`,
      detail: declined ? "No advance: the lot was declined" : capNote === null ? "Within the facility caps" : "Clipped by the " + capNote,
      source: ["policy"],
    });

    advanceUsdCents = advanceUsdcCents ? cents((advanceUsdcCents / 100) * usdcUsd) : 0;
    const advanceKrwCents = cents((advanceUsdcCents / 100) * usdKrw);

    const reasons = checks
      .filter((c) => (c.status === "warn" || c.status === "hold" || c.status === "conflict") && c.id !== "snapshot_age")
      .map((c) => `${c.label}: ${c.detail}`);

    lotsOut.push({
      index: idx,
      id: lot.id,
      crop: lot.crop,
      grade: lot.grade,
      buyer: lot.buyer,
      shipped: lot.shipped,
      due: lot.due,
      tenor_days: tenor,
      invoice_krw: lot.invoice_krw,
      verified_krw: lot.verified_krw,
      settlement: lot.settlement,
      docs: lot.docs,
      decision,
      advance_rate: s6(rate),
      verified_usd: s2(usdCents),
      advance_usdc: s2(advanceUsdcCents),
      advance_usd: s2(advanceUsdCents),
      advance_krw: s2(advanceKrwCents),
      checks,
      reasons,
    });
  });

  const bookKrw = lotsOut.reduce((a, l) => a + Number(l.verified_krw), 0);
  const approvedUsdcCents = lotsOut.reduce((a, l) => a + cents(Number(l.advance_usdc)), 0);
  const approvedKrwCents = lotsOut.reduce((a, l) => a + cents(Number(l.advance_krw)), 0);
  const bookUsdCents = lotsOut.reduce((a, l) => a + cents(Number(l.verified_usd)), 0);
  const worstBook = Math.max(...lotsOut.map((l) => STATUS_RANK[DECISION_STATUS[l.decision]]));
  const bookDecision = RANK_DECISION[worstBook];
  const counts = { PASS: 0, REVIEW: 0, HOLD: 0, CONFLICT: 0 };
  lotsOut.forEach((l) => counts[l.decision]++);
  const declinedKrw = lotsOut.filter((l) => l.decision === "HOLD" || l.decision === "CONFLICT").reduce((a, l) => a + Number(l.verified_krw), 0);

  const totals = {
    book_krw: String(bookKrw),
    book_usd: s2(bookUsdCents),
    approved_usdc: s2(approvedUsdcCents),
    approved_krw: s2(approvedKrwCents),
    blocked_krw: String(bookKrw - Math.round(approvedKrwCents / 100)),
    declined_krw: String(declinedKrw),
    pool_usdc: s2(poolCents),
    pool_utilisation: s6(poolCents ? approvedUsdcCents / poolCents : 0),
    lots: String(lotsOut.length),
    counts,
  };

  const record = {
    schema: "moneylock.longtail.record/1",
    policy_version: p.version,
    policy_sha256: sha256Hex(canonical(policyForHash(p))),
    snapshot_id: snapshot.snapshot_id,
    snapshot_payload_sha256: snapshot.payload_sha256,
    batch_id: batchDoc.batch.id,
    evaluated_at: new Date(evAt).toISOString().replace(".000Z", "Z"),
    book_decision: bookDecision,
    totals: {
      book_krw: totals.book_krw,
      book_usd: totals.book_usd,
      approved_usdc: totals.approved_usdc,
      approved_krw: totals.approved_krw,
      blocked_krw: totals.blocked_krw,
      declined_krw: totals.declined_krw,
    },
    lots: lotsOut.map((l) => ({
      id: l.id,
      decision: l.decision,
      verified_krw: String(l.verified_krw),
      advance_usdc: l.advance_usdc,
      checks: l.checks.map((c) => ({ id: c.id, status: c.status, value: c.value })),
    })),
  };
  const recordHash = sha256Hex(canonical(record));
  const memo = `MONEYLOCK/LT1|BATCH=${record.batch_id}|POL=${p.version}|DEC=${bookDecision}|ADV=${totals.approved_usdc.replace(".", "")}|LOTS=${lotsOut.length}|H=${recordHash}`;

  return {
    schema: "moneylock.longtail.decisions/1",
    policy: p,
    snapshot_ref: {
      snapshot_id: snapshot.snapshot_id,
      generated_at: snapshot.generated_at,
      payload_sha256: snapshot.payload_sha256,
      base_url: snapshot.base_url,
    },
    prices,
    sol_vol_30d_annualized: vol,
    evaluated_at: record.evaluated_at,
    snapshot_age_sec: ageSec,
    batch: batchDoc.batch,
    book_decision: bookDecision,
    totals,
    lots: lotsOut,
    record,
    evaluated_with: evaluatedAt ? "as-of clock" : "as-of snapshot",
    record_sha256: recordHash,
    anchor_memo: memo,
  };
}
