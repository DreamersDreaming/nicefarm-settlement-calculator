"""ClaimLine FastAPI server — Twilio Voice AI Hackathon (Track 1).

Routes (same three voice routes Twilio Agent Connect registers, so TAC can sit on top):
  POST /twiml                      → TwiML <Connect><ConversationRelay url="wss://…/ws">
  WS   /ws                         → Conversation Relay JSON messages
  POST /conversation-relay-callback → <Connect action> callback (handoffData)
Plus:
  GET  /health · GET /api/orders · POST /api/simulate
  POST /api/outbound-call          → outbound call trigger (judge's phone number)
  GET  /api/session/{session_id}   → transcript + tool trace + ticket of a live session
  GET  /                           → static browser demo (same engine in JavaScript)

Run locally:  python3 -m claimline.server   (or: uvicorn claimline.server:app --port 8000)
"""
from __future__ import annotations

import json
import os
import tempfile
import urllib.parse
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Dict, List, Optional

from fastapi import FastAPI, Request, WebSocket, WebSocketDisconnect
from fastapi.responses import JSONResponse, Response
from fastapi.staticfiles import StaticFiles

from . import domain, twiml
from .engine import ClaimEngine
from .llm import adapter_from_env
from .outbound import OutboundCallError, place_outbound_call
from .relay import RelayConfig, RelaySession
from .store import TicketStore

PROJECT_ROOT = Path(__file__).resolve().parent.parent


@dataclass
class ServerConfig:
    public_base_url: str = ""
    public_ws_url: str = ""
    twilio_auth_token: str = ""
    twilio_account_sid: str = ""
    twilio_caller_id: str = ""
    twilio_api_base: str = ""
    relay_token_delay_ms: int = 0
    relay_end_delay_ms: Optional[int] = None
    relay_idle_seconds: float = 0.0
    ticket_store_path: Optional[str] = None
    serve_static: bool = True

    @classmethod
    def from_env(cls, env: Optional[Dict[str, str]] = None) -> "ServerConfig":
        env = os.environ if env is None else env
        end_raw = env.get("RELAY_END_DELAY_MS")
        return cls(
            public_base_url=(env.get("PUBLIC_BASE_URL") or "").rstrip("/"),
            public_ws_url=(env.get("PUBLIC_WS_URL") or "").strip(),
            twilio_auth_token=env.get("TWILIO_AUTH_TOKEN", ""),
            twilio_account_sid=env.get("TWILIO_ACCOUNT_SID", ""),
            twilio_caller_id=env.get("TWILIO_CALLER_ID", ""),
            twilio_api_base=env.get("TWILIO_API_BASE", ""),
            relay_token_delay_ms=int(env.get("RELAY_TOKEN_DELAY_MS", "0") or 0),
            relay_end_delay_ms=int(end_raw) if end_raw not in (None, "") else None,
            relay_idle_seconds=float(env.get("RELAY_IDLE_SECONDS", "0") or 0),
            ticket_store_path=env.get("TICKET_STORE_PATH"),
            serve_static=env.get("CLAIMLINE_SERVE_STATIC", "1") not in ("0", "false", "False"),
        )


def create_app(dataset: Optional[Dict[str, Any]] = None, store: Optional[TicketStore] = None,
               config: Optional[ServerConfig] = None, llm_adapter: Any = None) -> FastAPI:
    cfg = config or ServerConfig.from_env()
    app = FastAPI(title="ClaimLine — NiceFarm Voice Claim Desk", version="1.0.0")
    app.state.config = cfg
    app.state.dataset = dataset if dataset is not None else domain.load_dataset()
    app.state.store = store if store is not None else TicketStore(cfg.ticket_store_path)
    app.state.llm_adapter = llm_adapter if llm_adapter is not None else adapter_from_env()
    app.state.sessions: Dict[str, RelaySession] = {}
    app.state.engines: Dict[str, ClaimEngine] = {}
    app.state.session_order: List[str] = []
    app.state.callbacks: List[Dict[str, Any]] = []

    relay_cfg = RelayConfig(
        token_delay_ms=cfg.relay_token_delay_ms,
        end_delay_ms=cfg.relay_end_delay_ms,
        idle_seconds=cfg.relay_idle_seconds,
    )

    def _base_url(request: Request) -> str:
        if cfg.public_base_url:
            return cfg.public_base_url
        return str(request.base_url).rstrip("/")

    async def read_form(request: Request) -> Dict[str, str]:
        """Parse a Twilio form-encoded callback without needing python-multipart."""
        body = await request.body()
        ctype = request.headers.get("content-type", "")
        if "application/json" in ctype:
            try:
                data = json.loads(body.decode("utf-8", "replace") or "{}")
                return {k: str(v) for k, v in data.items()} if isinstance(data, dict) else {}
            except json.JSONDecodeError:
                return {}
        parsed = urllib.parse.parse_qs(body.decode("utf-8", "replace"), keep_blank_values=True)
        return {k: v[0] for k, v in parsed.items()}

    def ws_url_for(websocket: WebSocket) -> str:
        if cfg.public_ws_url:
            return cfg.public_ws_url
        if cfg.public_base_url:
            return twiml.to_wss(cfg.public_base_url, "/ws")
        host = websocket.headers.get("host", "localhost")
        return "wss://" + host + "/ws" if websocket.url.scheme in ("wss", "https") else "ws://" + host + "/ws"

    # ------------------------------------------------------------ voice webhook

    async def _twiml_endpoint(request: Request) -> Response:
        form = await read_form(request)
        if cfg.twilio_auth_token:
            signature = request.headers.get("x-twilio-signature")
            url = _base_url(request) + request.url.path
            if not twiml.validate_twilio_signature(cfg.twilio_auth_token, signature, url, form):
                return Response("Forbidden: invalid Twilio signature", status_code=403)
        ws_url = cfg.public_ws_url or twiml.to_wss(_base_url(request), "/ws")
        xml = twiml.build_conversation_relay_twiml(
            ws_url,
            connect_action=_base_url(request) + "/conversation-relay-callback",
            application_reconnect=True,
        )
        return Response(content=xml, media_type="application/xml")

    app.add_api_route("/twiml", _twiml_endpoint, methods=["POST"])
    app.add_api_route("/twilio/voice", _twiml_endpoint, methods=["POST"])

    @app.post("/conversation-relay-callback")
    async def conversation_relay_callback(request: Request) -> Response:
        form = await read_form(request)
        entry: Dict[str, Any] = {"event": "conversation-relay-callback"}
        raw_handoff = form.get("HandoffData") or form.get("handoffData")
        if raw_handoff:
            try:
                entry["handoff"] = json.loads(raw_handoff)
            except json.JSONDecodeError:
                entry["handoff_raw"] = raw_handoff[:500]
        entry["call_status"] = form.get("CallStatus") or form.get("CallSid") and "received"
        app.state.callbacks.append(entry)
        app.state.callbacks = app.state.callbacks[-50:]
        return Response(content='<?xml version="1.0" encoding="UTF-8"?><Response></Response>', media_type="application/xml")

    # ------------------------------------------------------------ WebSocket relay

    @app.websocket("/ws")
    async def relay_websocket(websocket: WebSocket) -> None:
        if cfg.twilio_auth_token:
            signature = websocket.headers.get("x-twilio-signature")
            if not twiml.validate_twilio_signature(cfg.twilio_auth_token, signature, ws_url_for(websocket), {}):
                await websocket.close(code=1008)
                return
        await websocket.accept()

        async def send(msg: Dict[str, Any]) -> None:
            await websocket.send_json(msg)

        session: Optional[RelaySession] = None
        try:
            while True:
                raw = await websocket.receive_text()
                try:
                    msg = json.loads(raw)
                except json.JSONDecodeError:
                    continue
                if session is None and msg.get("type") == "setup":
                    sid = str(msg.get("sessionId") or "")
                    if msg.get("connectionType") == "reconnect" and sid in app.state.sessions:
                        session = app.state.sessions[sid]
                        session.attach(send)
                    else:
                        engine = ClaimEngine(app.state.dataset, store=app.state.store,
                                             call_id=msg.get("callSid"), llm=app.state.llm_adapter)
                        session = RelaySession(engine, send, config=relay_cfg, session_id=sid)
                        app.state.sessions[sid] = session
                        app.state.engines[sid] = engine
                        app.state.session_order.append(sid)
                        while len(app.state.session_order) > 300:
                            old = app.state.session_order.pop(0)
                            old_sess = app.state.sessions.pop(old, None)
                            if old_sess is not None:
                                await old_sess.stop()
                    await session.feed(msg)
                elif session is not None:
                    await session.feed(msg)
                elif msg.get("type") == "error":
                    continue
        except WebSocketDisconnect:
            # Keep the session in the registry: Twilio may reattach with connectionType=reconnect.
            pass
        except Exception:
            pass

    # ------------------------------------------------------------ JSON API

    @app.get("/health")
    async def health() -> Dict[str, Any]:
        return {
            "status": "ok",
            "service": "claimline",
            "version": "1.0.0",
            "engine": "deterministic NLU + ledger math" + (" + LLM assist" if app.state.llm_adapter else ""),
            "llm_enabled": bool(app.state.llm_adapter),
            "twilio_number_configured": bool(cfg.twilio_account_sid and cfg.twilio_auth_token and cfg.twilio_caller_id),
            "signature_validation": bool(cfg.twilio_auth_token),
            "public_base_url": cfg.public_base_url or None,
            "sessions": len(app.state.sessions),
            "tickets_stored": len(app.state.store.tickets),
        }

    @app.get("/api/orders")
    async def list_orders() -> Dict[str, Any]:
        return {"desk": app.state.dataset["desk"], "orders": app.state.dataset["orders"]}

    @app.get("/api/orders/{order_id}")
    async def get_order(order_id: str) -> JSONResponse:
        for o in app.state.dataset["orders"]:
            if o["order_id"].upper() == order_id.upper():
                unit = o["grade_prices_krw_per_kg"][o["grade"]]
                gross = domain.half_up(o["delivered_kg"] * unit)
                fee = domain.half_up(gross * o["fee_rate"])
                return JSONResponse({**o, "settlement_preview": {"gross_krw": gross, "fee_krw": fee, "payout_krw": gross - fee}})
        return JSONResponse({"error": "order_not_found"}, status_code=404)

    @app.post("/api/simulate")
    async def simulate(request: Request) -> JSONResponse:
        try:
            body = await request.json()
        except Exception:
            return JSONResponse({"error": "invalid_json"}, status_code=400)
        turns = body.get("turns") or []
        if not isinstance(turns, list) or not turns:
            return JSONResponse({"error": "turns_required", "detail": "turns: [{\"say\": \"...\"} | {\"dtmf\": \"1\"}]"}, status_code=400)
        engine = ClaimEngine(app.state.dataset, store=TicketStore(None), call_id="simulate")
        engine.greeting()
        out = []
        for t in turns:
            if not isinstance(t, dict):
                continue
            if "dtmf" in t:
                r = engine.handle_dtmf(str(t["dtmf"]))
            else:
                r = engine.handle_utterance(str(t.get("say", "")))
            out.append({"state": r["state"], "intent": r["intent"], "reply": r["reply"]})
        return JSONResponse({
            "id": body.get("id", "simulation"),
            "turns": out,
            "final_state": engine.state,
            "outcome": engine.outcome,
            "ticket": engine.ticket,
            "calculation": engine.last_calc,
            "trace": engine.trace,
        })

    @app.post("/api/outbound-call")
    async def outbound_call(request: Request) -> JSONResponse:
        try:
            body = await request.json()
        except Exception:
            body = {}
        to_number = str(body.get("to", ""))
        if not (cfg.twilio_account_sid and cfg.twilio_auth_token and cfg.twilio_caller_id):
            return JSONResponse({
                "error": "twilio_not_configured",
                "detail": "Set TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN and TWILIO_CALLER_ID (a verified Twilio number), "
                          "then POST {\"to\": \"+1...\"} to place a real outbound call to that number.",
            }, status_code=503)
        try:
            result = place_outbound_call(
                to_number, cfg.twilio_caller_id, _base_url(request) + "/twiml",
                cfg.twilio_account_sid, cfg.twilio_auth_token,
                api_base=cfg.twilio_api_base or None,
            )
        except OutboundCallError as exc:
            status = 400 if "E.164" in str(exc) else 502
            return JSONResponse({"error": "outbound_call_failed", "detail": str(exc)}, status_code=status)
        return JSONResponse({"ok": True, **result})

    @app.get("/api/session/{session_id}")
    async def session_snapshot(session_id: str) -> JSONResponse:
        engine = app.state.engines.get(session_id)
        if engine is None:
            return JSONResponse({"error": "session_not_found"}, status_code=404)
        return JSONResponse({
            "state": engine.state, "intent": engine.intent, "outcome": engine.outcome,
            "ticket": engine.ticket, "calculation": engine.last_calc,
            "transcript": engine.transcript, "trace": engine.trace,
        })

    # ------------------------------------------------------------ static demo

    if cfg.serve_static:
        app.mount("/", StaticFiles(directory=str(PROJECT_ROOT), html=True), name="static")

    return app


app = create_app()


if __name__ == "__main__":
    import uvicorn
    port = int(os.environ.get("PORT", "8000"))
    uvicorn.run("claimline.server:app", host="0.0.0.0", port=port, reload=False)
