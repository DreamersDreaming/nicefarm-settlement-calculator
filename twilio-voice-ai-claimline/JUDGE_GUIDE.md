# Judge guide — ClaimLine in three minutes

**Track 1 · The Voice AI Agent** · NiceFarm · https://dreamersdreaming.github.io/nicefarm-settlement-calculator/twilio-voice-ai-claimline/

## What to look at first

1. **Open the live demo** (link above). Press **▶ Start call** and type (or speak, in Chrome/Edge):
   - `Claim on NF-1042 — 6 kilos short.`
   - `yes`
   → Sori reads the arithmetic (`6 kg × ₩16,000 = ₩96,000 credit`, tolerance 1.5% exceeded), updates the net settlement from ₩3,532,800 to ₩3,436,800 and files **CLM-0001**. The right column shows the ledger card, the computation, the policy badge and the tool trace.
2. **Press a demo chip** — e.g. *Above approval limit*, *Grade mismatch*, *Barge-in correction*, *Paid order*, *Food safety*, *Keypad lookup*. The chips replay the exact 17 golden scenarios the test-suite asserts.
3. **Read the Twilio path** — `claimline/server.py`, `claimline/relay.py`, `claimline/twiml.py` implement `<Connect><ConversationRelay>` + the documented WebSocket message contract. `tools/simulate_twilio_call.py` drives a full call over the real WebSocket route with a fake Twilio client.

## Why this is more than a support bot

| Judging criterion | What ClaimLine does |
| --- | --- |
| **Technological Implementation** | Twilio Conversation Relay implemented directly: `<Connect><ConversationRelay>` TwiML (turn detection, DTMF, interruptible, applicationReconnect), streamed `text` tokens with `last`, `interrupt` abort, DTMF keypad flow, `end` + `handoffData`, `X-Twilio-Signature` validation on webhook and WebSocket upgrade, reconnect-safe sessions, caller-silence prompt, outbound-call trigger. 66 Python tests + 17/17 JS parity + headless-browser UI check. |
| **Design** | Voice-first script: one question per turn, arithmetic read back before confirmation, keypad fallback, repeat & explain, “Sorry, I didn’t catch that. <the exact question again>”, graceful handling of paid orders and food-safety mentions. |
| **Potential Impact** | Produce settlement desks get after-hours calls about short deliveries, grade downgrades and damaged boxes. Sori resolves the deterministic cases on the call (≤ ₩150,000) and routes the rest with a reference and callback promise — no hold music, no invented numbers. |
| **Innovation / Idea** | *Verify-then-file*: the agent’s authority is a code policy, not a prompt. A caller can barge in with “actually it’s short weight, 8 kilos” and the engine recomputes; an optional LLM may only propose understanding and can never change an amount. |
| **Presentation** | The live demo shows the transcript, the order ledger, the computation, the ticket and the tool trace side by side; the 3-minute video script opens on a live call in the first 10–15 seconds. |

## Spreadsheet of what is real

| Claim | Evidence |
| --- | --- |
| Engine + policy + math identical on server (Python) and static demo (JS) | `python3 tools/parity_check.py` → `PARITY OK: 17/17 scenarios` |
| 17 scripted conversations behave as specified | `python3 -m unittest discover -s tests -t .` (66 tests) · `bun tools/js_scenarios.js` (17/17) · `python3 tools/web_check.py` (browser 17/17) |
| Twilio Conversation Relay message contract | `tests/test_relay_ws.py` over FastAPI’s real WebSocket route: setup/prompt/dtmf/interrupt/reconnect/end+handoffData/idle/signature |
| TwiML + signature validation | `tests/test_twiml.py`, `tests/test_http_api.py` |
| Outbound call trigger | `tests/test_http_api.py::test_outbound_call_places_call_via_twilio_api` against a mock Twilio REST endpoint |
| LLM adapter guard-rails | `tests/test_llm_and_outbound.py` (Anthropic/OpenAI/Gemini request shapes, key stripping, failure fallback), `tests/test_engine.py::EngineLLMAssistTest` |
| Twilio number + live phone call | **Not attached yet** — no paid number was purchased. `POST /twiml` + `WS /ws` are ready; hookup checklist in `SUBMISSION.md`. |
| LLM live run | **Not run** — no funded key on the build host (Anthropic: `credit balance is too low`). Demo brain is deterministic NLU; adapter is tested with mocks. |
| Video | Script in `VIDEO_SCRIPT.md`; recording/YouTube upload pending. |

## Reproduce locally

```bash
git clone https://github.com/DreamersDreaming/nicefarm-settlement-calculator.git
cd nicefarm-settlement-calculator/twilio-voice-ai-claimline
python3 -m unittest discover -s tests -t .          # 66 tests
python3 tools/parity_check.py                        # Python ↔ JS parity (needs bun or node)
python3 -m claimline.cli --scenario barge-in-correction
python3 -m claimline.server &                        # http://127.0.0.1:8000
python3 tools/simulate_twilio_call.py --url http://127.0.0.1:8000 --all
```
