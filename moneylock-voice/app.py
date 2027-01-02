"""MoneyLock Voice Desk — Twilio Voice AI Hackathon (Track 1: Voice AI agent).

A Korean-language phone agent that answers settlement questions from the
deterministic MoneyLock verdict snapshot (data/lots.json):

  caller  → Twilio Voice → ConversationRelay (STT/TTS) ⇄ this WebSocket server
  server  → desk.reply(utterance) → {"type":"text","token":...,"last":true}

Endpoints
  GET  /            service info
  POST /voice       Twilio inbound webhook → TwiML <Connect><ConversationRelay>
  POST /voice/action  call status callback (empty TwiML)
  POST /call        outbound call (Twilio REST) {"to": "+82..."}
  WS   /ws          ConversationRelay WebSocket

Environment
  PUBLIC_WSS_URL      wss://<host>/ws (default: derived from the request)
  VOICE_LANGUAGE      ko-KR
  VOICE_NAME          Polly.Seoyeon
  VOICE_TTS_PROVIDER  Amazon
  TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_FROM_NUMBER (only for POST /call)
  DEMO_ALLOWED_NUMBERS  optional comma-separated allowlist for outbound calls
"""

from __future__ import annotations

import base64
import json
import os
import urllib.parse
import urllib.request
from xml.sax.saxutils import quoteattr

from fastapi import FastAPI, Request, WebSocket, WebSocketDisconnect
from fastapi.responses import JSONResponse, Response

from desk import default_desk

APP_TITLE = "MoneyLock Voice Desk (Twilio ConversationRelay)"
VOICE_LANGUAGE = os.environ.get("VOICE_LANGUAGE", "ko-KR")
VOICE_NAME = os.environ.get("VOICE_NAME", "Polly.Seoyeon")
VOICE_TTS_PROVIDER = os.environ.get("VOICE_TTS_PROVIDER", "Amazon")

app = FastAPI(title=APP_TITLE, version="1.0.0")
desk = default_desk()


def _base_url(request: Request) -> str:
    """Public https base URL, honouring reverse-proxy headers."""
    configured = os.environ.get("PUBLIC_BASE_URL", "").strip()
    if configured:
        return configured.rstrip("/")
    proto = request.headers.get("x-forwarded-proto") or request.url.scheme or "https"
    host = request.headers.get("x-forwarded-host") or request.headers.get("host") or request.url.netloc
    return f"{proto}://{host}"


def _wss_url(request: Request) -> str:
    configured = os.environ.get("PUBLIC_WSS_URL", "").strip()
    if configured:
        return configured
    base = _base_url(request)
    if base.startswith("https://"):
        return "wss://" + base[len("https://"):] + "/ws"
    if base.startswith("http://"):
        return "ws://" + base[len("http://"):] + "/ws"
    return base + "/ws"


def build_twiml(request: Request) -> str:
    relay_url = _wss_url(request)
    attrs = [
        f"url={quoteattr(relay_url)}",
        f"welcomeGreeting={quoteattr(desk.welcome())}",
        f"language={quoteattr(VOICE_LANGUAGE)}",
        f"voice={quoteattr(VOICE_NAME)}",
        f"ttsProvider={quoteattr(VOICE_TTS_PROVIDER)}",
        'dtmfDetection="true"',
        'interruptByDtmf="true"',
    ]
    return (
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        "<Response>\n"
        '  <Connect action="/voice/action">\n'
        f"    <ConversationRelay {' '.join(attrs)} />\n"
        "  </Connect>\n"
        "</Response>\n"
    )


@app.get("/")
def index() -> JSONResponse:
    totals = desk.totals
    return JSONResponse(
        {
            "service": APP_TITLE,
            "description": "Korean voice agent for MoneyLock settlement verdicts (synthetic demo batch).",
            "endpoints": ["POST /voice", "POST /voice/action", "POST /call", "WS /ws"],
            "voice": {"language": VOICE_LANGUAGE, "voice": VOICE_NAME, "ttsProvider": VOICE_TTS_PROVIDER},
            "batch": {
                "id": desk.data["batch"]["id"],
                "lots": totals["lots"],
                "byVerdict": totals["byVerdict"],
                "invoiced": totals["invoiced"],
                "heldInvoiced": totals["heldInvoiced"],
            },
            "note": "Synthetic demonstration data. Not a real settlement, receivable or offer of credit.",
        }
    )


@app.get("/healthz")
def healthz() -> JSONResponse:
    return JSONResponse({"ok": True})


@app.post("/voice")
async def voice(request: Request) -> Response:
    return Response(content=build_twiml(request), media_type="application/xml")


@app.post("/voice/action")
async def voice_action() -> Response:
    return Response(content='<?xml version="1.0" encoding="UTF-8"?><Response/>', media_type="application/xml")


def place_call(to_number: str) -> dict:
    """Place an outbound call through the Twilio REST API."""
    sid = os.environ.get("TWILIO_ACCOUNT_SID")
    token = os.environ.get("TWILIO_AUTH_TOKEN")
    from_number = os.environ.get("TWILIO_FROM_NUMBER")
    if not (sid and token and from_number):
        raise RuntimeError("TWILIO_ACCOUNT_SID / TWILIO_AUTH_TOKEN / TWILIO_FROM_NUMBER are not set")
    base = os.environ.get("PUBLIC_BASE_URL", "").strip().rstrip("/")
    if not base:
        raise RuntimeError("PUBLIC_BASE_URL is required for outbound calls")
    url = f"https://api.twilio.com/2010-04-01/Accounts/{sid}/Calls.json"
    payload = urllib.parse.urlencode({"To": to_number, "From": from_number, "Url": base + "/voice"}).encode()
    request = urllib.request.Request(url, data=payload, method="POST")
    request.add_header(
        "Authorization", "Basic " + base64.b64encode(f"{sid}:{token}".encode()).decode()
    )
    with urllib.request.urlopen(request, timeout=20) as response:  # noqa: S310 - fixed Twilio host
        return json.loads(response.read().decode("utf-8"))


@app.post("/call")
async def call(request: Request) -> JSONResponse:
    try:
        body = await request.json()
    except Exception:
        return JSONResponse({"ok": False, "error": "JSON body required: {\"to\": \"+82...\"}"}, status_code=400)
    to_number = str(body.get("to", "")).strip()
    if not to_number.startswith("+"):
        return JSONResponse({"ok": False, "error": "E.164 phone number required, e.g. +821012345678"}, status_code=400)
    allowlist = [n.strip() for n in os.environ.get("DEMO_ALLOWED_NUMBERS", "").split(",") if n.strip()]
    if allowlist and to_number not in allowlist:
        return JSONResponse({"ok": False, "error": "Number is not in DEMO_ALLOWED_NUMBERS"}, status_code=403)
    try:
        result = place_call(to_number)
    except Exception as exc:  # Twilio/network error
        return JSONResponse({"ok": False, "error": str(exc)}, status_code=502)
    return JSONResponse({"ok": True, "callSid": result.get("sid"), "status": result.get("status")})


@app.websocket("/ws")
async def relay(websocket: WebSocket) -> None:
    await websocket.accept()
    try:
        while True:
            raw = await websocket.receive_text()
            try:
                message = json.loads(raw)
            except ValueError:
                continue
            kind = message.get("type")
            if kind == "prompt":
                utterance = message.get("voicePrompt") or ""
                reply = desk.reply(utterance)
                await websocket.send_text(
                    json.dumps({"type": "text", "token": reply, "last": True}, ensure_ascii=False)
                )
            elif kind == "dtmf":
                reply = desk.handle_dtmf(str(message.get("digit", "")))
                await websocket.send_text(
                    json.dumps({"type": "text", "token": reply, "last": True}, ensure_ascii=False)
                )
            elif kind == "setup":
                continue
            elif kind in ("interrupt", "error", "end"):
                continue
    except WebSocketDisconnect:
        return
