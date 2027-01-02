import tempfile
import unittest
from pathlib import Path

from teambrain import bench
from teambrain.agents import CodingAgent, ReviewAgent
from teambrain.cli import learn_once
from teambrain.llm import ScriptedLLM
from teambrain.local_meko import LocalMeko
from teambrain.memory import ProjectMemory
from teambrain.scripted import SCRIPTED

ROOT = Path(__file__).resolve().parent.parent


class PipelineTests(unittest.TestCase):
    def setUp(self):
        self.client = LocalMeko()
        self.memory = ProjectMemory.open(self.client, "teambrain-pipeline", "test")
        self.memory.seed_curriculum(str(ROOT / "sample-project"))
        self.learned = learn_once(self.memory)
        self.tasks = {t["id"]: t for t in bench.load_tasks(ROOT / "benchmark" / "tasks.json")}

    def test_agent_b_follows_decision_saved_by_agent_a(self):
        agent = CodingAgent("codex", "codex:orders-api", ScriptedLLM(SCRIPTED), self.memory)
        session = self.memory.session("codex:orders-api", "cancel order")
        run = agent.implement(self.tasks["T3"], session, use_memory=True)
        self.assertEqual(run["violations"], 0, run["checker"]["violations"])
        sources = " ".join(i["text"] for i in run["context_items"])
        self.assertIn("ADR-006", sources)  # the memory Agent A saved is recalled by Agent B

    def test_baseline_agent_without_meko_breaks_standards(self):
        agent = CodingAgent("codex", "codex:orders-api", ScriptedLLM(SCRIPTED), None)
        run = agent.implement(self.tasks["T3"], "no-session", use_memory=False)
        self.assertGreater(run["violations"], 0)
        self.assertEqual(run["context_items"], [])

    def test_review_agent_reports_violations_and_sources(self):
        agent = CodingAgent("codex", "codex:orders-api", ScriptedLLM(SCRIPTED), self.memory)
        session = self.memory.session("codex:orders-api", "cancel order")
        run = agent.implement(self.tasks["T3"], session, use_memory=True)
        review = ReviewAgent().review(self.tasks["T3"], run)
        self.assertIn("violations: **0**", review["report"])
        self.assertIn("Meko sources consulted", review["report"])

    def test_benchmark_meko_beats_baseline(self):
        with tempfile.TemporaryDirectory() as tmp:
            llm = ScriptedLLM(SCRIPTED)
            results = bench.run_benchmark(self.memory, llm, list(self.tasks.values()), tmp, "local-offline")
            b = results["summary"]["baseline"]
            m = results["summary"]["meko"]
            self.assertEqual(b["violations_total"], 21)
            self.assertEqual(m["violations_total"], 0)
            self.assertTrue((Path(tmp) / "RESULTS.md").exists())
            self.assertTrue((Path(tmp) / "results.json").exists())


if __name__ == "__main__":
    unittest.main()
