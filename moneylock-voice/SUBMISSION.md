# Devpost submission draft — Twilio Voice AI Hackathon

**Track:** Track 1 — Voice AI Agent
**Project:** MoneyLock Voice Desk — Korean settlement verdict support line for produce finance

## Tagline

Call a number, ask in Korean about a produce shipment's settlement verdict, get an answer whose
every number comes from a deterministic bank-grade rule engine — not from a language model.

## Inspiration

Produce cooperatives and buyers settle shipments with three documents (settlement statement, tax
invoice, bank deposit). Returns, shrinkage and offsets make them disagree, and that is why small
growers wait for working capital. NiceFarm's MoneyLock already resolves the disagreement with a
deterministic engine that outputs PASS / REVIEW / HOLD / CONFLICT. But the people who need the
answer are in a packing house or on a truck, not in front of a dashboard. A phone call is the
lowest-friction interface for them — and for the loan officers who serve them.

## What it does

- A caller dials a Twilio number and speaks Korean.
- The agent recognises a lot id (“S-1105-A”, or dictated as “에스 1105 에이”), verdict filters
  (“통과된 건”, “보류 건”, “검토 건”, “불일치 건”), “전체 요약”, and “선지급 가능 금액”.
- It answers with the verdict, the invoiced and collected amounts, the advance-eligible amount, the
  reason (e.g. price spike + open dispute), and which evidence document is missing or mismatched.
- Keypad fallback: `1` summary, `2` PASS lots, `3` advance-eligible amount, `0` help.
- Works on a synthetic 5-lot demo batch: KRW 20,470,000 invoiced, 2 PASS (KRW 10,800,000),
  KRW 9,670,000 (47.2%) automatically held, KRW 5,200,000 advance-eligible.

## How we built it

- **Twilio Voice + ConversationRelay**: the inbound webhook returns TwiML with
  `<Connect><ConversationRelay url="wss://…/ws" language="ko-KR" voice="Polly.Seoyeon" ttsProvider="Amazon" />`.
  Twilio handles Korean speech-to-text and text-to-speech; our server exchanges JSON over the
  ConversationRelay WebSocket (`setup`, `prompt`, `dtmf`, `interrupt`, `error`).
- **FastAPI (Python)**: `/voice` TwiML webhook, `/ws` WebSocket handler, `/call` outbound call
  endpoint via the Twilio REST API, `/` status and `/healthz`.
- **Pure-Python desk logic**: `intents.py` (Korean intent parser, including spoken letter names
  and ambiguous lot digits) and `desk.py` (Korean replies) — no network, fully unit-tested.
- **Deterministic data**: `data/lots.json` is the published output of the MoneyLock rule engine
  (`moneylock/verdict/v1`). The voice agent only reads it; it never computes or invents amounts.

## Challenges we ran into

- Korean speech-to-text writes lot ids inconsistently (“S 1105 A”, “에스 1105 에이”, “1105”).
  We normalise spoken letter names and fall back to asking a clarifying question when a number
  matches two lots (1106 is both S-1106-B and S-1106-C).
- Keeping a voice agent from improvising numbers: we made the reply layer a pure lookup over the
  deterministic snapshot, so every spoken amount can be traced to the rule engine.
- Handling barge-in and keypad: `interrupt` messages are ignored safely and `dtmf` digits answer
  from the same desk.

## Accomplishments we are proud of

- A tested protocol layer: 17 unit tests pass, including TwiML generation and the WebSocket
  `prompt` → `text` exchange via FastAPI TestClient.
- Korean-first conversation design for a real agricultural-finance workflow, including a spoken
  lot id and an explicit “합성 시연 데이터” disclaimer in the welcome greeting.
- Zero personal data in the demo data; read-only agent with no transaction capability.

## What we learned

- Voice is a strong fit for low-connectivity field settings: one phone call replaces a dashboard
  walkthrough.
- The deterministic-engine-plus-voice-wrapper pattern keeps spoken financial figures auditable.

## What's next

- Deploy to an HTTPS host with WebSocket support and connect a Twilio number for a live call test.
- Record the 3-minute demo call and submit to Devpost (deadline 2027-01-25 17:00 PT).
- Add an outbound reminder flow (call when a lot is held for a missing document) with explicit
  consent.

## Built with

`Twilio Voice`, `Twilio ConversationRelay`, `Python`, `FastAPI`, `WebSocket`, `TwiML`

## Links

- Code: https://github.com/DreamersDreaming/nicefarm-settlement-calculator/tree/main/moneylock-voice
- Related live site: https://dreamersdreaming.github.io/nicefarm-settlement-calculator/moneylock-agentic/

## 3-minute demo video script

1. **0:00–0:25 — Problem.** Shipment settlement documents disagree; growers wait for working
   capital; the answer has to reach someone standing in a packing house.
2. **0:25–0:55 — Architecture.** Show the diagram: phone → Twilio Voice → ConversationRelay →
   FastAPI WebSocket → deterministic verdict snapshot.
3. **0:55–1:40 — Live call, lot question.** Call the number. Say “에스 1105 에이”. Hear the PASS
   verdict, KRW 4,800,000 invoiced, KRW 4,700,000 collected, KRW 2,350,000 advance-eligible.
4. **1:40–2:15 — Held lot + evidence.** Ask “S-1108-E” → CONFLICT, missing bank deposit,
   weight mismatch. Ask “전체 요약” → 5 lots, KRW 9,670,000 (47.2%) held.
5. **2:15–2:40 — Keypad + advance.** Press `3` → advance-eligible KRW 5,200,000. Show the unit
   tests (17 pass).
6. **2:40–3:00 — Boundary + next.** Every number comes from the rule engine; the agent is read-only.
   Closing: NiceFarm / MoneyLock.
