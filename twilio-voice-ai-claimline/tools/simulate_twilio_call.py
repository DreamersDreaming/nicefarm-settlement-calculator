#!/usr/bin/env python3
"""Fake-Twilio Conversation Relay client for a *running* ClaimLine server.

It speaks the same JSON protocol Twilio sends over the WebSocket, so you can see the
real FastAPI server + WebSocket layer work end to end over localhost without a Twilio
account:

    python3 -m claimline.server &        # http://127.0.0.1:8000  ws://127.0.0.1:8000/ws
    python3 tools/simulate_twilio_call.py --url http://127.0.0.1:8000 --scenario short-weight-auto-approve

It is an independent client (websockets library), not the in-process TestClient used
by the unit tests.
"""
from __future__ import annotations

import argparse
import asyncio
import json
import sys
from pathlib import Path

import urllib.request

import websockets

ROOT = Path(__file__).resolve().parent.parent


def http_json(url: str):
    with urllib.request.urlopen(url, timeout=10) as r:
        return json.loads(r.read().decode("utf-8"))


async def read_reply(ws, timeout=None):
    chunks = []
    while True:
        raw = await (asyncio.wait_for(ws.recv(), timeout=timeout) if timeout else ws.recv())
        msg = json.loads(raw)
        if msg.get("type") == "text":
            chunks.append(msg.get("token", ""))
            if msg.get("last"):
                return "".join(chunks)
        elif msg.get("type") == "end":
            return "[end] " + str(msg.get("handoffData"))
        timeout = None  # only the first message waits with the timeout


async def run(base: str, scenario: dict, session_id: str):
    ws_url = base.replace("https://", "wss://").replace("http://", "ws://").rstrip("/") + "/ws"
    print(f"→ connecting {ws_url}  (session {session_id})")
    async with websockets.connect(ws_url, max_size=2 ** 20) as ws:
        await ws.send(json.dumps({
            "type": "setup", "sessionId": session_id,
            "accountSid": "AC00000000000000000000000000000000", "parentCallSid": "",
            "callSid": "CA00000000000000000000000000000042", "from": "+18005550100",
            "to": "+18005550101", "forwardedFrom": "", "callType": "PSTN", "callerName": "",
            "direction": "inbound", "callStatus": "RINGING",
            "customParameters": {"desk": "claimline", "version": "1"},
        }))
        greeting = await read_reply(ws)
        print("SORI   >", greeting)
        for turn in scenario["turns"]:
            if "dtmf" in turn:
                print(f"CALLER > [dtmf {turn['dtmf']}]")
                await ws.send(json.dumps({"type": "dtmf", "digit": turn["dtmf"]}))
                try:
                    reply = await read_reply(ws, timeout=0.5)
                except asyncio.TimeoutError:
                    reply = ""
                    print("SORI   > (digit buffered — no reply until 4 digits)")
                else:
                    print("SORI   >", reply)
                continue
            print("CALLER >", turn["say"])
            await ws.send(json.dumps({"type": "prompt", "voicePrompt": turn["say"], "lang": "en-US", "last": True}))
            reply = await read_reply(ws)
            print("SORI   >", reply)
        await ws.send(json.dumps({"type": "end"}))

    snap = http_json(base.rstrip("/") + "/api/session/" + session_id)
    print("\n--- server session snapshot ---")
    print("state:", snap["state"], "| outcome:", snap["outcome"], "| ticket:", json.dumps(snap["ticket"], ensure_ascii=False))
    print("trace:")
    for t in snap["trace"]:
        print(f"  {t['step']:<14} {t['detail']}")
    return snap


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--url", default="http://127.0.0.1:8000")
    ap.add_argument("--scenario", default="short-weight-auto-approve")
    ap.add_argument("--session", default="VX-DEMO-0001")
    ap.add_argument("--all", action="store_true", help="run every fixture scenario with a fresh session id each")
    args = ap.parse_args()

    fixtures = json.loads((ROOT / "fixtures" / "scenarios.json").read_text(encoding="utf-8"))
    health = http_json(args.url.rstrip("/") + "/health")
    print("server health:", json.dumps(health, ensure_ascii=False))

    if args.all:
        for i, sc in enumerate(fixtures["scenarios"]):
            print("\n================ " + sc["id"] + " ================")
            snap = asyncio.run(run(args.url, sc, f"VX-ALL-{i + 1:02d}"))
            outcome = snap["outcome"]
            ticket = snap["ticket"]
            print("=> outcome", outcome, "ticket", ticket["reference"] if ticket else None)
        return 0

    sc = next((s for s in fixtures["scenarios"] if s["id"] == args.scenario), None)
    if not sc:
        print("unknown scenario", args.scenario)
        return 2
    asyncio.run(run(args.url, sc, args.session))
    return 0


if __name__ == "__main__":
    sys.exit(main())
