import unittest
import xml.etree.ElementTree as ET

from claimline import twiml


class TwiMLTest(unittest.TestCase):
    def test_build_conversation_relay_twiml(self):
        xml = twiml.build_conversation_relay_twiml(
            "wss://claimline.example.test/ws",
            connect_action="https://claimline.example.test/conversation-relay-callback",
        )
        root = ET.fromstring(xml)
        self.assertEqual(root.tag, "Response")
        connect = root.find("Connect")
        self.assertIsNotNone(connect)
        self.assertEqual(connect.attrib["action"], "https://claimline.example.test/conversation-relay-callback")
        relay = connect.find("ConversationRelay")
        self.assertIsNotNone(relay)
        self.assertEqual(relay.attrib["url"], "wss://claimline.example.test/ws")
        self.assertEqual(relay.attrib["language"], "en-US")
        self.assertEqual(relay.attrib["interruptible"], "any")
        self.assertEqual(relay.attrib["dtmfDetection"], "true")
        self.assertEqual(relay.attrib["turnDetection"], "true")
        self.assertEqual(relay.attrib["applicationReconnect"], "true")
        self.assertIn("short weight", relay.attrib["hints"])
        params = {p.attrib["name"]: p.attrib["value"] for p in relay.findall("Parameter")}
        self.assertEqual(params["desk"], "claimline")
        # no welcomeGreeting: the greeting text is streamed by the engine on the setup message
        self.assertNotIn("welcomeGreeting", relay.attrib)

    def test_rejects_non_ws_url(self):
        with self.assertRaises(ValueError):
            twiml.build_conversation_relay_twiml("https://example.com/ws")

    def test_to_wss(self):
        self.assertEqual(twiml.to_wss("https://claimline.example.com", "/ws"), "wss://claimline.example.com/ws")
        self.assertEqual(twiml.to_wss("http://localhost:8000/"), "ws://localhost:8000/ws")
        self.assertEqual(twiml.to_wss("https://x.test", "ws"), "wss://x.test/ws")

    def test_signature_roundtrip_sorts_params(self):
        token = "12345"
        url = "https://mycompany.com/myapp.php?foo=1&bar=2"
        params = {
            "CallSid": "CA1234567890ABCDE",
            "Caller": "+12349013030",
            "Digits": "1234",
            "From": "+12349013030",
            "To": "+18005551212",
        }
        sig = twiml.twilio_signature(token, url, params)
        self.assertEqual(sig, twiml.twilio_signature(token, url, dict(reversed(list(params.items())))))
        self.assertTrue(twiml.validate_twilio_signature(token, sig, url, params))
        self.assertFalse(twiml.validate_twilio_signature(token, sig, url, {**params, "Digits": "9999"}))
        self.assertFalse(twiml.validate_twilio_signature(token, sig + "x", url, params))
        self.assertFalse(twiml.validate_twilio_signature(token, None, url, params))
        # websocket upgrade signature: wss:// url from TwiML, no params
        ws_url = "wss://claimline.example.com/ws"
        ws_sig = twiml.twilio_signature(token, ws_url, {})
        self.assertTrue(twiml.validate_twilio_signature(token, ws_sig, ws_url, {}))
        self.assertFalse(twiml.validate_twilio_signature(token, ws_sig, "https://claimline.example.com/ws", {}))


if __name__ == "__main__":
    unittest.main()
