import json
import unittest
import urllib.error

from claimline.llm import LLMAdapter, adapter_from_env
from claimline.outbound import OutboundCallError, place_outbound_call
from tests.mock_http import MockServer


def anthropic_reply(text):
    return json.dumps({"id": "msg_1", "type": "message", "role": "assistant", "content": [{"type": "text", "text": text}]})


def openai_reply(text):
    return json.dumps({"id": "chatcmpl-1", "choices": [{"index": 0, "message": {"role": "assistant", "content": text}}]})


def gemini_reply(text):
    return json.dumps({"candidates": [{"content": {"role": "model", "parts": [{"text": text}]}}]})


PROPOSAL = json.dumps({"intent": "claim", "claim_type": "short_weight", "short_kg": 6, "order_id": "NF-1042",
                       "adjustment_krw": 999999, "confidence": 0.92})


class LLMAdapterTest(unittest.TestCase):
    def test_anthropic_request_shape_and_parse(self):
        with MockServer(lambda m, p, h, b: (200, anthropic_reply("```json\n" + PROPOSAL + "\n```"), {"Content-Type": "application/json"})) as srv:
            adapter = LLMAdapter("anthropic", "sk-test", api_base=srv.base)
            out = adapter.propose("we're down six", state="start", slots={}, intent=None)
            self.assertEqual(out["intent"], "claim")
            self.assertEqual(out["claim_type"], "short_weight")
            self.assertEqual(out["short_kg"], 6)
            self.assertNotIn("adjustment_krw", out)  # money keys are stripped
            req = srv.requests[0]
            self.assertEqual(req["path"], "/v1/messages")
            self.assertEqual(req["headers"]["x-api-key"], "sk-test")
            body = json.loads(req["body"])
            self.assertEqual(body["model"], "claude-haiku-4-5-20251001")
            self.assertIn("Never compute", body["system"])
            self.assertEqual(body["messages"][0]["role"], "user")

    def test_openai_request_shape_and_parse(self):
        with MockServer(lambda m, p, h, b: (200, openai_reply(PROPOSAL), {"Content-Type": "application/json"})) as srv:
            adapter = LLMAdapter("openai", "sk-test", api_base=srv.base)
            out = adapter.propose("we're down six")
            self.assertEqual(out["short_kg"], 6)
            req = srv.requests[0]
            self.assertEqual(req["path"], "/v1/chat/completions")
            self.assertEqual(req["headers"]["authorization"], "Bearer sk-test")
            body = json.loads(req["body"])
            self.assertEqual(body["model"], "gpt-4o-mini")
            self.assertEqual(body["response_format"], {"type": "json_object"})
            self.assertEqual(body["messages"][0]["role"], "system")

    def test_gemini_request_shape_and_parse(self):
        with MockServer(lambda m, p, h, b: (200, gemini_reply(PROPOSAL), {"Content-Type": "application/json"})) as srv:
            adapter = LLMAdapter("gemini", "g-key", api_base=srv.base)
            out = adapter.propose("we're down six")
            self.assertEqual(out["claim_type"], "short_weight")
            req = srv.requests[0]
            self.assertIn("/v1beta/models/gemini-2.5-flash:generateContent?key=g-key", req["path"])
            body = json.loads(req["body"])
            self.assertIn("system_instruction", body)
            self.assertEqual(body["generationConfig"]["responseMimeType"], "application/json")

    def test_http_error_returns_none(self):
        with MockServer(lambda m, p, h, b: (500, json.dumps({"error": "boom"}), {"Content-Type": "application/json"})) as srv:
            adapter = LLMAdapter("anthropic", "sk-test", api_base=srv.base)
            self.assertIsNone(adapter.propose("hello"))
            self.assertIn("HTTP 500", adapter.last_error)

    def test_invalid_json_returns_none(self):
        with MockServer(lambda m, p, h, b: (200, anthropic_reply("I think it is about short weight!"), {"Content-Type": "application/json"})) as srv:
            adapter = LLMAdapter("anthropic", "sk-test", api_base=srv.base)
            self.assertIsNone(adapter.propose("hello"))

    def test_adapter_from_env(self):
        self.assertIsNone(adapter_from_env({}))
        self.assertIsNone(adapter_from_env({"LLM_PROVIDER": "anthropic"}))  # no key → disabled
        a = adapter_from_env({"LLM_PROVIDER": "anthropic", "ANTHROPIC_API_KEY": "sk-x", "LLM_MODEL": "claude-x"})
        self.assertIsInstance(a, LLMAdapter)
        self.assertEqual(a.model, "claude-x")


class OutboundTest(unittest.TestCase):
    def test_invalid_number(self):
        with self.assertRaises(OutboundCallError) as ctx:
            place_outbound_call("010-0000-0000", "+15550001111", "https://x.test/twiml", "AC1", "tok")
        self.assertIn("E.164", str(ctx.exception))

    def test_http_error_maps_to_outbound_error(self):
        def responder(m, p, h, b):
            return 401, json.dumps({"code": 20003, "message": "Authenticate"}), {"Content-Type": "application/json"}

        with MockServer(responder) as srv:
            with self.assertRaises(OutboundCallError) as ctx:
                place_outbound_call("+15551234567", "+15550001111", "https://x.test/twiml", "AC1", "tok", api_base=srv.base)
            self.assertEqual(ctx.exception.status, 401)


if __name__ == "__main__":
    unittest.main()
