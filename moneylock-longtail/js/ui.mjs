/* ui.mjs — page behaviour for MoneyLock Long Tail.
   Reads the three committed JSON artifacts, runs the same policy as
   tools/decide.py, and lets a visitor move the policy, refresh live with their
   own CoinGecko key, and anchor the record on Solana devnet. */

import { decide, POLICY, s2, s6, canonical, sha256 } from "./decide.mjs";
import { sha256Hex } from "./sha256.mjs";
import * as chain from "./chain.mjs";

const $ = (id) => document.getElementById(id);
const int = (n) => Number(n).toLocaleString("en-US");
const usdc = (v) => Number(v).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const krw = (v) => "₩" + Number(v).toLocaleString("en-US");
const short = (h, n = 12) => (h ? h.slice(0, n) + "…" : "—");
const utc = (iso) => {
  const d = new Date(iso);
  return d.toISOString().slice(0, 16).replace("T", " ") + "Z";
};

const state = {
  snapshot: null,
  batch: null,
  published: null,
  result: null,
  overrides: {},
  dataOverride: null, // {prices, evaluatedAt}
  wallet: null,
  liveKey: null,
  liveSnapshot: null,
};

const CHECK_FLAG = { info: "info", ok: "ok", warn: "warn", hold: "hold", conflict: "conflict" };
const DECISION_CLASS = { PASS: "b-PASS", REVIEW: "b-REVIEW", HOLD: "b-HOLD", CONFLICT: "b-CONFLICT" };

init();

async function init() {
  try {
    const [snapshot, batch, published] = await Promise.all([
      fetch("api/oracle-snapshot.json", { cache: "no-store" }).then((r) => r.json()),
      fetch("data/lots.json", { cache: "no-store" }).then((r) => r.json()),
      fetch("api/decisions.json", { cache: "no-store" }).then((r) => r.json()),
    ]);
    state.snapshot = snapshot;
    state.batch = batch;
    state.published = published;
  } catch (err) {
    $("selftestChip").textContent = "serve over http";
    $("selftestChip").className = "chip chip-bad";
    console.error(err);
    return;
  }

  state.result = evaluate();
  runSelfTest();
  renderAll();
  bindEvents();
  buildRunSteps();
}

function currentSnapshot() {
  const base = state.liveSnapshot || state.snapshot;
  if (!state.dataOverride) return base;
  const copy = JSON.parse(JSON.stringify(base));
  if (state.dataOverride.prices) Object.assign(copy.prices, state.dataOverride.prices);
  return copy;
}

function evaluate() {
  const evaluatedAt = state.dataOverride?.evaluatedAt || null;
  return decide(currentSnapshot(), state.batch, state.overrides, evaluatedAt);
}

/* ── self-test: browser twin vs the published record ─────────────────── */
function runSelfTest() {
  const chip = $("selftestChip");
  const fresh = decide(state.snapshot, state.batch, state.published.policy, state.published.evaluated_at);
  const sameHash = fresh.record_sha256 === state.published.record_sha256;
  const sameLots = fresh.lots.every((l, i) => {
    const p = state.published.lots[i];
    return p && p.id === l.id && p.decision === l.decision && p.advance_usdc === l.advance_usdc;
  });
  if (sameHash && sameLots) {
    chip.textContent = "self-test ok";
    chip.className = "chip chip-ok";
    chip.title = `Browser engine reproduces the published record: ${fresh.record_sha256.slice(0, 16)}…`;
  } else {
    chip.textContent = "self-test mismatch";
    chip.className = "chip chip-bad";
    chip.title = `browser ${fresh.record_sha256} vs published ${state.published.record_sha256}`;
  }
}

/* ── render ──────────────────────────────────────────────────────────── */
function renderAll() {
  renderHero();
  renderBasis();
  renderKpis();
  renderTable();
  renderPolicyPanel();
  renderAnchor();
  renderRunPreview();
}

function renderHero() {
  const r = state.result;
  const t = r.totals;
  $("hcBatch").textContent = r.batch.id;
  $("hcKrw").textContent = krw(t.book_krw);
  $("hcUsd").textContent = "$" + usdc(t.book_usd);
  $("hcUsdc").textContent = usdc(t.approved_usdc) + " USDC";
  $("hcDeclined").textContent = krw(t.declined_krw);
  const pctUsed = Number(t.pool_utilisation) * 100;
  $("hcBar").style.width = Math.min(100, pctUsed * 6) + "%";
  $("hcCounts").textContent = `${t.counts.PASS} pass · ${t.counts.REVIEW} review · ${t.counts.HOLD} hold · ${t.counts.CONFLICT} conflict`;
  $("hcAge").textContent = r.evaluated_with === "as-of clock" ? "clock" : "as-of snapshot";
}

function sourceMeta(id) {
  const s = (currentSnapshot().sources || []).find((x) => x.id === id);
  if (!s) return { text: "policy", link: null };
  return {
    text: `${s.endpoint} · ${s.fetched_at ? utc(s.fetched_at) : "?"} · ${short(s.sha256, 10)}`,
    link: "api/oracle-snapshot.json",
    status: s.status,
  };
}

function renderBasis() {
  const r = state.result;
  const p = currentSnapshot().prices;
  const pegCheck = r.lots[0].checks.find((c) => c.id === "usdc_peg");
  const onchainCheck = r.lots[0].checks.find((c) => c.id === "onchain_basis");
  const fxCheck = r.lots[0].checks.find((c) => c.id === "fx_basis");
  const ageCheck = r.lots[0].checks.find((c) => c.id === "snapshot_age");

  const cards = [
    { label: "USDC / USD (oracle)", value: s6(p.usdc_usd), unit: "USD", src: "spot", flag: pegCheck },
    { label: "USDC on Solana DEX", value: p.onchain_usdc_usd == null ? "n/a" : s6(p.onchain_usdc_usd), unit: "USD", src: "onchain", flag: onchainCheck },
    { label: "USD / KRW", value: int(p.usd_krw), unit: "KRW", src: "fx", flag: fxCheck },
    { label: "USDC / KRW", value: int(p.usdc_krw), unit: "KRW", src: "spot", flag: null },
    { label: "SOL / USD", value: s6(p.sol_usd), unit: "USD", src: "spot", flag: null },
    { label: "Snapshot age at evaluation", value: String(r.snapshot_age_sec), unit: "s", src: "snapshot", flag: ageCheck },
  ];

  $("basisGrid").innerHTML = cards
    .map((c) => {
      const meta = sourceMeta(c.src);
      const flag = c.flag ? `<span class="bc-flag flag-${CHECK_FLAG[c.flag.status]}">${c.flag.status}</span>` : "";
      return `<div class="basis-card">
        <div class="bc-label">${c.label}</div>
        <div class="bc-value">${c.value}<small>${c.unit}</small></div>
        ${flag}
        <div class="bc-meta">${meta.link ? `<a href="${meta.link}" target="_blank" rel="noopener">${meta.text}</a>` : meta.text}</div>
      </div>`;
    })
    .join("");

  $("snapId").textContent = currentSnapshot().snapshot_id;
  $("snapAt").textContent = utc(currentSnapshot().generated_at);
}

function renderKpis() {
  const r = state.result;
  const t = r.totals;
  const declinedLots = r.lots.filter((l) => l.decision === "HOLD" || l.decision === "CONFLICT").length;
  const cards = [
    { label: "Verified receivable", value: int(t.book_krw), unit: "KRW", foot: `${t.lots} lots after document reconciliation` },
    { label: "USD basis", value: usdc(t.book_usd), unit: "USD", foot: `at ${int(r.prices.usd_krw)} KRW/USD` },
    { label: "Advance approved", value: usdc(t.approved_usdc), unit: "USDC", foot: `${Number(t.pool_utilisation) * 100 < 1 ? (Number(t.pool_utilisation) * 100).toFixed(2) : (Number(t.pool_utilisation) * 100).toFixed(1)}% of a ${int(t.pool_usdc)} USDC facility`, accent: true },
    { label: "Declined by policy", value: int(t.declined_krw), unit: "KRW", foot: `${declinedLots} lots carry an unresolved finding`, neg: true },
  ];
  $("kpis").innerHTML = cards
    .map(
      (c) => `<div class="kpi ${c.accent ? "accent" : ""} ${c.neg ? "neg" : ""}">
        <div class="k-label">${c.label}</div>
        <div class="k-value">${c.value}<small>${c.unit}</small></div>
        <div class="k-foot">${c.foot}</div>
      </div>`
    )
    .join("");
}

function renderTable() {
  const r = state.result;
  $("lotsBody").innerHTML = r.lots
    .map(
      (l) => `<tr data-lot="${l.id}" tabindex="0" role="button" aria-label="${l.id} details">
        <td><span class="lot-id">${l.id}</span><span class="lot-sub">${l.tenor_days}d</span></td>
        <td>${l.crop}<span class="lot-sub">${l.buyer}</span></td>
        <td>${l.shipped.slice(5)} → ${l.due.slice(5)}</td>
        <td class="num">${int(l.verified_krw)}</td>
        <td class="num">${usdc(l.verified_usd)}</td>
        <td><span class="badge ${DECISION_CLASS[l.decision]}">${l.decision}</span>
          <span class="lot-sub">${(l.reasons[0] || l.settlement.reason).slice(0, 58)}</span></td>
        <td class="num">${usdc(l.advance_usdc)}</td>
        <td class="row-arrow" aria-hidden="true">›</td>
      </tr>`
    )
    .join("");

  const t = r.totals;
  $("lotsFoot").innerHTML = `<tr>
    <td colspan="3">Book · ${t.lots} lots · decision <b>${r.book_decision}</b></td>
    <td class="num">${int(t.book_krw)}</td>
    <td class="num">${usdc(t.book_usd)}</td>
    <td>${t.counts.PASS} advanced · ${t.counts.REVIEW + t.counts.HOLD + t.counts.CONFLICT} held or reviewed</td>
    <td class="num">${usdc(t.approved_usdc)}</td><td></td></tr>`;

  document.querySelectorAll("#lotsBody tr").forEach((tr) => {
    const open = () => openDrawer(tr.dataset.lot);
    tr.addEventListener("click", open);
    tr.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        open();
      }
    });
  });
}

/* ── drawer ──────────────────────────────────────────────────────────── */
function openDrawer(id) {
  const l = state.result.lots.find((x) => x.id === id);
  if (!l) return;
  $("dwId").textContent = l.id;
  $("dwSub").textContent = `${l.crop} · ${l.buyer}`;
  const docs = l.docs
    .map((d) => `<li><span>${d.name}</span><span class="${d.state}">${d.state}</span></li>`)
    .join("");
  const checks = l.checks
    .map((c) => {
      const meta = sourceMeta(c.source[0]);
      return `<tr>
        <td class="chk-l">${c.label}<span class="src">${c.source[0]}${meta.link ? "" : " · policy"}</span></td>
        <td class="chk-v">${c.value}</td>
        <td>${c.limit}</td>
        <td><span class="bc-flag flag-${CHECK_FLAG[c.status]}">${c.status}</span></td>
      </tr>`;
    })
    .join("");
  const reasons = l.reasons.length
    ? `<ul class="reasons">${l.reasons.map((x) => `<li>${x}</li>`).join("")}</ul>`
    : `<p class="ac-note">No findings: every check is inside the policy.</p>`;

  $("dwBody").innerHTML = `
    <div class="dw-top">
      <span class="badge ${DECISION_CLASS[l.decision]}">${l.decision}</span>
      <div class="dw-amount">${usdc(l.advance_usdc)} <small>USDC advance</small></div>
    </div>
    <dl class="dw-rows">
      <dt>Settlement verdict</dt><dd>${l.settlement.verdict} — ${l.settlement.reason}</dd>
      <dt>Verified amount</dt><dd>${krw(l.verified_krw)} · $${usdc(l.verified_usd)}</dd>
      <dt>Advance rate</dt><dd>${(Number(l.advance_rate) * 100).toFixed(1)}% of the verified amount</dd>
      <dt>Tenor</dt><dd>${l.tenor_days} days (shipped ${l.shipped}, due ${l.due})</dd>
      <dt>Advance value</dt><dd>${krw(l.advance_krw)} at the snapshot rate</dd>
    </dl>
    <div class="dw-h">Documents reconciled</div>
    <ul class="docs">${docs}</ul>
    <div class="dw-h">Findings</div>
    ${reasons}
    <div class="dw-h">Every check</div>
    <table class="checks">
      <thead><tr><th>Check</th><th>Value</th><th>Limit</th><th>State</th></tr></thead>
      <tbody>${checks}</tbody>
    </table>
    <div class="dw-h">This lot in the record</div>
    <pre class="dw-json">${escapeHtml(
      JSON.stringify(
        state.result.record.lots.find((x) => x.id === l.id),
        null,
        2
      )
    )}</pre>`;
  $("drawer").hidden = false;
  $("scrim").hidden = false;
  document.body.style.overflow = "hidden";
}

function closeDrawer() {
  $("drawer").hidden = true;
  $("scrim").hidden = true;
  document.body.style.overflow = "";
}

/* ── policy panel ────────────────────────────────────────────────────── */
const CONTROLS = [
  { key: "advance_rate_pass", label: "Advance rate · clean lot", hint: "of the verified receivable", min: 0.3, max: 0.6, step: 0.01, fmt: (v) => (v * 100).toFixed(0) + "%" },
  { key: "advance_rate_watch", label: "Advance rate · reviewed lot", hint: "when a finding is open but bounded", min: 0.2, max: 0.6, step: 0.01, fmt: (v) => (v * 100).toFixed(0) + "%" },
  { key: "tenor_days_ok", label: "Tenor allowed without question", hint: "warn above this, hold 15 days later", min: 14, max: 45, step: 1, fmt: (v) => v + "d" },
  { key: "onchain_gap_warn", label: "DEX vs oracle gap", hint: "the same USDC priced twice", min: 0.001, max: 0.01, step: 0.001, fmt: (v) => (v * 100).toFixed(1) + "%" },
  { key: "fresh_sec_warn", label: "Snapshot may be this old", hint: "stale basis stops the advance", min: 3600, max: 86400, step: 3600, fmt: (v) => v / 3600 + "h" },
  { key: "pool_usdc", label: "Facility size", hint: "caps per lot and per buyer", min: 10000, max: 100000, step: 5000, fmt: (v) => int(v) + " USDC" },
];

function renderPolicyPanel() {
  $("policyControls").innerHTML = CONTROLS.map(
    (c) => `<div class="pc">
      <div class="pc-top">
        <div class="pc-label">${c.label}<small>${c.hint}</small></div>
        <div class="pc-val" id="pv-${c.key}">${c.fmt(state.result.policy[c.key])}</div>
      </div>
      <input type="range" id="pr-${c.key}" min="${c.min}" max="${c.max}" step="${c.step}"
        value="${state.result.policy[c.key]}" aria-label="${c.label}" />
    </div>`
  ).join("");

  CONTROLS.forEach((c) => {
    const input = $("pr-" + c.key);
    input.addEventListener("input", () => {
      state.overrides[c.key] = Number(input.value);
      $("pv-" + c.key).textContent = c.fmt(Number(input.value));
      recompute();
    });
  });

  const scenarios = [
    { label: "Published policy", fn: () => resetOverrides() },
    { label: "Advance 60%", fn: () => setOverrides({ advance_rate_pass: 0.6, advance_rate_watch: 0.55 }) },
    { label: "Tenor cap 20d", fn: () => setOverrides({ tenor_days_ok: 20 }) },
    { label: "Strict DEX gap 0.1%", fn: () => setOverrides({ onchain_gap_warn: 0.001 }) },
    { label: "USDC depeg to 0.985", fn: () => setDepeg() },
    { label: "Basis 8h stale", fn: () => setStale() },
  ];
  $("scenarios").innerHTML = scenarios.map((s, i) => `<button class="btn btn-ghost" type="button" data-sc="${i}">${s.label}</button>`).join("");
  $("scenarios").querySelectorAll("[data-sc]").forEach((b) => {
    b.addEventListener("click", () => scenarios[Number(b.dataset.sc)].fn());
  });
}

function setOverrides(o) {
  state.overrides = { ...o };
  state.dataOverride = null;
  syncSliders();
  recompute();
}

function resetOverrides() {
  state.overrides = {};
  state.dataOverride = null;
  syncSliders();
  recompute();
}

function setDepeg() {
  state.overrides = {};
  state.dataOverride = { prices: { usdc_usd: 0.985, usdc_krw: 0.985 * Number(state.snapshot.prices.usd_krw) } };
  syncNote("Scenario: USDC trades at 0.985 USD on both the oracle and the Solana DEX basis.");
  recompute();
}

function setStale() {
  state.overrides = {};
  const gen = Date.parse(state.snapshot.generated_at);
  state.dataOverride = { evaluatedAt: new Date(gen + 8 * 3600 * 1000).toISOString() };
  syncNote("Scenario: the agent is asked to evaluate the same snapshot eight hours later.");
  recompute();
}

function syncSliders() {
  CONTROLS.forEach((c) => {
    const v = state.result.policy[c.key];
    const input = $("pr-" + c.key);
    if (input) input.value = v;
    const label = $("pv-" + c.key);
    if (label) label.textContent = c.fmt(v);
  });
}

let noteOverride = null;
function syncNote(text) {
  noteOverride = text;
}

function recompute() {
  state.result = evaluate();
  renderHero();
  renderBasis();
  renderKpis();
  renderTable();
  renderPolicyOutcome();
  renderAnchor();
  renderRunPreview();
}

function renderPolicyOutcome() {
  const r = state.result;
  $("polDecision").textContent = r.book_decision;
  $("polUsdc").textContent = usdc(r.totals.approved_usdc) + " USDC";
  $("polDeclined").textContent = krw(r.totals.declined_krw);
  $("polHash").textContent = short(r.record.policy_sha256, 16);
  const moved =
    state.overrides && Object.keys(state.overrides).length > 0
      ? "What-if only: the published record in api/decisions.json still carries policy " + state.published.policy.version + "."
      : state.dataOverride
      ? "What-if only: this is a simulated data condition, not the committed snapshot."
      : "This is the published policy over the committed snapshot.";
  $("polNote").textContent = noteOverride || moved;
  noteOverride = null;
}

/* ── agent run console ───────────────────────────────────────────────── */
let STEPS = [];
function buildRunSteps() {
  const r = state.result;
  const okSources = (currentSnapshot().sources || []).filter((s) => s.status === 200).length;
  const allSources = (currentSnapshot().sources || []).length;
  STEPS = [
    { t: "Load the committed snapshot", s: `${allSources} Coingecko responses · ${utc(currentSnapshot().generated_at)}`, v: short(currentSnapshot().payload_sha256, 10) },
    { t: "Check every response hash", s: `${okSources}/${allSources} responses carry a SHA-256`, v: okSources === allSources ? "intact" : "gap" },
    { t: "Price the basis", s: `USDC ${s6(r.prices.usdc_usd)} · USD/KRW ${int(r.prices.usd_krw)} · DEX ${r.prices.onchain_usdc_usd == null ? "n/a" : s6(r.prices.onchain_usdc_usd)}`, v: "grounded" },
    { t: `Apply policy v${r.policy.version} to ${r.lots.length} lots`, s: `${r.totals.counts.PASS} advanced · ${r.totals.counts.REVIEW} review · ${r.totals.counts.HOLD} hold · ${r.totals.counts.CONFLICT} conflict`, v: r.book_decision },
    { t: "Compose and hash the record", s: "canonical JSON → SHA-256, ready for a devnet memo", v: short(r.record_sha256, 10) },
  ];
  $("runSteps").innerHTML = STEPS.map(
    (s, i) => `<li><span class="st-n">0${i + 1}</span><span class="st-t"><b>${s.t}</b><span>${s.s}</span></span><span class="st-v">${s.v}</span></li>`
  ).join("");
}

function renderRunPreview() {
  buildRunSteps();
  const r = state.result;
  const preview = {
    schema: r.record.schema,
    policy_version: r.record.policy_version,
    snapshot_id: r.record.snapshot_id,
    book_decision: r.record.book_decision,
    totals: r.record.totals,
    first_lot: r.record.lots[0],
    record_sha256: r.record_sha256,
  };
  $("runJson").innerHTML = highlight(JSON.stringify(preview, null, 2));
}

function highlight(json) {
  return escapeHtml(json)
    .replace(/"([^"]+)":/g, '<span class="k">"$1"</span>:')
    .replace(/: "([^"]*)"/g, ': <span class="s">"$1"</span>')
    .replace(/: (\d+(?:\.\d+)?)/g, ': <span class="n">$1</span>');
}

async function playRun() {
  const items = [...document.querySelectorAll("#runSteps li")];
  items.forEach((li) => li.classList.remove("on"));
  for (let i = 0; i < items.length; i++) {
    items[i].classList.add("on");
    await new Promise((r) => setTimeout(r, 260));
  }
  if (state.result.book_decision) {
    $("hcUsdc").animate([{ opacity: 0.3 }, { opacity: 1 }], { duration: 420 });
  }
}

/* ── anchor ──────────────────────────────────────────────────────────── */
function renderAnchor() {
  const r = state.result;
  $("recHash").textContent = r.record_sha256;
  $("recPolicy").textContent = `v${r.policy.version} · ${short(r.record.policy_sha256, 12)}`;
  $("recAt").textContent = r.evaluated_at + (r.evaluated_with === "as-of clock" ? " (clock)" : "");
  $("recMemo").textContent = r.anchor_memo;
}

function walletLine(text) {
  $("walletLine").textContent = text;
}

async function onConnect() {
  try {
    walletLine("Waiting for your wallet…");
    const w = await chain.connect();
    state.wallet = w;
    $("anchorBtn").disabled = false;
    walletLine(`Connected ${w.name}: ${w.address.slice(0, 4)}…${w.address.slice(-4)}`);
    $("connectBtn").textContent = "Reconnect wallet";
  } catch (err) {
    if (String(err.message) === "no-wallet") {
      walletLine("No Solana wallet in this browser. Install Phantom or Solflare, switch it to Devnet, then reload.");
    } else {
      walletLine("Could not connect: " + (err.message || err));
    }
  }
}

async function onAnchor() {
  if (!state.wallet) return;
  const r = state.result;
  const btn = $("anchorBtn");
  btn.disabled = true;
  btn.textContent = "Waiting for the wallet signature…";
  try {
    const sig = await chain.anchor(state.wallet.provider, r.anchor_memo);
    $("verifySig").value = sig;
    $("verifyOut").className = "ac-result ok";
    $("verifyOut").textContent = `Anchored.\n${sig}\nhttps://explorer.solana.com/tx/${sig}?cluster=devnet`;
    await onVerify();
  } catch (err) {
    $("verifyOut").className = "ac-result bad";
    $("verifyOut").textContent = "Anchor failed: " + (err.message || err) + "\nDevnet needs a little test SOL: https://faucet.solana.com";
  } finally {
    btn.disabled = false;
    btn.textContent = "Anchor on devnet";
  }
}

async function onVerify() {
  const sig = $("verifySig").value.trim();
  const out = $("verifyOut");
  if (!sig) {
    out.className = "ac-result";
    out.textContent = "Paste a devnet signature first.";
    return;
  }
  out.className = "ac-result";
  out.textContent = "Reading the transaction…";
  try {
    const res = await chain.readMemo(sig);
    if (!res.found) {
      out.className = "ac-result bad";
      out.textContent = "No confirmed devnet transaction with that signature yet.";
      return;
    }
    const memo = res.memos[0] || "";
    const expected = state.result.anchor_memo;
    const matches = memo === expected;
    out.className = "ac-result " + (matches ? "ok" : "bad");
    out.textContent = `${matches ? "MATCH" : "DIFFERS"} · slot ${res.slot}\n${memo || "(no memo instruction)"}\n${
      matches ? "The chain holds exactly the record this page shows." : "The chain holds a different record — check which policy was anchored."
    }\nhttps://explorer.solana.com/tx/${sig}?cluster=devnet`;
  } catch (err) {
    out.className = "ac-result bad";
    out.textContent = "Read failed: " + (err.message || err);
  }
}

async function onChainState() {
  const out = $("verifyOut");
  out.className = "ac-result";
  out.textContent = "Reading devnet…";
  try {
    const s = await chain.readChainState();
    const d = s.devnet?.info;
    $("slotState").textContent = int(s.slot);
    $("mintState").textContent = d
      ? `${d.decimals} decimals · supply ${int(d.supply)} base units`
      : "not readable";
    $("mintState2").textContent =
      s.mainnet?.type === "mint"
        ? `${s.mainnet.info.decimals} decimals`
        : `not an SPL mint on devnet (account owner ${s.mainnet?.owner || "unknown"})`;
    out.className = "ac-result ok";
    out.textContent =
      `devnet slot ${int(s.slot)}\n` +
      `devnet USDC mint 4zMMC9sr… — ${d ? d.decimals + " decimals, supply " + int(d.supply) : "unreadable"}\n` +
      `priced mint EPjFWdd5… — ${s.mainnet?.type === "mint" ? "SPL mint" : "not an SPL mint on this cluster; the Coingecko onchain price for it is mainnet data"}`;
  } catch (err) {
    out.className = "ac-result bad";
    out.textContent = "Read failed: " + (err.message || err);
  }
}

/* ── live refresh with the visitor's own key ─────────────────────────── */
async function onLive() {
  const key = $("liveKey").value.trim();
  const note = $("liveNote");
  if (!key) {
    note.textContent = "Enter your own CoinGecko API key first.";
    return;
  }
  note.textContent = "Fetching from pro-api.coingecko.com…";
  const base = "https://pro-api.coingecko.com/api/v3";
  const get = async (path, params) => {
    const url = base + path + (params ? "?" + new URLSearchParams(params).toString() : "");
    const res = await fetch(url, { headers: { "x-cg-pro-api-key": key, accept: "application/json" } });
    const text = await res.text();
    if (!res.ok) throw new Error(`${path} → HTTP ${res.status} ${text.slice(0, 120)}`);
    return { text, json: JSON.parse(text), path, params: params || {} };
  };

  try {
    const spot = await get("/simple/price", { ids: "usd-coin,solana", vs_currencies: "usd,krw", include_last_updated_at: "true" });
    const fx = await get("/exchange_rates");
    const onchain = await get("/onchain/simple/networks/solana/token_price/EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");

    const now = new Date();
    const iso = now.toISOString().replace(/\.\d+Z$/, "Z");
    const snap = JSON.parse(JSON.stringify(state.snapshot));
    snap.generated_at = iso;
    snap.snapshot_id = "live-" + iso.replace(/[-:]/g, "");
    snap.prices = {
      ...snap.prices,
      usdc_usd: Math.floor(spot.json["usd-coin"].usd * 1e6 + 0.5) / 1e6,
      usdc_krw: Math.floor(spot.json["usd-coin"].krw * 1e6 + 0.5) / 1e6,
      sol_usd: Math.floor(spot.json.solana.usd * 1e6 + 0.5) / 1e6,
      sol_krw: Math.floor(spot.json.solana.krw * 1e6 + 0.5) / 1e6,
      usd_krw: Math.floor((fx.json.rates.krw.value / fx.json.rates.usd.value) * 1e6 + 0.5) / 1e6,
      onchain_usdc_usd: Math.floor(
        Number(onchain.json.data.attributes.token_prices["EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v"]) * 1e6 + 0.5
      ) / 1e6,
    };
    const fresh = { spot: spot, fx: fx, onchain: onchain };
    snap.sources = snap.sources.map((s) =>
      fresh[s.id] ? { ...s, fetched_at: iso, status: 200, sha256: sha256Hex(fresh[s.id].text), bytes: fresh[s.id].text.length } : s
    );
    const payload = { ...snap };
    delete payload.payload_sha256;
    snap.payload_sha256 = sha256(payload);

    state.liveSnapshot = snap;
    state.dataOverride = null;
    state.overrides = {};
    recompute();
    note.textContent = `Live basis ${utc(iso)} · USDC ${s6(snap.prices.usdc_usd)} USD · USD/KRW ${int(snap.prices.usd_krw)} · key kept in this tab only.`;
  } catch (err) {
    note.textContent = "Live fetch failed: " + (err.message || err);
  }
}

function onLiveReset() {
  state.liveSnapshot = null;
  state.dataOverride = null;
  state.overrides = {};
  syncSliders();
  recompute();
  $("liveNote").textContent = "Back to the committed snapshot.";
}

/* ── wiring ──────────────────────────────────────────────────────────── */
function bindEvents() {
  $("runBtn").addEventListener("click", playRun);
  $("dwClose").addEventListener("click", closeDrawer);
  $("scrim").addEventListener("click", closeDrawer);
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") closeDrawer();
  });
  $("connectBtn").addEventListener("click", onConnect);
  $("anchorBtn").addEventListener("click", onAnchor);
  $("verifyBtn").addEventListener("click", onVerify);
  $("latestBtn").addEventListener("click", onChainState);
  $("liveBtn").addEventListener("click", () => {
    const p = $("livePanel");
    p.hidden = !p.hidden;
  });
  $("liveGo").addEventListener("click", onLive);
  $("liveReset").addEventListener("click", onLiveReset);
  renderPolicyOutcome();
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
