# MoneyLock Long Tail — a USDC settlement oracle for fresh-produce receivables

**Live demo:** https://dreamersdreaming.github.io/nicefarm-settlement-calculator/moneylock-longtail/
**Record:** [`api/decisions.json`](api/decisions.json) · **Verified offline:** `python3 sdk/verify.py`

A fresh-produce cooperative in Korea is owed **KRW 24,550,000** across six shipment lots.
A USDC lender on Solana will advance part of it today — but only if two questions are answered
in a way the lender can re-check later, without trusting the lender, the borrower, or this page:

1. **Does the paperwork hold?** Statement, tax invoice, bank line and weighbridge ticket reconciled per lot.
2. **What is it worth in USDC, at which price, and how stale may that price be?**

MoneyLock Long Tail answers both, decides `PASS / REVIEW / HOLD / CONFLICT` per lot against a
written policy, and publishes one canonical record whose SHA-256 is written into a Solana devnet
Memo transaction. Every figure in a decision carries the CoinGecko endpoint it came from.

> The batch is synthetic. Counterparties are anonymised (`Mart A`, `Online mall B`,
> `S Agricultural Cooperative`). No real shipment, account or person is represented, and the
> build moves no funds.

![MoneyLock Long Tail: the book summary and the cited price basis](docs/shot-0-hero.png)

| | |
|---|---|
| ![Book and price basis](docs/shot-1-book.png) | ![Lot checks](docs/shot-2-drawer.png) |
| Six lots, six decisions, the price basis above them | Every check behind a lot's number, with its source |
| ![Policy what-if](docs/shot-3-policy.png) | ![Anchor](docs/shot-4-anchor.png) |
| Move a limit and the book re-decides | The record and its devnet memo |

---

## How Coingecko API is used

CoinGecko is not decoration here: the valuation, the risk checks and the stop conditions are all
built on it. Four surfaces are load-bearing.

| Endpoint | What it feeds | Where it shows |
|---|---|---|
| `/simple/price` (`usd-coin`, `tether`, `solana` → `usd`, `krw`) | USDC peg, the USDC-denominated price of the receivable, SOL price | Price basis cards; `usdc_peg`, `fx_basis` checks |
| `/exchange_rates` | USD/KRW reference (BTC-denominated fiat table) → `KRW → USD → USDC` | `fx_basis` check; every USD/KRW figure |
| `/onchain/simple/networks/solana/token_price/EPjFWdd5…TDt1v` | The same USDC mint priced on **Solana** DEX pools, compared with the off-chain oracle | `onchain_basis` check — a 0.26% gap is visible, not hidden |
| `/coins/usd-coin/history?date=dd-mm-yyyy` | The USDC close on **each lot's shipment date** | `historical_peg` check per lot |
| `/coins/solana/market_chart/range` | 30-day SOL realised volatility, annualised | `sol_volatility` check (collateral context) |

Two independent price paths for the same coin (`/simple/price` vs the Solana onchain endpoint) are
compared on every run: if they disagree by more than the policy allows, the agent stops. That
disagreement is a **conflict signal**, not a rounding detail.

**Key handling.** `tools/build_snapshot.py` reads `COINGECKO_API_KEY` from the environment, writes
only `{endpoint, query, fetched_at, http_status, sha256_of_body}` into
[`api/oracle-snapshot.json`](api/oracle-snapshot.json) and prints the payload hash. No key, no
cookie and no account is committed or shipped to the browser. The page reads the committed
snapshot; a visitor who wants live prices can paste **their own** key into the "refresh live"
panel, which calls `pro-api.coingecko.com` from their browser and keeps the key in memory only.

## How Solana is used

Solana is the settlement rail the lender actually pays on, so the receivable is priced in the unit
it will be paid in, and the decision is published where the lender can read it.

* **USDC on Solana as the unit of account.** `/onchain/simple/networks/solana/token_price/…` prices
  the same mint the lender holds. The advance is computed in USDC units, not approximated from USD.
* **Wallet connect + signed transaction.** The visitor connects Phantom or Solflare on **devnet**
  and signs a Memo transaction carrying the record:
  `MONEYLOCK/LT1|BATCH=LT-2026-11|POL=1.0.0|DEC=CONFLICT|ADV=642225|LOTS=6|H=<sha256>`.
* **Read-back verification.** Paste the signature and the page fetches the confirmed transaction,
  decodes the Memo instruction, and compares it with the record it is showing. A funder does the
  same with nothing but an RPC endpoint.
* **Chain state on screen.** The anchor panel also reads the USDC mint account (owner, decimals,
  supply) and the latest devnet slot, so the record is tied to a chain state, not just to a page.
* No personal or commercial identifier goes on-chain: a batch id, a decision, an amount and a hash.

## Quickstart

```bash
git clone https://github.com/DreamersDreaming/nicefarm-settlement-calculator.git
cd nicefarm-settlement-calculator/moneylock-longtail

# 1. Run the site (static files; fetch() needs http, not file://)
python3 -m http.server 8099 --directory .
# → http://localhost:8099

# 2. Re-run the policy over the committed snapshot and check the published record
python3 sdk/verify.py
# → ✓ snapshot payload sha256 …  ✓ record sha256 …  OK 6 lots · policy 1.0.0   (exit 0)

# 3. Optional: rebuild the price snapshot with your own Coingecko key
cp .env.example .env          # then put your key in .env (never commit it)
export COINGECKO_API_KEY=...  # or: set -a; . ./.env; set +a
python3 tools/build_snapshot.py     # rewrites api/oracle-snapshot.json
python3 tools/decide.py             # rewrites api/decisions.json, prints the new record hash
python3 sdk/verify.py
```

Python 3.10+ and a browser. `tools/*.py` and `sdk/verify.py` are **stdlib only** — no pip install,
no node, no API key needed to verify.

## What the decision looks like

```
LT-2411-A  PASS      1780.59 USDC   All four documents agree; pallet-rental offset reconciled
LT-2411-B  PASS      2159.44 USDC   5% shrinkage deduction agreed in writing
LT-2411-C  HOLD         0.00 USDC   Settled unit price is 1.56x the contract price
LT-2411-D  REVIEW     954.70 USDC   Shipped volume is 2.3x this lot's own history
LT-2411-E  CONFLICT     0.00 USDC   Tax invoice and settlement statement differ by KRW 120,000
LT-2411-F  REVIEW    1527.52 USDC   Tenor 41d: inside the hold line, past the question-free line
```

Book: `CONFLICT` (one lot carries an unreconciled invoice) · **6,422.25 USDC approved** ·
KRW 6,870,000 declined outright · record `9ab6ded2…`

### Policy v1.0.0

| Rule | Threshold | Effect |
|---|---|---|
| Precedence | `CONFLICT > HOLD > REVIEW > PASS` | one bad check sets the lot's decision |
| Advance rate | PASS 50% · REVIEW 45% · HOLD/CONFLICT 0% · ceiling 60% | of the verified receivable |
| Settlement verdict | PASS required | `REVIEW/HOLD/CONFLICT` from document reconciliation pass straight through |
| USDC peg | warn >0.3% · conflict >1.0% | a depeg stops the book |
| Off-chain vs Solana DEX | warn >0.3% · conflict >1.0% | two prices for one coin must agree |
| USD/KRW cross-check | warn >0.5% · hold >1.5% | BTC-table rate vs USDC-implied rate |
| Snapshot age | warn >15 min · hold >6 h | a stale basis cannot be anchored as current |
| Tenor | warn >30 d · hold >45 d | financing horizon |
| Exposure | lot ≤25% · buyer ≤40% of the facility | applied in lot order, deterministically |
| Historical peg | warn >0.5% on the shipment date | basis risk on the day the goods moved |

Every threshold is a number in [`tools/decide.py`](tools/decide.py) and
[`js/decide.mjs`](js/decide.mjs) — one written policy, two runtimes.

## The record

Canonical JSON (sorted keys, no whitespace, ASCII-escaped) → SHA-256 → devnet Memo. The record
carries the policy version *and* the policy hash, the snapshot id *and* the snapshot payload hash,
per-lot decisions with each check's value, and the totals. Changing any input changes the hash,
so a published attestation always names exactly what it attests.

```
MONEYLOCK/LT1|BATCH=LT-2026-11|POL=1.0.0|DEC=CONFLICT|ADV=642225|LOTS=6|H=9ab6ded20b834bfd…
```

`sdk/verify.py` recomputes the record from the committed snapshot and fails loudly if any byte moved.
The browser runs the same check on load (the **self-test ok** chip in the header) — if the page's
engine ever disagreed with the Python engine, that chip would say so.

## Repository layout

```
moneylock-longtail/
├─ index.html · styles.css          the demo (static, no build step)
├─ js/
│  ├─ decide.mjs                    policy engine, browser twin of tools/decide.py
│  ├─ sha256.mjs                    synchronous SHA-256 for the record hash
│  ├─ chain.mjs                     wallet connect, Memo anchor, read-back, chain state
│  └─ ui.mjs                        rendering, policy sliders, scenarios, live refresh
├─ data/lots.json                   the synthetic batch (six lots)
├─ tools/
│  ├─ build_snapshot.py             Coingecko → api/oracle-snapshot.json (key from env)
│  └─ decide.py                     snapshot + batch → api/decisions.json (authoritative engine)
├─ sdk/verify.py                    offline re-check, exit 0 / 1
├─ api/
│  ├─ oracle-snapshot.json          fetched values, fetch times, response hashes
│  ├─ decisions.json                book, lots, every check, record, hash, memo
│  └─ agent-tool.json               tool schema for another agent
└─ vendor/solana-web3.iife.min.js   @solana/web3.js 1.98.4, bundled for offline use
```

## Relationship to the rest of this repository

This folder is **new work built during the hackathon window (from 1 December 2026)** for the
Coingecko × Superteam *Long Tail* hackathon, **Trading & Financial Markets** track. It reuses the
concept of settlement reconciliation from the older MoneyLock material in this repository but
shares no code and does not modify it: `moneylock-demo/` (Busan blockchain hackathon prototype),
`moneylock-agentic/` (Open Agentic Web challenge site) and the root calculator page are untouched.

What was built from 1 Dec, specifically:
1. the USDC valuation layer over a KRW receivable, driven by four Coingecko endpoints;
2. the deterministic policy engine (`PASS/REVIEW/HOLD/CONFLICT` with exposure caps) in two runtimes
   that must agree, with a self-test in the page;
3. the oracle snapshot builder with per-response hashing and a no-key-in-artifacts guarantee;
4. the canonical record + Solana devnet Memo attestation and its read-back verifier;
5. `sdk/verify.py` and the JSON tool schema that let another agent re-check the whole thing offline.

## Attribution

Price data by [CoinGecko API](https://www.coingecko.com/en/api), shown with its fetch time and the
response hash in `api/oracle-snapshot.json`. Attribution text is on the price basis section, in every
artifact and in the footer, following the
[CoinGecko attribution guide](https://docs.coingecko.com/docs/attribution-guide).

## Limits, stated plainly

* Synthetic batch; the engine will run on any batch in the same shape.
* Devnet only; the Memo transaction is a record, not a payment. No escrow, no transfer, no lending.
* The policy is a proposal for how a lender *could* set limits, not a validated credit model.
* Historical USDC closes come from the daily history endpoint; intraday drift on a shipment date is
  not modelled.
* The hackathon API key expires 31 December 2026; rebuilding a snapshot after that needs your own key.

© 좋은농장 NiceFarm
