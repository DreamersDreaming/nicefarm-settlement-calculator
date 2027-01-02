import base64
import hashlib
import json
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from teambrain.meko import MekoClient, MekoError


class MockMeko(BaseHTTPRequestHandler):
    calls = []
    datapacks = [{"datapack_name": "teambrain-orders-api", "datapack_id": "dp-1"}]
    s3_body = b""

    def log_message(self, *args):
        pass

    def _json(self, status, payload):
        body = json.dumps(payload).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path == "/api/v1/datapacks":
            self._json(200, {"data": self.datapacks})
        else:
            self._json(404, {})

    def do_POST(self):
        length = int(self.headers.get("Content-Length", "0"))
        raw = self.rfile.read(length)
        if self.path == "/api/v1/datapacks":
            body = json.loads(raw)
            MockMeko.datapacks.append({"datapack_name": body["name"], "datapack_id": "dp-new"})
            self._json(201, {"data": {"datapack_id": "dp-new", "name": body["name"]}})
            return
        if self.path == "/s3":
            MockMeko.s3_body = raw
            self.send_response(204)
            self.end_headers()
            return
        if self.path == "/mcp":
            rpc = json.loads(raw)
            name = rpc["params"]["name"]
            args = rpc["params"]["arguments"]
            MockMeko.calls.append((name, args))
            if name == "conversation_create":
                result = {"id": "conv-1", "agent_id": args["agent_id"]}
            elif name == "memory_add":
                result = {"results": [{"id": "mem-1", "memory": args["text"], "event": "ADD"}]}
            elif name == "context_search":
                result = {"results": {"knowledge_base": [], "memory": [{"id": "mem-1", "memory": "R1", "score": 0.9}],
                                      "conversation": {"hits": [], "thread": []}},
                          "token_savings": {"total_tokens": 5000, "tokens_sent": 300, "tokens_saved": 4700}}
            elif name == "knowledgebase_upload_document":
                result = {"url": f"http://127.0.0.1:{MockMeko.port}/s3",
                          "fields": {"key": "k/STANDARDS.md", "policy": "p", "x-amz-signature": "sig"},
                          "key": "k/STANDARDS.md"}
            elif name == "knowledgebase_document_status":
                result = {"state": "completed"}
            elif name == "boom":
                msg = {"jsonrpc": "2.0", "id": rpc["id"], "result": {"isError": True, "content": [{"type": "text", "text": "nope"}]}}
                body = ("event: message\ndata: " + json.dumps(msg) + "\n\n").encode()
                self.send_response(200)
                self.send_header("Content-Type", "text/event-stream")
                self.end_headers()
                self.wfile.write(body)
                return
            else:
                result = {"ok": True}
            msg = {"jsonrpc": "2.0", "id": rpc["id"], "result": {"isError": False,
                   "content": [{"type": "text", "text": json.dumps(result)}]}}
            body = ("event: message\ndata: " + json.dumps(msg) + "\n\n").encode()
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        self._json(404, {})


class MekoClientTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = ThreadingHTTPServer(("127.0.0.1", 0), MockMeko)
        MockMeko.port = cls.server.server_address[1]
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()

    def client(self):
        MockMeko.calls = []
        base = f"http://127.0.0.1:{MockMeko.port}"
        return MekoClient(api_key="mko_tkn_test", mcp_url=base + "/mcp", api_base=base + "/api/v1")

    def test_missing_key_raises(self):
        old = __import__("os").environ.pop("MEKO_API_KEY", None)
        try:
            with self.assertRaises(MekoError):
                MekoClient(api_key="")
        finally:
            if old:
                __import__("os").environ["MEKO_API_KEY"] = old

    def test_ensure_datapack_reuses_existing_name(self):
        c = self.client()
        self.assertEqual(c.ensure_datapack("teambrain-orders-api"), "dp-1")
        self.assertEqual(c.ensure_datapack("brand-new-name"), "dp-new")
        self.assertEqual(MockMeko.calls, [])

    def test_mcp_sse_response_is_parsed(self):
        c = self.client()
        conv = c.conversation_create("dp-1", "claude_code:orders-api", "design", "s1")
        self.assertEqual(conv, "conv-1")
        res = c.memory_add("dp-1", conv, "claude_code:orders-api", "ADR-006 soft cancel", {"adr": "ADR-006"})
        self.assertEqual(res["results"][0]["id"], "mem-1")
        name, args = MockMeko.calls[-1]
        self.assertEqual(name, "memory_add")
        self.assertEqual(json.loads(args["metadata"])["adr"], "ADR-006")

    def test_context_search_payload(self):
        c = self.client()
        res = c.context_search("dp-1", "conv-1", "codex:orders-api", "error format", 3)
        self.assertEqual(res["token_savings"]["tokens_sent"], 300)

    def test_tool_error_raises(self):
        c = self.client()
        with self.assertRaises(MekoError):
            c._mcp("boom", {})

    def test_knowledge_upload_multipart_flow(self):
        c = self.client()
        content = b"# Standards\nR1 problem+json\n"
        res = c.knowledgebase_upload_document("dp-1", "conv-1", "teambrain:coordinator", "STANDARDS.md", content)
        self.assertEqual(res["state"], "completed")
        body = MockMeko.s3_body
        self.assertIn(b'name="key"', body)
        self.assertIn(b'name="file"; filename="STANDARDS.md"', body)
        self.assertIn(content, body)
        # fields must precede the file field (S3 POST policy requirement)
        self.assertLess(body.index(b'name="policy"'), body.index(b'name="file"'))
        name, args = MockMeko.calls[0]
        self.assertEqual(args["content_hash"], hashlib.sha256(content).hexdigest())
        self.assertEqual(args["content_head_base64"], base64.b64encode(content).decode())


if __name__ == "__main__":
    unittest.main()
