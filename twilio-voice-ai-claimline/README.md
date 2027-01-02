# ClaimLine — NiceFarm Voice Claim Desk

**Twilio Voice AI Hackathon · Track 1: The Voice AI Agent** · entrant **NiceFarm** · MIT

> A voice agent for an after-hours produce settlement desk. Sori answers the call, recalculates the claim from the order ledger, applies desk policy, and files a ticket — or escalates it — before the caller hangs up. Every number comes from code, never from a language model.

- **Live browser demo (GitHub Pages):** https://dreamersdreaming.github.io/nicefarm-settlement-calculator/twilio-voice-ai-claimline/
- **Source:** https://github.com/DreamersDreaming/nicefarm-settlement-calculator/tree/main/twilio-voice-ai-claimline
- **Architecture:** [`ARCHITECTURE.md`](ARCHITECTURE.md) · **Judge walkthrough:** [`JUDGE_GUIDE.md`](JUDGE_GUIDE.md) · **Video script:** [`VIDEO_SCRIPT.md`](VIDEO_SCRIPT.md) · **Devpost form copy:** [`SUBMISSION.md`](SUBMISSION.md)

---

## What it does

A produce buyer calls NiceFarm’s settlement line about an invoice. Sori (the desk persona):

1. **Finds the order** — by voice (“N F 1042”) or keypad DTMF (`1-0-4-2`).
2. **Understands the claim** — short weight, grade mismatch, damaged boxes, or a settlement-status question.
3. **Verifies it with deterministic ledger math** (see policy below) and reads the arithmetic back.
4. **Files, cancels, or escalates** — an approved claim gets a reference (`CLM-0001`) on the call; anything above the desk’s authority, an already-paid settlement, a caller asking for a person, or a food-safety mention becomes a review / callback ticket.
5. **Keeps the conversation real** — barge-in corrections (“actually it’s short weight, 8 kilos”), repeat & explain, unclear speech reprompt, caller silence prompt, confirmation by voice or keypad, and reconnect-safe session state.

### Desk policy (code, not prompt)

| Rule | Value | Where |
| --- | --- | --- |
| Net settlement | `delivered_kg × grade price − 8% consignment commission` | `claimline/domain.py`, `engine.js` |
| Short weight | shortfall ≤ **1.5%** of delivered kg → no credit (weighing tolerance); above → `short_kg × unit price` | `compute_claim` |
| Grade mismatch | `(invoiced grade price − observed grade price) × affected kg` (default: full order) | `compute_claim` |
| Damaged boxes | `boxes × kg_per_box × unit price` (or damaged kg directly) | `compute_claim` |
| Auto-approval limit | credit ≤ **₩150,000** → filed as `approved` on the call | `compute_claim` |
| Above limit / paid order | `pending_review` ticket, one-business-day callback promise | `claimline/engine.py` |
| Food safety / illness / legal | immediate human escalation, **no money computed** | `claimline/engine.py` |

### Seeded demo orders (`data/orders.json`)

| Order | Crop / grade | Kg | Unit price | Gross | Net settlement | Settles |
| --- | --- | ---: | ---: | ---: | ---: | --- |
| NF-1042 | Strawberry · Special | 240 | ₩16,000/kg | ₩3,840,000 | ₩3,532,800 | 2027-01-06 |
| NF-1045 | Spinach · Special | 120 | ₩3,000/kg | ₩360,000 | ₩331,200 | 2027-01-08 |
| NF-1049 | Apple · A | 300 | ₩3,500/kg | ₩1,050,000 | ₩966,000 | 2027-01-07 |
| NF-1051 | Shine Muscat · Special | 100 | ₩12,000/kg | ₩1,200,000 | ₩1,104,000 | 2027-01-12 |
| NF-1053 | Cherry Tomato · A | 180 | ₩5,000/kg | ₩900,000 | ₩828,000 | 2027-01-09 |
| NF-1039 | Strawberry · Special | 200 | ₩15,500/kg | ₩3,100,000 | ₩2,852,000 | paid 2026-12-26 |

Data is fictional demo data (buyers, orders) — no personal information.

---

## How Twilio is used

**Twilio Conversation Relay** (the Twilio primitive the hackathon names: “Conversation Relay or Agent Connect (recommended), or Media Streams or Elastic SIP Trunking”).

```
Caller ──▶ Twilio number ──▶ POST /twiml ──▶ <Connect><ConversationRelay url="wss://…/ws" …>
                                                  │
                     STT (Deepgram) + TTS (ElevenLabs) + turn-taking by Twilio
                                                  │
                                    WS /ws  ◀── JSON ──▶  ClaimLine server (Python)
                                    setup · prompt · dtmf · interrupt · error · end
                                    text tokens (streamed, interruptible) · end (+handoffData)
                                                  │
                                    ClaimLine engine → ledger math → ticket store
```

- `POST /twiml` returns TwiML that connects the call to Conversation Relay with `turnDetection="true"`, `interruptible="any"`, `dtmfDetection="true"`, `speechTimeout="auto"`, `reportInputDuringAgentSpeech="speech"`, `ignoreBackchannel="true"`, `applicationReconnect="true"` and recognition hints.
- `WS /ws` implements the documented Conversation Relay message contract:
  - in: `setup` (incl. `connectionType="reconnect"` + `reconnectAttempt`), `prompt` (`last=false` partials ignored, `last=true` turn), `dtmf`, `interrupt`, `error`, `end`
  - out: `text` tokens streamed word by word with `last`/`interruptible`, and `end` with JSON `handoffData` when a call finishes
  - **barge-in**: an `interrupt` immediately aborts the in-flight token stream; state is preserved so the next `prompt` continues or overrides the claim correctly
  - **reconnect**: sessions are keyed by `sessionId`; a reconnect `setup` reattaches the same engine without re-greeting and resumes from the buffered prompt
  - **caller silence**: optional idle timer streams “Are you still there? …” with the pending question
  - **signature validation**: `X-Twilio-Signature` is checked on both the HTTP webhook and the WebSocket upgrade (the `wss://` URL from TwiML is what Twilio signs) when `TWILIO_AUTH_TOKEN` is set
- Same three voice routes as Twilio Agent Connect (`/twiml`, `/ws`, `/conversation-relay-callback`), so TAC can sit on top of the same engine if desired.
- **Outbound call trigger** (the other half of the hackathon’s testing requirement): `POST /api/outbound-call {"to": "+1…"}` places a real call through the Twilio Calls API with `Url=PUBLIC_BASE_URL/twiml`, so a judge can hear Sori on their own phone. It returns `503 twilio_not_configured` until Twilio credentials exist — it never fakes a call.
- `POST /conversation-relay-callback` receives the `<Connect action>` callback with `handoffData` and ends the call cleanly.

### Current Twilio wiring status (read this before judging)

| Item | Status |
| --- | --- |
| Conversation Relay protocol implementation | ✅ built + tested end-to-end against a fake Twilio client over the real WebSocket route |
| TwiML endpoint + signature validation | ✅ built + tested |
| Outbound call trigger (`/api/outbound-call`) | ✅ built + tested against a mock Twilio REST API; activates with credentials |
| Twilio account / promo code / phone number | ⛔ **not attached yet** — no paid number was purchased for this build. A free Twilio trial can’t use Conversation Relay without the hackathon’s free $25 promo code, and a number must be provisioned. See [`SUBMISSION.md`](SUBMISSION.md) for the 10-minute hookup checklist. |
| Live phone number to dial | ⛔ pending the step above. The server must be reachable at a public `https://` + `wss://` URL (any small host, or `cloudflared tunnel --url http://localhost:8000` for a demo). |

---

## What is verified vs. honest limitations

- **Live demo on GitHub Pages runs the identical engine in JavaScript** (`engine.js`). Press *Start call* and type / speak (Web Speech API in Chrome/Edge), use the DTMF keypad, or play any of the 17 demo calls. No audio leaves the page.
- **Two engines, one behaviour**: Python (`claimline/` for Twilio) and JavaScript (`engine.js` for the static demo) run the same 17 golden scenarios in `fixtures/scenarios.json`; `tools/parity_check.py` compares **every reply string, state, intent and ticket field byte-for-byte**.
- **No funded LLM key at build time.** The Anthropic key available on the build host answered `HTTP 400: Your credit balance is too low`, and no OpenAI/Gemini API key exists. So the recorded / demo brain is the **deterministic English NLU** (`claimline/nlu.py`, mirrored in `engine.js`) — it is not described as an LLM.
- **LLM adapter is real and tested, not exercised live**: `claimline/llm.py` supports Anthropic, OpenAI and Gemini through the standard library. It may only *propose* intent + slots as strict JSON; the engine validates against a whitelist and **always computes money itself**. Mock-provider tests cover request shape, JSON parsing, key stripping (`adjustment_krw` is dropped) and failure fallback. Enable with `LLM_PROVIDER=anthropic|openai|gemini` + key.
- **Demo video**: script ready in [`VIDEO_SCRIPT.md`](VIDEO_SCRIPT.md) (< 3 minutes, live call in the first 10–15 seconds per Devpost guidance); recording + YouTube upload pending.

---

## Repository layout

```
twilio-voice-ai-claimline/
├── index.html · styles.css · app.js     static live demo (GitHub Pages) — Web Speech + text + DTMF + 17 demo calls
├── engine.js                            JS twin of the dialogue engine + ledger math (same behaviour as Python)
├── data/orders.json                     seeded demo orders & desk policy
├── fixtures/scenarios.json              17 golden call scripts (assert states, intents, ticket fields, key phrases)
├── claimline/                           Python backend
│   ├── domain.py                        settlement + claim arithmetic, policy
│   ├── nlu.py                           deterministic English NLU (intent + slots)
│   ├── engine.py                        dialogue state machine + optional LLM assist
│   ├── relay.py                         Twilio Conversation Relay WebSocket session (streaming, interrupt, reconnect, idle, end)
│   ├── twiml.py                         TwiML builder + Twilio signature validation
│   ├── llm.py                           optional Anthropic / OpenAI / Gemini adapter (stdlib urllib)
│   ├── outbound.py                      Twilio Calls API outbound-call trigger
│   ├── store.py                         JSONL ticket store
│   ├── server.py                        FastAPI app (routes below)
│   └── cli.py                           text simulator (no Twilio needed)
├── tests/                               66 unittest cases (domain, NLU, engine, HTTP API, Twilio signature, WebSocket relay, LLM adapter, outbound, parity)
├── tools/
│   ├── js_scenarios.js                  runs the 17 scenarios on the JS engine (bun)
│   ├── scenario_dump.py                 Python transcript dump
│   ├── parity_check.py                  Python vs JS byte-for-byte parity
│   ├── simulate_twilio_call.py          fake-Twilio WebSocket client for a running server
│   └── web_check.py                     headless Chromium UI + browser-engine check + screenshots
└── docs/screenshots/                    live demo screenshots (desktop / DTMF / mobile)
```

### HTTP / WebSocket API

| Method | Path | Purpose |
| --- | --- | --- |
| POST | `/twiml` (alias `/twilio/voice`) | Twilio Voice webhook → `<Connect><ConversationRelay>` TwiML |
| WS | `/ws` | Conversation Relay JSON protocol |
| POST | `/conversation-relay-callback` | `<Connect action>` callback (`HandoffData`) |
| GET | `/health` | status, LLM/Twilio configuration flags |
| GET | `/api/orders`, `/api/orders/{id}` | demo ledger with settlement preview |
| POST | `/api/simulate` | run a list of caller turns through a fresh engine (no Twilio needed) |
| POST | `/api/outbound-call` | trigger an outbound Twilio call to `{"to": "+1…"}` |
| GET | `/api/session/{sessionId}` | transcript, tool trace, ticket of a live session |
| GET | `/` | static browser demo |

---

## Quick start

### 1) Browser demo (zero install)

```bash
# any static server from this folder
python3 -m http.server 8080
# open http://localhost:8080/  — or use the GitHub Pages URL above
```

### 2) Text simulator

```bash
python3 -m claimline.cli --list
python3 -m claimline.cli --scenario short-weight-auto-approve
python3 -m claimline.cli --say "Claim on NF-1042 — 6 kilos short." --say "yes"
```

### 3) Server (FastAPI + uvicorn)

```bash
pip install -r requirements.txt        # fastapi, uvicorn, websockets (no Twilio SDK needed)
python3 -m claimline.server            # http://127.0.0.1:8000
curl -s http://127.0.0.1:8000/health
# drive a full call through the real WebSocket protocol with the fake-Twilio client:
python3 tools/simulate_twilio_call.py --url http://127.0.0.1:8000 --scenario short-weight-auto-approve
```

### 4) Tests

```bash
python3 -m unittest discover -s tests -t .   # 66 tests: domain, NLU, engine, HTTP, TwiML, WebSocket protocol, LLM adapter, outbound, parity
bun tools/js_scenarios.js                     # 17/17 on the JS engine (or: node tools/js_scenarios.js if node is available)
python3 tools/parity_check.py                 # Python ↔ JavaScript byte-for-byte parity
python3 tools/web_check.py                    # headless Chromium: browser engine 17/17, UI flows, screenshots
```

---

## Connecting a Twilio number (when the account exists)

1. Create a free Twilio trial account (no credit card) and request the hackathon’s **$25 promo code** (form in the official rules; processing is paused Dec 23 – Jan 4, request by **Jan 22, 2027 12:00 PT**). Redeem it when upgrading the trial — trial accounts can’t use Conversation Relay.
2. Complete the Conversation Relay onboarding in the console and accept the Predictive & Generative AI/ML Features Addendum.
3. Run the server on a public HTTPS host (Certificate required; Twilio requires `wss://`), e.g. `PUBLIC_BASE_URL=https://your-host.example python3 -m claimline.server`.
4. Set environment variables (see `.env.example`): `TWILIO_AUTH_TOKEN`, `TWILIO_ACCOUNT_SID`, `TWILIO_CALLER_ID`, `PUBLIC_BASE_URL`.
5. Buy/claim a voice number and set its **Voice webhook** to `POST https://your-host.example/twiml`.
6. Call the number — or `POST /api/outbound-call {"to": "<judge number>"}` — and record the video with the live call in the first 10–15 seconds.

## Environment variables

| Variable | Default | Meaning |
| --- | --- | --- |
| `PORT` | `8000` | server port |
| `PUBLIC_BASE_URL` | request host | public `https://` origin (used for TwiML `wss://` url, action callback, signature URL, outbound `Url`) |
| `PUBLIC_WS_URL` | derived | override the Conversation Relay `wss://…/ws` URL |
| `TWILIO_AUTH_TOKEN` | unset | enables `X-Twilio-Signature` validation (webhook + WebSocket) |
| `TWILIO_ACCOUNT_SID` · `TWILIO_CALLER_ID` | unset | needed with the auth token for `/api/outbound-call` |
| `RELAY_TOKEN_DELAY_MS` | `0` | optional delay between streamed `text` tokens |
| `RELAY_END_DELAY_MS` | unset | if set, send `{"type":"end","handoffData":…}` that many ms after a call finishes (otherwise Twilio hangs up) |
| `RELAY_IDLE_SECONDS` | `0` | if >0, re-prompt once after this much caller silence |
| `LLM_PROVIDER` | `none` | `anthropic` \| `openai` \| `gemini` — enables the optional understanding assistant |
| `LLM_MODEL` · `LLM_API_KEY` (or `ANTHROPIC_API_KEY` / `OPENAI_API_KEY` / `GEMINI_API_KEY`) | — | adapter settings |
| `TICKET_STORE_PATH` | in-memory | JSONL file for tickets (no phone numbers stored) |

## License

MIT — see [`LICENSE`](LICENSE) and the repository root `LICENSE`. © 2026 NiceFarm (좋은농장).
