import json
import xml.etree.ElementTree as ET
import unittest

from fastapi.testclient import TestClient

from claimline import domain, twiml
from claimline.server import ServerConfig, create_app
from claimline.store import TicketStore
from tests.mock_http import MockServer


def make_client(**cfg):
    config = ServerConfig(**cfg)
    store = TicketStore(None)
    app = create_app(dataset=domain.load_dataset(), store=store, config=config)
    return TestClient(app), app, store


class HttpApiTest(unittest.TestCase):
    def test_health_and_orders(self):
        client, _, _ = make_client()
        h = client.get("/health").json()
        self.assertEqual(h["status"], "ok")
        self.assertEqual(h["service"], "claimline")
        self.assertFalse(h["llm_enabled"])
        self.assertFalse(h["twilio_number_configured"])
        orders = client.get("/api/orders").json()
        self.assertEqual(len(orders["orders"]), 6)
        o = client.get("/api/orders/NF-1042").json()
        self.assertEqual(o["settlement_preview"], {"gross_krw": 3840000, "fee_krw": 307200, "payout_krw": 3532800})
        self.assertEqual(client.get("/api/orders/NF-0000").status_code, 404)

    def test_twiml_endpoint(self):
        client, _, _ = make_client(public_base_url="https://claimline.example.test")
        r = client.post("/twiml", data={"CallSid": "CA0001", "From": "+18005550100", "To": "+18005550101"})
        self.assertEqual(r.status_code, 200)
        self.assertIn("application/xml", r.headers["content-type"])
        root = ET.fromstring(r.text)
        relay = root.find("Connect/ConversationRelay")
        self.assertEqual(relay.attrib["url"], "wss://claimline.example.test/ws")
        self.assertEqual(relay.attrib["turnDetection"], "true")
        self.assertEqual(root.find("Connect").attrib["action"], "https://claimline.example.test/conversation-relay-callback")
        # alias route for Twilio Agent Connect's /twiml naming
        self.assertEqual(client.post("/twilio/voice", data={}).status_code, 200)

    def test_webhook_signature_validation(self):
        token = "12345"
        client, _, _ = make_client(twilio_auth_token=token, public_base_url="https://claimline.example.test")
        form = {"CallSid": "CA0002", "From": "+18005550100", "To": "+18005550101", "CallStatus": "ringing"}
        # no signature → 403
        self.assertEqual(client.post("/twiml", data=form).status_code, 403)
        sig = twiml.twilio_signature(token, "https://claimline.example.test/twiml", form)
        r = client.post("/twiml", data=form, headers={"X-Twilio-Signature": sig})
        self.assertEqual(r.status_code, 200)
        # wrong path signature on the alias route is rejected
        r = client.post("/twilio/voice", data=form, headers={"X-Twilio-Signature": sig})
        self.assertEqual(r.status_code, 403)
        sig2 = twiml.twilio_signature(token, "https://claimline.example.test/twilio/voice", form)
        self.assertEqual(client.post("/twilio/voice", data=form, headers={"X-Twilio-Signature": sig2}).status_code, 200)

    def test_connect_action_callback_captures_handoff(self):
        client, app, _ = make_client()
        handoff = json.dumps({"reasonCode": "claim-filed", "reference": "CLM-0001", "outcome": "filed"})
        r = client.post("/conversation-relay-callback", data={"HandoffData": handoff, "CallSid": "CA0003", "CallStatus": "completed"})
        self.assertEqual(r.status_code, 200)
        self.assertIn("<Response", r.text)
        self.assertEqual(app.state.callbacks[-1]["handoff"]["reasonCode"], "claim-filed")

    def test_simulate_endpoint(self):
        client, _, _ = make_client()
        turns = [
            {"say": "Hi, I'm calling about a short delivery on order NF-1042."},
            {"say": "We received 6 kilos less than invoiced."},
            {"say": "Yes, please file it."},
        ]
        r = client.post("/api/simulate", json={"id": "t1", "turns": turns})
        self.assertEqual(r.status_code, 200)
        data = r.json()
        self.assertEqual(data["outcome"], "filed")
        self.assertEqual(data["ticket"]["reference"], "CLM-0001")
        self.assertEqual(data["ticket"]["adjustment_krw"], 96000)
        self.assertEqual(len(data["turns"]), 3)
        self.assertEqual(client.post("/api/simulate", json={"turns": []}).status_code, 400)
        # dtmf turns work too
        r = client.post("/api/simulate", json={"turns": [{"dtmf": "2"}, {"dtmf": "1"}, {"dtmf": "0"}, {"dtmf": "4"}, {"dtmf": "2"}]})
        self.assertIn("3,532,800 won", r.json()["turns"][-1]["reply"])

    def test_outbound_call_not_configured_and_invalid_number(self):
        client, _, _ = make_client()
        r = client.post("/api/outbound-call", json={"to": "+15551234567"})
        self.assertEqual(r.status_code, 503)
        self.assertEqual(r.json()["error"], "twilio_not_configured")

    def test_outbound_call_places_call_via_twilio_api(self):
        captured = {}

        def responder(method, path, headers, body):
            captured["path"] = path
            captured["body"] = body
            captured["auth"] = headers.get("Authorization", "")
            return 201, json.dumps({"sid": "CA9999", "status": "queued", "to": "+15551234567", "from": "+15550001111"}), {"Content-Type": "application/json"}

        with MockServer(responder) as srv:
            client, _, _ = make_client(twilio_account_sid="AC123", twilio_auth_token="tok", twilio_caller_id="+15550001111",
                                       public_base_url="https://claimline.example.test", twilio_api_base=srv.base)
            r = client.post("/api/outbound-call", json={"to": "+15551234567"})
            self.assertEqual(r.status_code, 200)
            self.assertEqual(r.json()["sid"], "CA9999")
            self.assertIn("/2010-04-01/Accounts/AC123/Calls.json", captured["path"])
            self.assertIn("To=%2B15551234567", captured["body"])
            self.assertIn("Url=https%3A%2F%2Fclaimline.example.test%2Ftwiml", captured["body"])
            self.assertTrue(captured["auth"].startswith("Basic "))
            # invalid destination is rejected before calling Twilio
            r = client.post("/api/outbound-call", json={"to": "010-1234-5678"})
            self.assertEqual(r.status_code, 400)

    def test_static_demo_is_served(self):
        client, _, _ = make_client()
        r = client.get("/")
        self.assertEqual(r.status_code, 200)
        self.assertIn("ClaimLine", r.text)
        self.assertEqual(client.get("/engine.js").status_code, 200)
        self.assertEqual(client.get("/data/orders.json").status_code, 200)


if __name__ == "__main__":
    unittest.main()
