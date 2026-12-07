# MoneyLock Attestation Site

An open agentic website by **NiceFarm (좋은농장)**, published for the
[Open Agentic Web Challenge](https://worldwideagenticweb.org/) (Cognizant AI Lab,
MVP Profile 0.3). It follows the
[minimum viable specification for a worldwide agentic web](https://github.com/cognizant-ai-labs/agentic-web/blob/main/docs/worldwide_agentic_web_mvp_spec.md)
and is built from the challenge's `agentify-website` skill: the browser runtime in
`runtime/` is the skill's copy, unchanged.

**Live:** https://dreamersdreaming.github.io/nicefarm-settlement-calculator/moneylock-agentic/

## What it does

Fresh-produce B2B shipments in Korea are settled against a loose stack of documents: a
settlement statement, a tax invoice, a bank line, a weighbridge ticket, and a message
capture for a return or a shrinkage agreement. Before a lender, buyer or insurer can act on
the receivable, someone has to reconcile that stack. This site publishes the check as an
agent network in JSON, runs it in the visitor's browser, and anchors the result on Solana
devnet so a third party can verify the figures later without trusting the site.

The batch on the site is synthetic: five lots shipped 5–8 November 2026, KRW 20,470,000
invoiced, of which two lots reconcile (`PASS`, KRW 10,800,000) and three are held for a
stated reason (`REVIEW` 2,800,000 · `HOLD` 3,750,000 · `CONFLICT` 3,120,000). Counterparties
are anonymised as **S Agricultural Cooperative**, **Mart A** and **Online mall B**.

## Published artifacts

| File | Purpose |
| --- | --- |
| `agent-manifest.json` | Network index: front agent, router, peer policy, action list |
| `moneylock.network.json` | Resolved Neuro SAN network, data only, four agents |
| `.well-known/nsdeploy.json` | Link export for calling sites |
| `.well-known/nsdeploy-agent.json`, `agent-mcp.json` | MCP facade status (static bundle: not available) |
| `.well-known/agent.json` | Agent card: URLs, capabilities, limits |
| `bridge/action-bridge.html`, `bridge/bridge-actions.js` | Action bridge other agent sites load to run the shared reads |
| `api/lots.json`, `api/summary.json` | Machine-readable batch, verdicts, amounts and rule constants |

## The four agents

- `intake_agent` — turns a described bundle into a structured claim; AI-extracted values stay
  apart from operator-confirmed ones.
- `reconciliation_agent` — matches returns, shrinkage and offsets to evidence lines.
- `verdict_agent` — calls the fixed formula; it may not invent or compute money.
- `attestation_agent` — front agent. Composes canonical JSON, hashes it, anchors it after the
  visitor confirms, and re-reads the chain.

## The four site actions

| Action | Effect | Notes |
| --- | --- | --- |
| `get_lot_state` | read | Batch, lots, evidence, verdicts, chain status, version |
| `compute_verdict` | read | Pure computation via `js/verdict.js`; no state change |
| `anchor_attestation` | irreversible | Visitor confirmation + devnet signature; writes one Memo |
| `verify_attestation` | read | Re-reads the Memo and compares the SHA-256 |

A calling site gets the three reads through the action bridge. It never gets
`anchor_attestation`: a write stays on this site's own page, where the visitor confirms it.

## How the verdict is computed

`js/verdict.js` is pure, deterministic and documented. Precedence is
`CONFLICT > HOLD > REVIEW > PASS`:

- `CONFLICT` — a document is missing or two disagree, the invoiced amount does not equal
  quantity × settled price, or deposit + deductions + open amounts do not close.
- `HOLD` — settled price ≥ 1.30× contract, or an open dispute is recorded.
- `REVIEW` — shipped volume ≥ 2.0× the lot's own history, with the money received.
- `PASS` — every document agrees and the ledger closes; advance at 50% of the deposit
  received (cap 60%).

## Try it locally

```sh
python3 -m http.server 8099 --directory .
```

Open <http://localhost:8099/>. The console, verdicts and hashes work with no key. To talk to
the assistant, open **⚙ AI model settings** and add your own provider key (Otari, OpenRouter,
Google AI Studio and OpenAI-compatible endpoints are offered). Keys stay in your browser.

To anchor, click **Create a devnet wallet** — the page generates a throwaway key pair in your
browser and keeps it in `localStorage` — then copy the address into
[faucet.solana.com](https://faucet.solana.com/) for 1 SOL. The devnet RPC faucet is closed
(`requestAirdrop` answers 410), so that funding step is manual: one captcha. Phantom or
Solflare set to Devnet can sign instead. Devnet SOL has no value.

## Verification

The on-chain record is `MONEYLOCK/v1|KIND=LOT|ID=…|STATUS=…|AMT=…|SHA256=…`.
`verify_attestation` re-reads it and recomputes the hash from the batch data. No personal or
commercial identifier is written on-chain: only a lot id, a status, an amount and a hash.

## Privacy

The site carries no visitor accounts, no analytics, no cookies and no server. Model calls go
from the visitor's browser to the provider the visitor chose. Nothing typed in the assistant
is stored on the site.

## Licence

The runtime in `runtime/` is Apache 2.0, copied from the challenge's `agentify-website` skill
(see `runtime/LICENSE.txt`). Everything else in this folder is NiceFarm's.
