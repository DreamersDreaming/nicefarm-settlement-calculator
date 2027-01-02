# Devpost submission pack — ClaimLine (Twilio Voice AI Hackathon, Track 1)

**Official rules checked 2026-12-31** (twilio.devpost.com/rules + twilio.devpost.com):
- Submission period ends **Jan 25, 2027 5:00 PM PT = 2027-01-26 10:00 KST** (judging Feb 4–16, winners Feb 19, 2027 2:00 PM PT).
- Prizes: $30,000 total — Track 1 1st $7,500 · 2nd $3,000 · Track 2 1st $7,500 · 2nd $3,000 · 6 honorable mentions $1,500.
- Must build a real-time voice AI agent with **Twilio Conversation Relay or Agent Connect (recommended), or Media Streams or Elastic SIP Trunking** → ClaimLine uses **Conversation Relay** directly (same routes as Agent Connect).
- Must provide **a phone number to dial OR a trigger for an outbound call** to a judge’s number, plus free testing access → `/api/outbound-call` + `/twiml` are built; the Twilio number itself is **pending hookup** (see below).
- Public repo on GitHub/GitLab/Bitbucket **with an open-source license visible at the top of the repo page** → repo `DreamersDreaming/nicefarm-settlement-calculator` is public with MIT `LICENSE` at the root (GitHub shows “MIT license” in the About section) and a copy in this folder.
- Demo video **under 3 minutes, public on YouTube**, showing the project functioning; include the phone number used in the project; architecture diagram optional (we include one in `ARCHITECTURE.md`).
- Twilio account: free trial allowed, but **Conversation Relay is not available on trial** — entrants may request a **$25 promo code** via the credit request form (by Jan 22, 2027 12:00 PT; fulfillment paused Dec 23 – Jan 4).

## Submission fields (copy-paste ready)

| Field | Value |
| --- | --- |
| Project name | **ClaimLine — NiceFarm Voice Claim Desk** |
| Tagline | Voice claims that are verified before they’re filed. |
| Track | **Track 1: The Voice AI Agent** |
| Built with | Twilio Conversation Relay · TwiML · Twilio Programmable Voice (outbound) · Python (FastAPI, uvicorn, websockets) · JavaScript (Web Speech API) · Deepgram STT / ElevenLabs TTS (via Conversation Relay) |
| GitHub repository | https://github.com/DreamersDreaming/nicefarm-settlement-calculator/tree/main/twilio-voice-ai-claimline |
| Live demo (static, same engine) | https://dreamersdreaming.github.io/nicefarm-settlement-calculator/twilio-voice-ai-claimline/ |
| Architecture write-up | `twilio-voice-ai-claimline/ARCHITECTURE.md` |
| Demo video (≤ 3 min, YouTube) | **[paste YouTube link after upload — script: `VIDEO_SCRIPT.md`]** |
| Phone number used in the project | **[pending Twilio number — see hookup checklist]** |
| Outbound call trigger | `POST /api/outbound-call {"to": "+1…"}` (same server) |
| Testing instructions | Open the live demo → **Start call** → type or speak; or play any demo chip. Server: `python3 -m claimline.server`, then `python3 tools/simulate_twilio_call.py --url http://127.0.0.1:8000 --all`. No login required. |
| Entrant | NiceFarm (solo) |

## Text description (for the Devpost form)

### Inspiration

Produce never arrives exactly as invoiced. Buyers call the settlement desk after hours about a short load, a grade downgrade or a crushed pallet, and the answer is usually hold music. The desks that handle it do arithmetic in a spreadsheet, check a tolerance rule by memory, and often promise a number they can’t back up. We wanted a voice agent whose authority is explicit and whose numbers are impossible to make up.

### What it does

ClaimLine is Sori, the after-hours voice agent for NiceFarm’s produce settlement desk. A caller gives an order number by voice or keypad; Sori looks up the order, takes the claim (short weight, grade mismatch, damaged boxes) or answers a settlement-status question, **recalculates the settlement from the ledger**, applies desk policy, and reads the arithmetic back before filing anything. Under ₩150,000 Sori files an approved claim on the call with a reference; above the limit, on an already-paid settlement, or when the caller asks for a person or mentions illness, it opens a senior/accounts/callback ticket with a one-business-day promise and no invented figure. Shortfalls inside the 1.5% weighing tolerance get no credit, explained. Callers can interrupt mid-sentence and change the claim — Sori aborts the speech, recomputes and reads the new number. DTMF keypad entry, “repeat that”, “how did you get 96,000?”, unclear speech and caller silence all have defined paths.

### How we built it

- **Voice layer — Twilio Conversation Relay.** `POST /twiml` returns `<Connect><ConversationRelay url="wss://…/ws">` with turn detection, `interruptible="any"`, DTMF detection, `applicationReconnect`, hints, and no `welcomeGreeting` (the engine streams the greeting on `setup` so state and speech agree). `WS /ws` implements the documented message contract: `setup`, `prompt` (partials ignored until `last`), `dtmf`, `interrupt`, `error`, `end` in; streamed `text` tokens with `last` and `interruptible`, and `end` + `handoffData` out. `X-Twilio-Signature` is validated on the HTTP webhook and the WebSocket upgrade. Sessions are keyed by `sessionId` so a reconnect reattaches without re-greeting. An outbound trigger `POST /api/outbound-call` places a Twilio Calls API call to a judge’s number.
- **Brain — deterministic first.** An English NLU extracts intent and slots; the ledger (`claimline/domain.py`) computes every amount from a seeded 6-order dataset; a state machine (`claimline/engine.py`) owns the conversation. An optional LLM adapter (Anthropic / OpenAI / Gemini) may only propose intent and slots; the engine validates against a whitelist, drops anything else (including amounts), and always computes money itself. On the build host no funded LLM key was available (Anthropic: credit balance too low), so the recorded demo runs on the deterministic NLU and says so.
- **Live demo — zero-install.** `index.html` + `engine.js` run the identical engine in the browser with Web Speech API voice (Chrome/Edge), text input, DTMF keypad and 17 one-click demo calls. No audio leaves the page.
- **Verification.** 17 golden scenarios (`fixtures/scenarios.json`) run on both the Python and JavaScript engines with byte-for-byte parity; 66 Python tests cover domain math, NLU, the state machine, TwiML/signatures, the Conversation Relay WebSocket protocol (barge-in, reconnect, DTMF, silence, end+handoffData), the LLM adapter (mock providers) and outbound calls; a headless Chromium check drives the real page.

### Challenges

- Making barge-in safe: the receive loop must keep reading while TTS tokens stream, so interrupts bypass the ordered turn queue and abort the stream without touching dialogue state.
- The reconnect path: after a WebSocket drop Conversation Relay replays buffered prompts — reattaching the same `sessionId` engine and not re-greeting took a session registry.
- Keeping two engines (Python for Twilio, JS for the static demo) honest: shared data + fixtures + a parity check that fails on a single differing character.
- Keeping the agent’s authority explicit: a policy table in code, not prose in a prompt.

### Accomplishments

- A full six-turn claim call over the real Conversation Relay JSON protocol — including a barge-in correction, a DTMF order lookup, a reconnect, an idle prompt and `end` + `handoffData` — verified by tests.
- 17/17 golden scenarios pass identically on both engines.
- A voice agent that reads back the arithmetic before filing and never computes money outside the ledger.

### What we learned

Voice agents feel trustworthy when they know the limits of their authority. The interesting design work was not a bigger prompt; it was deciding, in code, when the agent may say yes, when it must ask a human, and how it shows its work to the caller.

### What’s next

- Attach the Twilio number (free trial + hackathon promo code) and record the video on a live phone call.
- Enable the LLM understanding assistant (Anthropic/OpenAI/Gemini) for long-tail phrasing behind the same ledger guardrails.
- Extend the ledger adapter from seeded orders to NiceFarm’s settlement sheet and add SMS confirmation via Twilio after filing.

## Hookup checklist (what remains before submission)

- [ ] **Twilio account + promo code** — create a free Twilio trial account (no card), complete the Conversation Relay onboarding and accept the AI/ML addendum, request the $25 promo code from the form in the official rules (by 2027-01-22 12:00 PT; processing pauses Dec 23 – Jan 4). Redeem on upgrade.
- [ ] **Provision a voice number** → set Voice webhook `POST https://<host>/twiml` (HTTPS/WSS required).
- [ ] **Deploy the server** to a public HTTPS host (Docker/Fly/Render/small VPS or `cloudflared tunnel --url http://localhost:8000` for a demo), with env: `PUBLIC_BASE_URL`, `TWILIO_AUTH_TOKEN`, `TWILIO_ACCOUNT_SID`, `TWILIO_CALLER_ID` (optional `LLM_PROVIDER` + key).
- [ ] **Verify live**: call the number; `POST /api/outbound-call {"to": "<your number>"}`; check `/health` shows `twilio_number_configured: true`.
- [ ] **Record the video** (`VIDEO_SCRIPT.md`, < 3:00, live call in the first 10–15 s), upload **publicly to YouTube**.
- [ ] **Devpost**: create the project for Twilio Voice AI Hackathon → Track 1 → paste the fields above, video link, phone number, repo URL, live demo URL → Submit (before **2027-01-26 10:00 KST**).
- [ ] Optional: confirm the repo’s About section shows the MIT license (https://github.com/DreamersDreaming/nicefarm-settlement-calculator).
