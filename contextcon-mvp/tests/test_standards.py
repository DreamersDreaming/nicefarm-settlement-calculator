import unittest

from teambrain.scripted import SCRIPTED
from teambrain.standards import check_citations, check_source, claimed_rules


class CheckerTests(unittest.TestCase):
    def test_compliant_reply_passes_all_rules(self):
        result = check_source(SCRIPTED[("T1", True)])
        self.assertEqual(result["violations"], [], result["violations"])
        self.assertEqual(len(result["passed"]), 6)

    def test_baseline_reply_fails_standards(self):
        result = check_source(SCRIPTED[("T1", False)])
        failed = {v["rule"] for v in result["violations"]}
        self.assertEqual(failed, {"R1", "R2", "R3", "R4", "R5", "R6"})

    def test_each_meko_reply_is_clean(self):
        for task in ("T1", "T2", "T3", "T4"):
            result = check_source(SCRIPTED[(task, True)])
            self.assertEqual(result["violations"], [], (task, result["violations"]))

    def test_claimed_rules_and_overclaim_detection(self):
        source = SCRIPTED[("T1", False)]
        self.assertEqual(claimed_rules(source), ["R1", "R2", "R3", "R4", "R5", "R6"])
        over = check_citations(source)
        self.assertEqual(set(over), {"R1", "R2", "R3", "R4", "R5", "R6"})

    def test_r4_float_money(self):
        src = SCRIPTED[("T1", False)]
        rules = {v["rule"] for v in check_source(src)["violations"]}
        self.assertIn("R4", rules)

    def test_invalid_python_still_returns_result(self):
        result = check_source("def broken(:\n  pass")
        self.assertTrue(any(v["rule"] == "R2" for v in result["violations"]))


if __name__ == "__main__":
    unittest.main()
