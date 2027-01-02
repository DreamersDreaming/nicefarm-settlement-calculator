import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from desk import Desk  # noqa: E402
from intents import parse_intent  # noqa: E402


class DeskTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.desk = Desk()

    # ---- snapshot integrity ----

    def test_batch_totals_match_published_snapshot(self):
        t = self.desk.totals
        self.assertEqual(t["lots"], 5)
        self.assertEqual(t["byVerdict"], {"PASS": 2, "REVIEW": 1, "HOLD": 1, "CONFLICT": 1})
        self.assertEqual(t["invoiced"], 20470000)
        self.assertEqual(t["passInvoiced"], 10800000)
        self.assertEqual(t["heldInvoiced"], 9670000)
        self.assertEqual(t["advanceAmount"], 5200000)

    # ---- intent parsing ----

    def test_lot_intent_by_id(self):
        intent = parse_intent("S-1105-A 어때?", self.desk)
        self.assertEqual(intent, {"intent": "lot", "lot_id": "S-1105-A"})

    def test_lot_intent_by_spoken_korean_letters(self):
        intent = parse_intent("에스 1105 에이", self.desk)
        self.assertEqual(intent, {"intent": "lot", "lot_id": "S-1105-A"})

    def test_lot_intent_ambiguous_digits(self):
        intent = parse_intent("1106", self.desk)
        self.assertEqual(intent["intent"], "ambiguous")
        self.assertEqual(sorted(intent["lot_ids"]), ["S-1106-B", "S-1106-C"])

    def test_summary_intent(self):
        self.assertEqual(parse_intent("전체 요약 해줘", self.desk)["intent"], "summary")

    def test_verdict_intents(self):
        self.assertEqual(parse_intent("통과된 건 알려줘", self.desk), {"intent": "verdict_list", "verdict": "PASS"})
        self.assertEqual(parse_intent("보류 건 뭐야", self.desk), {"intent": "verdict_list", "verdict": "HOLD"})
        self.assertEqual(parse_intent("검토 건", self.desk), {"intent": "verdict_list", "verdict": "REVIEW"})
        self.assertEqual(parse_intent("불일치 건", self.desk), {"intent": "verdict_list", "verdict": "CONFLICT"})

    def test_advance_intent(self):
        self.assertEqual(parse_intent("선지급 가능 금액이 얼마야?", self.desk)["intent"], "advance")

    def test_help_and_fallback(self):
        self.assertEqual(parse_intent("도움말", self.desk)["intent"], "help")
        self.assertEqual(parse_intent("오늘 날씨 어때", self.desk)["intent"], "fallback")

    # ---- replies ----

    def test_lot_reply_pass(self):
        reply = self.desk.reply("S-1105-A")
        self.assertIn("통과", reply)
        self.assertIn("4,800,000원", reply)
        self.assertIn("2,350,000원", reply)

    def test_lot_reply_conflict_lists_evidence_issues(self):
        reply = self.desk.reply("S-1108-E")
        self.assertIn("불일치", reply)
        self.assertIn("누락", reply)
        self.assertIn("3,120,000원", reply)

    def test_summary_reply_numbers(self):
        reply = self.desk.reply("전체 요약")
        self.assertIn("20,470,000원", reply)
        self.assertIn("9,670,000원", reply)
        self.assertIn("47.2퍼센트", reply)
        self.assertIn("5,200,000원", reply)

    def test_verdict_list_reply(self):
        reply = self.desk.reply("통과된 건")
        self.assertIn("S-1105-A", reply)
        self.assertIn("S-1106-B", reply)

    def test_advance_reply(self):
        reply = self.desk.reply("선지급")
        self.assertIn("2,350,000원", reply)
        self.assertIn("2,850,000원", reply)
        self.assertIn("5,200,000원", reply)

    def test_dtmf_fallback(self):
        self.assertIn("20,470,000원", self.desk.handle_dtmf("1"))
        self.assertEqual(self.desk.handle_dtmf("9"), self.desk.fallback_text())


if __name__ == "__main__":
    unittest.main()
