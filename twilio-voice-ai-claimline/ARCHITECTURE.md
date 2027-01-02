# ClaimLine architecture

## 1. Overview

```
 ┌────────────┐   PSTN call    ┌──────────────────┐   POST /twiml   ┌─────────────────────────┐
 │   Caller   │───────────────▶│  Twilio number   │────────────────▶│   ClaimLine server       │
 │  (buyer)   │                └──────────────────┘◀────────────────│  (FastAPI + uvicorn)     │
 └────────────┘                         │  TwiML: <Connect><ConversationRelay url="wss://…/ws">   │
                                        ▼                          └────────────┬────────────┘
                         ┌──────────────────────────────┐                        │
                         │  Twilio Conversation Relay   │   WS /ws  JSON         │
                         │  STT (Deepgram) · TTS (ElevenLabs) · turn detection · barge-in · DTMF │
                         └──────────────────────────────┘◀──────────────────────▶│
                                        │                                        │
                                        │  Twilio sends: setup · prompt · dtmf    │
                                        │               interrupt · error · end   │
                                        │  We send:      text tokens · end        │
                                        ▼                                        ▼
                                                                    ┌──────────────────────────┐
                                                                    │ ClaimLine engine          │
                                                                    │  NLU → slots → state      │
                                                                    │  domain.compute_claim()   │
                                                                    │  policy → TicketStore     │
                                                                    └──────────────────────────┘
                                                                       ▲ optional LLM assist
                                                                       │ (intent + slots only)
                                                                   llm.py (Anthropic/OpenAI/Gemini)

 Static live demo (GitHub Pages)      engine.js  ← same rules, same fixtures, parity-checked
 Browser: Web Speech API / text / DTMF / 17 demo calls; no server required.
```

Twilio Agent Connect (TAC) exposes the same three voice routes (`/twiml`, `/ws`,
`/conversation-relay-callback`) and wraps Conversation Relay beneath them. ClaimLine
implements that shape directly with zero Twilio SDK dependency, so it works standalone
or can be placed behind TAC unchanged. Inbound and outbound voice are both supported:
inbound via the number's Voice webhook → `/twiml`; outbound via `POST /api/outbound-call`
→ Twilio Calls API with `Url=<PUBLIC_BASE_URL>/twiml`.

## 2. Twilio Conversation Relay contract implemented (`claimline/relay.py`)

Reference: https://www.twilio.com/docs/voice/conversationrelay/websocket-messages

| Direction | Message | Handling |
| --- | --- | --- |
| Twilio → app | `setup` | creates the engine (or, on `connectionType="reconnect"`, reattaches the existing `sessionId` engine without re-greeting). Greeting is then streamed as `text` tokens. |
| Twilio → app | `prompt` (`voicePrompt`, `lang`, `last`) | `last=false` partials are only logged. On `last=true` the engine handles the turn; reply is streamed back word by word. |
| Twilio → app | `dtmf` (`digit`) | keypad: `1` claim / `2` status at the start; then 4 digits = order number (e.g. `1-0-4-2` → NF-1042); at confirmation `1` = file, `2` = cancel. |
| Twilio → app | `interrupt` (`utteranceUntilInterrupt`, `durationUntilInterruptMs`) | sets the stream cancel flag immediately (bypasses the turn queue), aborts remaining tokens; engine state is untouched so the next prompt corrects or continues. |
| Twilio → app | `error` | logged to the session trace. |
| Twilio → app | `end` | stops the worker; the session leaves the registry. |
| app → Twilio | `{"type":"text","token":…,"last":…,"interruptible":true}` | one token per word (trailing space) with `last:true` on the final word. |
| app → Twilio | `{"type":"end","handoffData":"{…}"}` | optional (enabled by `RELAY_END_DELAY_MS`): reason code, outcome, ticket reference. Returned via the `<Connect action>` callback → `/conversation-relay-callback`. |

Concurrency: the WebSocket receive loop stays responsive — `interrupt` is processed
inline, every other message goes through an ordered `asyncio.Queue` consumed by a
per-session worker. Sends are serialized with an `asyncio.Lock`. Sessions live in
`app.state.sessions` keyed by `sessionId` so `applicationReconnect` can reattach.

Signature validation (`claimline/twiml.py`) is stdlib HMAC-SHA1 exactly as Twilio
documents: webhook = URL + sorted `key+value` of the form body; WebSocket upgrade =
the literal `wss://…/ws` URL from the TwiML `url` attribute with no params. Enabled
whenever `TWILIO_AUTH_TOKEN` is set; refused with HTTP 403 / WS close 1008 otherwise.

TwiML attributes emitted: `language`, `ttsProvider` (ElevenLabs), `ttsLanguage`,
`transcriptionProvider` (Deepgram), `transcriptionLanguage`, `interruptible="any"`,
`dtmfDetection="true"`, `turnDetection="true"`, `speechTimeout="auto"`,
`reportInputDuringAgentSpeech="speech"`, `ignoreBackchannel="true"`,
`applicationReconnect="true"`, `hints`, and `<Parameter name="desk" value="claimline">`.
No `welcomeGreeting` is set: the engine owns the greeting and streams it on `setup`
so the dialogue state and the first uttered sentence can never disagree.

## 3. Dialogue state machine (`claimline/engine.py` ≡ `engine.js`)

States: `start → need_order → need_intent / need_claim_type / need_grade / need_quantity → need_confirm → ended | open`

```
 start ──order given, no intent──▶ need_intent ──"claim"──▶ (order paid?) ──▶ need_confirm (accounts review)
   │                                   │
   │ claim                             └─"status"──▶ open  (settlement summary)
   ▼
 need_order ──▶ [lookup fails → ask again]
   │ found
   ▼
 need_claim_type ──short_weight──▶ need_quantity ─┐
        │              grade_mismatch─▶ need_grade ├──▶ compute_claim ─▶ policy
        │              damaged───────▶ need_quantity ┘        │
        │                                                    ├─ within_tolerance → open (no credit)
        │                                                    ├─ no_discrepancy → open
        │                                                    ├─ out_of_range → escalate ticket → ended
        │                                                    └─ auto_approve / senior_review
        │                                                                     ▼
        │                                                                  need_confirm
        │                                                                   ├─ yes / dtmf 1 → file ticket → ended
        │                                                                   ├─ no  / dtmf 2 → cancelled → open
        │                                                                   ├─ new slot ("actually…") → recompute & re-ask
        │                                                                   └─ repeat / explain → restate, stay
        ▼
 global overrides (any state): repeat · human → callback ticket (ended) · sensitive → food-safety escalation (ended)
                               · goodbye · greeting · unclear → "Sorry, I didn't catch that. <reprompt>"
```

Intents: `claim · status · confirm · deny · human · sensitive · repeat · explain · goodbye · greeting · order_only · unknown` (+ `dtmf` turns).

### Tools / trace

Every turn appends to `engine.trace` (rendered in the demo’s **Tool trace** panel and
returned by `/api/session/{id}`):

`session` · `intent` · `nlu` · `slot` · `lookup_order` · `compute_claim` · `policy_check` · `file_ticket` · `interrupt` · `idle_prompt` · `dtmf` · `setup` · `stream`

### Deterministic NLU (`claimline/nlu.py`)

- number words (`three boxes` → `3 boxes`, `twenty four kilos` → `24 kilos`)
- order ids: `NF-1042`, `nf 1042`, `N F 1042`, `order 1042`, `NiceFarm 1042`; a bare 4-digit number is accepted only while the agent is asking for the order (or via DTMF)
- claim type = latest mentioned of `damaged | short_weight | grade_mismatch`, so barge-in corrections override the previous claim
- quantities: kg / boxes tied to units; a bare number is accepted only when a quantity question is pending
- grades: `grade A`, `arrived as grade B`, `special`; a lone article “a” is never treated as a grade
- intents by explicit regex sets; confirm/deny only inside `need_confirm`

### LLM adapter (`claimline/llm.py`) — optional, guard-railed

When `LLM_PROVIDER` is set, the adapter is consulted only if the deterministic parser
returns `unknown`, `order_only`, or a `claim` with no type. It returns strict JSON
(`intent`, `claim_type`, `order_id`, `short_kg`, `damaged_boxes`, `damaged_kg`,
`observed_grade`, `affected_kg`, `confidence`). The engine:

- drops every other key (e.g. a model-supplied `adjustment_krw` is ignored),
- accepts numeric slots only where the deterministic parser found nothing,
- still calls `domain.compute_claim()` for every amount,
- silently falls back on HTTP error, timeout or malformed JSON.

No funded LLM key was available on the build host (Anthropic API returned `credit balance is too low`), so the demo runs on the deterministic NLU; the adapter is covered by mock-provider tests.

## 4. Domain math and policy (`claimline/domain.py` ≡ `computeClaim` in `engine.js`)

For an order with grade price `p_g`, delivered kg `Q`, fee rate `f`:

```
gross   = round_half_up(Q × p_g)
fee     = round_half_up(gross × f)
payout  = gross − fee                       # net settlement at current grade

short_weight:  tol_kg = round2(Q × 1.5%) ; pct = round2(short_kg / Q × 100)
               short_kg ≤ tol_kg            → within_tolerance  (credit 0)
               short_kg > Q                 → out_of_range       (escalate)
               else credit = round_half_up(short_kg × p_g)

grade_mismatch: diff = p_g − p_observed ; kg = affected_kg ?? Q
               diff ≤ 0                     → no_discrepancy
               kg > Q                       → out_of_range
               else credit = round_half_up(diff × kg)

damaged:       kg = boxes × kg_per_box  (or damaged_kg) ; kg > Q → out_of_range
               credit = round_half_up(kg × p_g)

revised_payout = payout − credit
policy: credit ≤ ₩150,000 → auto_approve ; else senior_review
paid orders → accounts review ticket (no automatic adjustment)
```

Ticket record: `{reference: "CLM-0001", type, order_id, status, adjustment_krw, revised_payout_krw, created_at}` — order ids and amounts only; **caller phone numbers from `setup` are never stored**.

## 5. Repository & ports

| Layer | Python (Twilio server) | JavaScript (static live demo) |
| --- | --- | --- |
| NLU | `claimline/nlu.py` | `engine.js` `parseUtterance` |
| Dialogue | `claimline/engine.py` `ClaimEngine` | `engine.js` `createEngine` |
| Math | `claimline/domain.py` `compute_claim` | `engine.js` `computeClaim` |
| Voice transport | `claimline/relay.py` (Conversation Relay WS) | `app.js` Web Speech API (browser mic/TTS) + text + DTMF |
| Session UI | `/api/session/{id}` | transcript bubbles, order card, calc card, ticket card, tool trace |

Shared contract: `data/orders.json` (orders + policy) and `fixtures/scenarios.json`
(17 golden scripts). `tools/parity_check.py` runs both engines on the scenarios and
requires identical reply strings, states, intents and ticket fields.

## 6. Robustness & deployment notes

- **Reconnect**: `applicationReconnect="true"`; `setup` with `connectionType="reconnect"` reattaches the session by `sessionId`. Registry keeps up to 300 sessions.
- **Silence**: `RELAY_IDLE_SECONDS` triggers a single “Are you still there? <question>” prompt.
- **Barge-in**: interrupt aborts the token stream mid-sentence; state never advances on a truncated reply.
- **Persistence**: `TICKET_STORE_PATH` appends JSONL; sequence resumes from the last reference after restart.
- **Outbound calls**: `claimline/outbound.py` calls `POST https://api.twilio.com/2010-04-01/Accounts/{sid}/Calls.json` (Basic auth, form-encoded `To`, `From`, `Url`, `Method`). E.164 validation; `503 twilio_not_configured` without credentials; `400` for non-E.164 destinations.
- **Public exposure**: Twilio needs HTTPS/WSS. Any small container host works; for a laptop demo use `cloudflared tunnel --url http://localhost:8000` and set `PUBLIC_BASE_URL` to the tunnel's https URL.
- **No secrets in repo**: `.env.example` only; `.env`, `var/`, `__pycache__` are gitignored.
