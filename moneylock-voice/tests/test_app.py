import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

try:
    from fastapi.testclient import TestClient

    import app as voice_app

    HAVE_FASTAPI = True
except Exception:  # fastapi not installed in this environment
    HAVE_FASTAPI = False


@unittest.skipUnless(HAVE_FASTAPI, "fastapi is not installed")
class VoiceAppTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.client = TestClient(voice_app.app)

    def test_twiml_contains_conversation_relay(self):
        res = self.client.post("/voice", headers={"host": "demo.example", "x-forwarded-proto": "https"})
        self.assertEqual(res.status_code, 200)
        body = res.text
        self.assertIn("<ConversationRelay", body)
        self.assertIn('url="wss://demo.example/ws"', body)
        self.assertIn('language="ko-KR"', body)
        self.assertIn("welcomeGreeting", body)

    def test_websocket_prompt_and_dtmf(self):
        with self.client.websocket_connect("/ws") as ws:
            ws.send_json({"type": "setup", "sessionId": "s", "callSid": "CA"})
            ws.send_json({"type": "prompt", "voicePrompt": "S-1105-A", "last": True})
            msg = ws.receive_json()
            self.assertEqual(msg["type"], "text")
            self.assertTrue(msg["last"])
            self.assertIn("통과", msg["token"])
            ws.send_json({"type": "dtmf", "digit": "1"})
            msg = ws.receive_json()
            self.assertIn("20,470,000원", msg["token"])

    def test_call_requires_e164(self):
        res = self.client.post("/call", json={"to": "01012345678"})
        self.assertEqual(res.status_code, 400)


if __name__ == "__main__":
    unittest.main()
