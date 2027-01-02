import unittest

from teambrain.local_meko import LocalMeko
from teambrain.memory import ProjectMemory


class LocalMekoTests(unittest.TestCase):
    def setUp(self):
        self.client = LocalMeko()
        self.memory = ProjectMemory.open(self.client, "teambrain-test", "unit test")

    def test_datapack_is_reused_by_name(self):
        again = ProjectMemory.open(self.client, "teambrain-test")
        self.assertEqual(self.memory.datapack_id, again.datapack_id)

    def test_memory_is_shared_across_agents(self):
        conv_a = self.memory.session("claude_code:orders-api", "design")
        self.memory.remember("ADR-006: cancel sets status cancelled, never DELETE", "claude_code:orders-api", conv_a)
        conv_b = self.memory.session("codex:orders-api", "impl")
        res = self.memory.recall("how to cancel an order", "codex:orders-api", conv_b)
        texts = [m["memory"] for m in res["results"]["memory"]]
        self.assertTrue(any("ADR-006" in t for t in texts))

    def test_knowledge_upload_and_search(self):
        r = self.memory.upload_knowledge("sample-project/STANDARDS.md")
        self.assertEqual(r["state"], "completed")
        again = self.memory.upload_knowledge("sample-project/STANDARDS.md")
        self.assertEqual(again["state"], "already_uploaded")
        res = self.memory.knowledgebase_search("problem+json error trace_id", "teambrain:coordinator",
                                               self.memory.control_conversation_id)
        self.assertTrue(res["results"])

    def test_context_search_reports_token_savings(self):
        self.memory.seed_curriculum("sample-project")
        conv = self.memory.session("codex:orders-api", "impl")
        res = self.memory.recall("RFC 7807 error format", "codex:orders-api", conv)
        self.assertIn("token_savings", res)
        self.assertGreater(res["token_savings"]["total_tokens"], 0)

    def test_conversation_turns_are_deduplicated_by_seed(self):
        conv = self.memory.session("codex:orders-api", "impl")
        first = self.memory.record_turn(conv, "codex:orders-api", "in", "out", seed="same")
        second = self.memory.record_turn(conv, "codex:orders-api", "in", "out", seed="same")
        self.assertEqual(first["id"], second["id"])
        self.assertTrue(second.get("deduplicated"))

    def test_artifact_saved(self):
        res = self.memory.save_artifact("review.md", "# ok\n", self.memory.control_conversation_id, "teambrain:review")
        self.assertIn("content_hash", res)


if __name__ == "__main__":
    unittest.main()
