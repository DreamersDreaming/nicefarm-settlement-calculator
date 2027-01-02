# MoneyLock Voice Desk — Twilio Voice AI Hackathon (Track 1: Voice AI agent)

**좋은농장(NiceFarm) · MoneyLock(머니락)** · Korean-language voice agent that answers produce
settlement questions from the deterministic MoneyLock verdict snapshot.

- Code: `moneylock-voice/` (this folder) · MIT License (repository root `LICENSE`)
- Related: [MoneyLock Attestation Site](../moneylock-agentic/) ·
  [Nebius Token Factory analyst](../moneylock-nebius/)

## What it does

A farmer's cooperative staff member or a loan officer calls a Twilio number and asks, in Korean,
what MoneyLock decided for a shipment:

- “S-1105-A 어때?” → PAID/PASS verdict, amounts, reason
- “전체 요약” → 5 lots, totals, which lots are held
- “통과된 건”, “보류 건”, “검토 건”, “불일치 건” → list by verdict
- “선지급 가능 금액” → advance-eligible lots and the total (KRW 5,200,000)
- keypad fallback: `1` summary · `2` PASS lots · `3` advance · `0` help

Every number comes from `data/lots.json`, the published output of the deterministic rule engine
(`moneylock/verdict/v1`). The voice agent reads them; it never computes or invents figures.

## How it works

```
Caller ── phone ──▶ Twilio Voice number
                         │ POST /voice  (TwiML webhook)
                         ▼
             <Connect><ConversationRelay url="wss://…/ws"
                      language="ko-KR" voice="Polly.Seoyeon" ttsProvider="Amazon" … /></Connect>
                         │ WebSocket /ws
                         ▼
             FastAPI server (app.py)
               prompt.voicePrompt ──▶ intents.parse_intent() ──▶ desk.reply()
                         │
                         ▼
             {"type":"text","token":"…","last":true}  ──▶ Twilio TTS ──▶ Caller
```

Twilio ConversationRelay handles speech-to-text and text-to-speech (Korean). Our server is a small
FastAPI app with a WebSocket endpoint and pure-Python reply logic (`desk.py`, `intents.py`).

### Endpoints

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/` | service info + batch summary |
| GET | `/healthz` | health check |
| POST | `/voice` | Twilio inbound webhook → TwiML with `<ConversationRelay>` |
| POST | `/voice/action` | call status callback → empty TwiML |
| POST | `/call` | outbound call via Twilio REST `{"to":"+82…"}` |
| WS | `/ws` | ConversationRelay message handler (`setup`, `prompt`, `dtmf`, `interrupt`, `error`) |

## Run locally

```bash
cd moneylock-voice
python3 -m pip install -r requirements.txt
uvicorn app:app --host 0.0.0.0 --port 8000
```

Local smoke test (no Twilio account needed):

```bash
curl -s http://localhost:8000/ | python3 -m json.tool
curl -s -X POST http://localhost:8000/voice -H 'Host: localhost:8000'
```

### Put it on a phone number

1. Expose the server on HTTPS (any host with WebSocket support, e.g. Render / Railway / Fly.io, or a
   tunnel such as `cloudflared tunnel --url http://localhost:8000`).
2. Set environment variables:

| Variable | Example | Notes |
| --- | --- | --- |
| `PUBLIC_BASE_URL` | `https://moneylock-voice.onrender.com` | used for outbound `Url` and TwiML default |
| `PUBLIC_WSS_URL` | `wss://moneylock-voice.onrender.com/ws` | defaults to `wss://<host>/ws` |
| `VOICE_LANGUAGE` | `ko-KR` | ConversationRelay language |
| `VOICE_NAME` | `Polly.Seoyeon` | Korean TTS voice (Amazon Polly) |
| `VOICE_TTS_PROVIDER` | `Amazon` | ConversationRelay `ttsProvider` |
| `TWILIO_ACCOUNT_SID` | `AC…` | needed only for outbound `POST /call` |
| `TWILIO_AUTH_TOKEN` | — | keep in host env vars, never in the repo |
| `TWILIO_FROM_NUMBER` | `+1…` | Twilio number |
| `DEMO_ALLOWED_NUMBERS` | `+8210…` | optional allowlist for outbound calls |

3. Twilio Console → Phone Numbers → your number → **A call comes in**: Webhook
   `https://<host>/voice`, HTTP `POST`.
4. Call the number and try the script below. Or trigger an outbound demo call:
   `curl -X POST https://<host>/call -H 'Content-Type: application/json' -d '{"to":"+8210…"}'`.

## Sample call script

> **Agent:** 안녕하세요. 좋은농장 머니락 정산 데스크입니다. 출하 번호를 말씀하시거나, 전체 요약,
> 선지급 한도, 통과 건처럼 물어보세요. 이 상담은 합성 시연 자료를 사용합니다.
>
> **Caller:** 에스 1105 에이
>
> **Agent:** 출하 번호 S-1105-A, Shine Muscat grapes, 구매처 Mart A입니다. 판정은 통과, PASS입니다.
> 청구 금액 4,800,000원, 입금 확인 4,700,000원입니다. 선지급 가능 금액은 2,350,000원입니다.
> 사유는 모든 증빙이 일치하고 장부 금액이 0원입니다.
>
> **Caller:** 전체 요약
>
> **Agent:** 시연 배치 5건의 요약입니다. 전체 청구 금액은 20,470,000원이고, 통과 2건 10,800,000원,
> 자동 보류는 9,670,000원으로 전체의 47.2퍼센트입니다. 선지급 가능 금액은 5,200,000원입니다. …

## Data

`data/lots.json` — synthetic 5-lot batch (same snapshot as `moneylock-nebius/` and
`moneylock-agentic/`):

| Lot | Item | Verdict | Invoiced | Collected | Advance |
| --- | --- | --- | ---: | ---: | ---: |
| S-1105-A | Shine Muscat grapes | PASS | 4,800,000 | 4,700,000 | 2,350,000 |
| S-1106-B | Fuji apples | PASS | 6,000,000 | 5,700,000 | 2,850,000 |
| S-1106-C | Jeju mandarins | HOLD | 3,750,000 | 3,000,000 | 0 |
| S-1107-D | Cabbage | REVIEW | 2,800,000 | 2,800,000 | 0 |
| S-1108-E | Singo pears | CONFLICT | 3,120,000 | 0 | 0 |

Synthetic demonstration data only. No real counterparty, personal data, account number or
receivable is present. The agent is read-only: it gives no advice and initiates no transaction.

## Tests

```bash
cd moneylock-voice
python3 -m unittest discover -s tests -v
```

17 tests pass:

- `tests/test_voice_desk.py` — snapshot totals, Korean intent parsing (lot id, spoken letters
  “에스 1105 에이”, ambiguous digits, verdict filters, advance, help, fallback) and reply contents.
- `tests/test_app.py` — TwiML `<ConversationRelay>` (url, language, welcome greeting) and the
  WebSocket `prompt` / `dtmf` exchange via FastAPI TestClient (skipped if FastAPI is absent).

## Status / what remains

- [x] Deterministic reply logic + Korean intent parser + unit tests
- [x] FastAPI ConversationRelay endpoint (TwiML + WebSocket + outbound call endpoint)
- [x] README, submission draft ([`SUBMISSION.md`](./SUBMISSION.md)), demo & video script
- [ ] Deploy to an HTTPS host with WebSocket support (needs a hosting account)
- [ ] Twilio number + webhook (needs Twilio credentials; `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`)
- [ ] Live call test + 3-minute YouTube demo video → Devpost submit (deadline 2027-01-25 17:00 PT /
      2027-01-26 10:00 KST)
