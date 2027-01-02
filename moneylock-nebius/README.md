# MoneyLock Settlement Analyst × Nebius Token Factory

**Nebius AI Builder Hackathon entry** · 좋은농장(NiceFarm) · MoneyLock (머니락)

- Live demo: <https://dreamersdreaming.github.io/nicefarm-settlement-calculator/moneylock-nebius/>
- Parent repository: <https://github.com/DreamersDreaming/nicefarm-settlement-calculator>
- License: MIT (see repository root `LICENSE`)

## What it does

MoneyLock verifies agricultural settlement documents: it reconciles the **settlement statement,
tax invoice and bank deposit** of a produce lot and issues one of four verdicts —
`PASS / REVIEW / HOLD / CONFLICT` — with the amounts and reasons behind it.

This page adds a **Nebius Token Factory** analyst on top of the deterministic verdict engine:

1. The rule engine (`moneylock/verdict/v1`) computes every verdict, amount, ratio and advance figure.
   It is pure and deterministic: same input, same output, re-runnable by any third party.
2. The page builds a **facts pack** (JSON) from the batch snapshot (`data/lots.json`) and sends it to
   a Nebius Token Factory chat model with a system prompt that forbids recalculating or inventing.
3. The model writes a Korean **settlement review memo** for the whole batch or for one lot, and
   answers free-form questions such as “왜 S-1106-C가 보류인가요?” strictly from the facts pack.

The design boundary is deliberate: **the LLM never does money arithmetic.**
If the model and the engine disagree, the engine wins.

## Why Nebius Token Factory

- OpenAI-compatible endpoint: `https://api.tokenfactory.nebius.com/v1`
- `GET /models` — the page discovers the model list live after a key is entered
- `POST /chat/completions` — Korean review memo and Q&A (`temperature 0.2`, `max_tokens 1200`)
- **BYOK from the browser**: the key is sent only to `api.tokenfactory.nebius.com`; there is no
  backend server and no analytics. Storage in `localStorage` is opt-in (checkbox).

### Minimal API call used by the page

```bash
curl -s https://api.tokenfactory.nebius.com/v1/chat/completions \
  -H "Authorization: Bearer $NEBIUS_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "model": "<model-id from GET /v1/models>",
    "temperature": 0.2,
    "max_tokens": 1200,
    "messages": [
      {"role": "system", "content": "You are MoneyLock settlement review assistant..."},
      {"role": "user", "content": "<facts pack JSON + task>"}
    ]
  }'
```

## Demo data

`data/lots.json` is the same synthetic 5-lot batch used by the
[MoneyLock Attestation Site](../moneylock-agentic/):

| Lot | Item | Verdict | Invoiced (KRW) | Collected (KRW) | Advance (KRW) |
| --- | --- | --- | ---: | ---: | ---: |
| S-1105-A | Shine Muscat grapes | PASS | 4,800,000 | 4,700,000 | 2,350,000 |
| S-1106-B | Fuji apples | PASS | 6,000,000 | 5,700,000 | 2,850,000 |
| S-1106-C | Jeju mandarins | HOLD | 3,750,000 | 3,000,000 | 0 |
| S-1107-D | Cabbage | REVIEW | 2,800,000 | 2,800,000 | 0 |
| S-1108-E | Singo pears | CONFLICT | 3,120,000 | 0 | 0 |
| **Total** |  | 2 PASS / 3 held | **20,470,000** | 16,200,000 | **5,200,000** |

Every figure is invented for demonstration. No real counterparty, personal data, account number or
receivable is present.

## Architecture

```mermaid
flowchart LR
  A[data/lots.json<br/>verdict engine output] --> B[facts pack JSON]
  B --> C[Nebius Token Factory<br/>chat/completions]
  P[System prompt:<br/>quote only · no recalculation] --> C
  C --> D[Korean review memo<br/>Q&A]
  B --> E[Page UI: totals, verdict table]
```

- `index.html` — single page UI (BYOK panel, batch summary, verdict table, memo/Q&A)
- `app.js` — facts-pack builder, Token Factory client, rule-based fallback template
- `style.css` — layout
- `data/lots.json` — synthetic batch snapshot computed by `moneylock/verdict/v1`

## Run locally

```bash
git clone https://github.com/DreamersDreaming/nicefarm-settlement-calculator
cd nicefarm-settlement-calculator
python3 -m http.server 8000
# open http://localhost:8000/moneylock-nebius/
```

Then paste a Nebius Token Factory API key (Nebius Console → Token Factory → API keys) and press
**연결 확인 · 모델 불러오기**. Without a key the page runs in a rule-based **demo template** mode.

## Fallback and safety

- No API key or an API error → the page shows a deterministic memo template built only from the
  rule-engine numbers, clearly labelled as such.
- The model receives only the synthetic batch facts. It never receives API keys of third parties,
  customer names or personal data.
- Amounts, ratios and verdicts shown in the UI come from `data/lots.json`, not from the model output.
- The response shows prompt/completion token usage and latency for transparency.

## Submission text (Devpost)

See [`SUBMISSION.md`](./SUBMISSION.md) for the English Devpost description and a 3-minute demo
video script.

## Status

- [x] Deterministic verdict snapshot (`data/lots.json`, 5 lots, 2 PASS / 3 held)
- [x] Nebius Token Factory client (model discovery, chat completion, error fallback)
- [x] Hosted on GitHub Pages
- [ ] Live run with a Nebius Token Factory key (Nebius Builder Program credits pending —
      `$25 Token Factory` / `$25 Nebius AI Cloud`)
- [ ] 3-minute YouTube demo video (recording)
