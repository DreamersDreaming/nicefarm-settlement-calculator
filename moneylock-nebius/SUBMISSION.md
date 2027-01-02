# Devpost submission draft — Nebius AI Builder Hackathon

## Project name

MoneyLock Settlement Analyst — deterministic settlement verdicts, explained by Nebius Token Factory

## Elevator pitch (≤ 200 chars)

MoneyLock's rule engine reconciles produce settlement documents into PASS/REVIEW/HOLD/CONFLICT.
Nebius Token Factory turns those facts into a Korean credit-review memo — without ever touching the math.

## Inspiration

Produce buyers and agricultural cooperatives settle a shipment with three documents: a settlement
statement, a tax invoice, and a bank deposit. Returns, shrinkage and agreed offsets make the three
disagree — and that disagreement is why receivables financing stalls for small growers.
NiceFarm's MoneyLock already resolves that with a deterministic verdict engine. What a loan officer
still has to do by hand is the written review: summarizing what passed, what was held, why, and what
is missing. That is the part we handed to a Nebius Token Factory model.

## What it does

- Loads the synthetic 5-lot settlement batch and shows totals: KRW 20,470,000 invoiced, 2 PASS
  (KRW 10,800,000), KRW 9,670,000 (47.2%) automatically held, KRW 5,200,000 advance-eligible.
- Builds a facts pack JSON from the deterministic verdict output (`moneylock/verdict/v1`).
- Calls a Nebius Token Factory chat model to write a Korean review memo for the whole batch or a
  single lot, and answers questions strictly from the facts pack.
- Shows token usage, latency, and the exact JSON sent to the model.
- Works without a key in a rule-based template fallback mode.

## How we built it

- Static page (HTML/CSS/vanilla JS) hosted on GitHub Pages; no backend.
- OpenAI-compatible Nebius Token Factory endpoint: `GET /v1/models` for live model discovery and
  `POST /v1/chat/completions` (temperature 0.2, max_tokens 1200) for the memo and Q&A.
- Browser-side BYOK: the API key goes only to `api.tokenfactory.nebius.com`; optional storage in
  localStorage behind an explicit checkbox.
- Hard boundary: the LLM is instructed never to recalculate or change a verdict or an amount; all
  figures in the UI come from the deterministic snapshot, not from model output.
- `data/lots.json` is produced by the published deterministic engine (`moneylock/verdict/v1`,
  also used by the MoneyLock Attestation Site in the same repository).

## Challenges we ran into

- Keeping the LLM honest about money: solved by sending a closed facts pack and a system prompt that
  forbids recalculation and invention, and by rendering every number from the rule-engine snapshot.
- Working without a server: the Nebius endpoint is called directly from the browser (OpenAI-compatible
  CORS), with a rule-based fallback when no key is available.
- Model identifiers change; the page fetches `/v1/models` with the key and lets the user pick.

## Accomplishments we are proud of

- A clean separation: deterministic engine for facts, LLM for explanation only.
- A real, hosted, interactive demo with zero server infrastructure and zero personal data.
- Full transparency panel: facts JSON sent to the model, token counts, latency.

## What we learned

- LLMs are valuable for turning structured audit facts into readable Korean review memos; they are
  the wrong tool for the arithmetic behind a credit decision.
- A closed facts pack plus explicit “quote only” rules gives far more consistent memos.

## What's next

- Connect a production Nebius Token Factory key (Builder Program credits pending) and record the
  live demo video.
- Add English/Korean side-by-side memo output and batch-level export (PDF).
- Evaluate additional Nebius Token Factory models on memo consistency against the deterministic facts.

## Built with

`Nebius Token Factory`, `OpenAI-compatible API`, `JavaScript`, `HTML`, `CSS`, `GitHub Pages`

## Try it out

- Live demo: https://dreamersdreaming.github.io/nicefarm-settlement-calculator/moneylock-nebius/
- Code: https://github.com/DreamersDreaming/nicefarm-settlement-calculator/tree/main/moneylock-nebius
- Related: https://dreamersdreaming.github.io/nicefarm-settlement-calculator/moneylock-agentic/

## 3-minute demo video script

1. **0:00–0:25 — Problem.** Produce settlement: statement, tax invoice, bank deposit disagree
   because of returns, shrinkage and offsets. Show the 5-lot batch summary.
2. **0:25–0:55 — Rule engine first.** Walk the verdict table: S-1105-A PASS, S-1106-B PASS,
   S-1106-C HOLD (price spike + open dispute), S-1107-D REVIEW (volume anomaly),
   S-1108-E CONFLICT (missing deposit, weight mismatch). Totals: KRW 20.47M invoiced, KRW 9.67M held.
3. **0:55–1:25 — Connect Nebius Token Factory.** Paste key → model list loads from `/v1/models`.
4. **1:25–2:10 — Generate the batch memo.** Click “배치 전체 심사 메모 생성”. Show the Korean memo,
   then open the facts JSON panel and point out that every number matches the rule engine.
5. **2:10–2:40 — Ask a question.** “왜 S-1106-C가 보류인가요?” → model answers from the facts pack.
6. **2:40–3:00 — Boundary + next steps.** LLM never does the arithmetic; without a key the page falls
   back to a deterministic template. Closing: NiceFarm / MoneyLock.
