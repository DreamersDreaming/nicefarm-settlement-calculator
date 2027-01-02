"""End-to-end tests of the Twilio Conversation Relay WebSocket protocol.

A TestClient plays the part of Twilio: it sends the exact JSON messages documented
for Conversation Relay (setup → prompt → dtmf → interrupt → end) and reads the
streamed `text` tokens (and `end` + handoffData) that the server sends back.
"""
import json
import unittest

from fastapi.testclient import TestClient

from claimline import domain, twiml
from claimline.engine import GREETING
from claimline.server import ServerConfig, create_app
from claimline.store import TicketStore


def make_app(**cfg):
    config = ServerConfig(**cfg)
    store = TicketStore(None)
    app = create_app(dataset=domain.load_dataset(), store=store, config=config)
    return app, store


def setup_msg(session_id="VX0001", **extra):
    msg = {
        "type": "setup", "sessionId": session_id, "accountSid": "AC00000000000000000000000000000000",
        "parentCallSid": "", "callSid": "CA00000000000000000000000000000001",
        "from": "+18005550100", "to": "+18005550101", "forwardedFrom": "", "callType": "PSTN",
        "callerName": "", "direction": "inbound", "callStatus": "RINGING",
        "customParameters": {"desk": "claimline", "version": "1"},
    }
    msg.update(extra)
    return msg


def read_reply(ws):
    """Read streamed text tokens until the message carrying last=true; return the joined text."""
    chunks = []
    msgs = []
    while True:
        m = ws.receive_json()
        msgs.append(m)
        if m.get("type") == "text":
            chunks.append(m.get("token", ""))
            if m.get("last"):
                return "".join(chunks), msgs


class RelayProtocolTest(unittest.TestCase):
    def test_full_call_short_weight_filed_over_websocket(self):
        app, store = make_app()
        with TestClient(app) as client:
            with client.websocket_connect("/ws") as ws:
                ws.send_json(setup_msg())
                greeting, msgs = read_reply(ws)
                self.assertEqual(greeting, GREETING)
                self.assertTrue(all(m["type"] == "text" and m.get("interruptible") for m in msgs))
                self.assertEqual(len([m for m in msgs if m.get("last")]), 1)

                ws.send_json({"type": "prompt", "voicePrompt": "Hi, I'm calling about a short delivery on order NF-1042.", "lang": "en-US", "last": True})
                reply, _ = read_reply(ws)
                self.assertIn("NF-1042", reply)
                self.assertIn("How many kilos short", reply)

                ws.send_json({"type": "prompt", "voicePrompt": "We received 6 kilos less than invoiced.", "lang": "en-US", "last": True})
                reply, _ = read_reply(ws)
                self.assertIn("96,000 won", reply)
                self.assertIn("3,436,800", reply)

                ws.send_json({"type": "prompt", "voicePrompt": "Yes, please file it.", "lang": "en-US", "last": True})
                reply, _ = read_reply(ws)
                self.assertIn("Filed", reply)
                self.assertIn("CLM-0001", reply)
                ws.send_json({"type": "end"})

            snap = client.get("/api/session/VX0001").json()
            self.assertEqual(snap["state"], "ended")
            self.assertEqual(snap["outcome"], "filed")
            self.assertEqual(snap["ticket"]["reference"], "CLM-0001")
            self.assertEqual(snap["ticket"]["adjustment_krw"], 96000)
            self.assertEqual(len(snap["transcript"]), 7)
        self.assertEqual(len(store.tickets), 1)
        self.assertEqual(store.tickets[0]["type"], "short_weight")

    def test_partial_prompts_are_ignored_until_last(self):
        app, _ = make_app()
        with TestClient(app) as client:
            with client.websocket_connect("/ws") as ws:
                ws.send_json(setup_msg())
                read_reply(ws)
                ws.send_json({"type": "prompt", "voicePrompt": "I have a claim", "last": False})
                ws.send_json({"type": "prompt", "voicePrompt": "I have a claim about a short delivery on NF-1042, 6 kilos missing.", "last": True})
                reply, msgs = read_reply(ws)
                # only one reply from the final prompt (no double-processing of the partial)
                self.assertIn("96,000 won", reply)
                self.assertEqual(len([m for m in msgs if m.get("last")]), 1)
                ws.send_json({"type": "end"})

    def test_interrupt_aborts_tts_and_state_survives(self):
        app, store = make_app(relay_token_delay_ms=15)
        with TestClient(app) as client:
            with client.websocket_connect("/ws") as ws:
                ws.send_json(setup_msg(session_id="VX0002"))
                read_reply(ws)
                ws.send_json({"type": "prompt", "voicePrompt": "Claim on NF-1042 — 6 kilos short.", "last": True})
                first = ws.receive_json()  # stream is now in flight
                self.assertEqual(first["type"], "text")
                self.assertFalse(first.get("last"))
                ws.send_json({"type": "interrupt", "utteranceUntilInterrupt": first["token"], "durationUntilInterruptMs": 420})
                ws.send_json({"type": "prompt", "voicePrompt": "Yes, file it.", "last": True})

                seen = [first]
                while True:
                    m = ws.receive_json()
                    seen.append(m)
                    if m.get("type") == "text" and m.get("last"):
                        break
                # the aborted first stream must not have emitted a last=true token
                text_msgs = [m for m in seen if m.get("type") == "text"]
                last_indexes = [i for i, m in enumerate(text_msgs) if m.get("last")]
                self.assertEqual(len(last_indexes), 1, "only the confirmation reply may finish")
                final_reply = "".join(m.get("token", "") for m in text_msgs)
                self.assertIn("Filed", final_reply)
                self.assertIn("CLM-0001", final_reply)
                # the read-back never reached its ending question, proving the stream was cut short
                self.assertNotIn("Shall I file this claim", final_reply)
                self.assertEqual(len(store.tickets), 1)
                self.assertEqual(store.tickets[0]["status"], "approved")
                ws.send_json({"type": "end"})
            snap = client.get("/api/session/VX0002").json()
            self.assertTrue(any(t["step"] == "interrupt" for t in snap["trace"]))

    def test_dtmf_keypad_status_lookup(self):
        app, _ = make_app()
        with TestClient(app) as client:
            with client.websocket_connect("/ws") as ws:
                ws.send_json(setup_msg(session_id="VX0003"))
                read_reply(ws)
                ws.send_json({"type": "dtmf", "digit": "2"})
                reply, _ = read_reply(ws)
                self.assertIn("What's the order number", reply)
                for digit in ["1", "0", "4", "2"]:
                    ws.send_json({"type": "dtmf", "digit": digit})
                reply, _ = read_reply(ws)
                self.assertIn("3,532,800 won", reply)
                self.assertIn("January 6, 2027", reply)
                ws.send_json({"type": "prompt", "voicePrompt": "Thanks, bye.", "last": True})
                reply, _ = read_reply(ws)
                self.assertIn("Thanks for calling NiceFarm", reply)
                ws.send_json({"type": "end"})
            snap = client.get("/api/session/VX0003").json()
            self.assertEqual(snap["outcome"], "info")

    def test_dtmf_confirm_1_files_and_2_cancels(self):
        app, store = make_app()
        with TestClient(app) as client:
            with client.websocket_connect("/ws") as ws:
                ws.send_json(setup_msg(session_id="VX0004"))
                read_reply(ws)
                ws.send_json({"type": "prompt", "voicePrompt": "Claim on NF-1042 — 6 kilos short.", "last": True})
                read_reply(ws)
                ws.send_json({"type": "dtmf", "digit": "1"})
                reply, _ = read_reply(ws)
                self.assertIn("Filed", reply)
                self.assertEqual(store.tickets[-1]["reference"], "CLM-0001")
                ws.send_json({"type": "end"})

                ws2 = client.websocket_connect("/ws")
                with ws2 as ws:
                    ws.send_json(setup_msg(session_id="VX0005"))
                    read_reply(ws)
                    ws.send_json({"type": "prompt", "voicePrompt": "Claim on NF-1042 — 6 kilos short.", "last": True})
                    read_reply(ws)
                    ws.send_json({"type": "dtmf", "digit": "2"})
                    reply, _ = read_reply(ws)
                    self.assertIn("won't file", reply)
                    self.assertEqual(len(store.tickets), 1)
                    ws.send_json({"type": "end"})

    def test_application_reconnect_keeps_state(self):
        app, store = make_app()
        with TestClient(app) as client:
            with client.websocket_connect("/ws") as ws1:
                ws1.send_json(setup_msg(session_id="VX0006"))
                read_reply(ws1)
                ws1.send_json({"type": "prompt", "voicePrompt": "Claim on NF-1042 — 6 kilos short.", "last": True})
                reply, _ = read_reply(ws1)
                self.assertIn("Shall I file this claim", reply)
            # socket dropped; Conversation Relay reconnects with connectionType=reconnect + same sessionId
            with client.websocket_connect("/ws") as ws2:
                ws2.send_json(setup_msg(session_id="VX0006", connectionType="reconnect", reconnectAttempt=1))
                # buffered event replayed after setup: the caller's confirmation
                ws2.send_json({"type": "prompt", "voicePrompt": "Yes.", "last": True})
                reply, _ = read_reply(ws2)
                self.assertIn("Filed", reply)
                self.assertIn("CLM-0001", reply)
                ws2.send_json({"type": "end"})
            snap = client.get("/api/session/VX0006").json()
            self.assertEqual(snap["outcome"], "filed")
            # the reconnect resumed the session without re-greeting
            self.assertEqual(sum(1 for t in snap["transcript"] if t["role"] == "agent" and t["text"] == GREETING), 1)
        self.assertEqual(len(store.tickets), 1)

    def test_end_message_with_handoff_data(self):
        app, _ = make_app(relay_end_delay_ms=0)
        with TestClient(app) as client:
            with client.websocket_connect("/ws") as ws:
                ws.send_json(setup_msg(session_id="VX0007"))
                read_reply(ws)
                ws.send_json({"type": "prompt", "voicePrompt": "Claim on NF-1042 — 6 kilos short.", "last": True})
                read_reply(ws)
                ws.send_json({"type": "prompt", "voicePrompt": "Yes.", "last": True})
                reply, _ = read_reply(ws)
                self.assertIn("Filed", reply)
                end_msg = ws.receive_json()
                self.assertEqual(end_msg["type"], "end")
                handoff = json.loads(end_msg["handoffData"])
                self.assertEqual(handoff["reasonCode"], "claim-filed")
                self.assertEqual(handoff["reference"], "CLM-0001")
                self.assertEqual(handoff["outcome"], "filed")

    def test_idle_silence_prompt(self):
        app, _ = make_app(relay_idle_seconds=0.15)
        with TestClient(app) as client:
            with client.websocket_connect("/ws") as ws:
                ws.send_json(setup_msg(session_id="VX0008"))
                read_reply(ws)  # greeting
                # no caller speech: the idle timer fires and streams a gentle re-prompt
                reply, _ = read_reply(ws)
                self.assertIn("still there", reply)
                ws.send_json({"type": "prompt", "voicePrompt": "Claim on NF-1042 — 6 kilos short.", "last": True})
                reply, _ = read_reply(ws)
                self.assertIn("96,000 won", reply)
                ws.send_json({"type": "end"})

    def test_ws_signature_validation(self):
        token = "12345"
        app, _ = make_app(twilio_auth_token=token, public_base_url="https://claimline.example.test")
        good = twiml.twilio_signature(token, "wss://claimline.example.test/ws", {})
        with TestClient(app) as client:
            # missing / wrong signature is refused before accept
            with self.assertRaises(Exception):
                with client.websocket_connect("/ws", headers={"x-twilio-signature": "bogus"}):
                    pass
            with client.websocket_connect("/ws", headers={"x-twilio-signature": good}) as ws:
                ws.send_json(setup_msg(session_id="VX0009"))
                greeting, _ = read_reply(ws)
                self.assertEqual(greeting, GREETING)
                ws.send_json({"type": "end"})


if __name__ == "__main__":
    unittest.main()
