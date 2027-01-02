import unittest

from claimline import nlu


class NLUTest(unittest.TestCase):
    def test_number_words_are_normalised(self):
        self.assertEqual(nlu.normalize("Three boxes were crushed."), "3 boxes were crushed.")
        self.assertEqual(nlu.normalize("It was twenty four kilos short."), "it was 24 kilos short.")
        self.assertEqual(nlu.normalize("twelve kilos"), "12 kilos")
        self.assertEqual(nlu.normalize("one hundred kilos"), "100 kilos")

    def test_order_id_variants(self):
        for text in ["NF-1042", "nf 1042", "N F 1042", "order 1042", "order number is 1042", "NiceFarm 1042"]:
            p = nlu.parse_utterance("claim on " + text)
            self.assertEqual(p["order_id"], "NF-1042", text)
        # a bare 4-digit number is only accepted when the agent asked for the order number
        self.assertIsNone(nlu.parse_utterance("claim on 1042")["order_id"])
        self.assertEqual(nlu.parse_utterance("1042", state="need_order")["order_id"], "NF-1042")

    def test_claim_type_detection(self):
        cases = {
            "We received 6 kilos less than invoiced.": "short_weight",
            "Order NF-1042 has a weight problem.": "short_weight",
            "Three boxes of apples were crushed on NF-1049.": "damaged",
            "Two boxes were damaged.": "damaged",
            "I have a grade issue with order NF-1045.": "grade_mismatch",
            "the grade is wrong on 40 kilos": "grade_mismatch",
        }
        for text, expected in cases.items():
            self.assertEqual(nlu.parse_utterance(text)["claim_type"], expected, text)

    def test_latest_claim_type_wins_on_correction(self):
        p = nlu.parse_utterance("Actually, hold on — it's short weight, 8 kilos.", state="need_confirm", current_claim_type="damaged")
        self.assertEqual(p["claim_type"], "short_weight")
        self.assertEqual(p["short_kg"], 8.0)

    def test_quantity_slots(self):
        p = nlu.parse_utterance("We received 6 kilos less than invoiced.")
        self.assertEqual(p["short_kg"], 6.0)
        p = nlu.parse_utterance("3 kilos.", state="need_quantity", current_claim_type="short_weight")
        self.assertEqual(p["short_kg"], 3.0)
        p = nlu.parse_utterance("Three boxes of apples were crushed on NF-1049.")
        self.assertEqual(p["damaged_boxes"], 3)
        p = nlu.parse_utterance("On NF-1049, five boxes were damaged.")
        self.assertEqual(p["damaged_boxes"], 5)
        p = nlu.parse_utterance("12 kilos were damaged on NF-1049")
        self.assertEqual(p["damaged_kg"], 12.0)
        p = nlu.parse_utterance("Claim on NF-1045 — the grade is wrong on 40 kilos.")
        self.assertEqual(p["affected_kg"], 40.0)

    def test_grade_extraction(self):
        self.assertEqual(nlu.parse_utterance("It arrived as grade A.")["observed_grade"], "A")
        self.assertEqual(nlu.parse_utterance("Grade A.")["observed_grade"], "A")
        self.assertEqual(nlu.parse_utterance("it arrived as B", state="need_grade")["observed_grade"], "B")
        self.assertEqual(nlu.parse_utterance("grade special", state="need_grade")["observed_grade"], "Special")
        self.assertEqual(nlu.parse_utterance("A", state="need_grade")["observed_grade"], "A")
        # outside need_grade a lone 'a' article is not a grade
        self.assertIsNone(nlu.parse_utterance("it is a short delivery")["observed_grade"])

    def test_intents(self):
        cases = [
            ("Someone got sick from the strawberries.", "start", "sensitive"),
            ("Can I talk to a real person?", "start", "human"),
            ("Let me talk to a human.", "start", "human"),
            ("Can you repeat that?", "need_confirm", "repeat"),
            ("How did you get 96,000?", "need_confirm", "explain"),
            ("Yes, please file it.", "need_confirm", "confirm"),
            ("No.", "need_confirm", "deny"),
            ("Okay, thanks. Bye.", "open", "goodbye"),
            ("When will I get paid for NF-1042?", "start", "status"),
            ("Settlement status.", "need_intent", "status"),
            ("I need to file a claim for NF-1042.", "start", "claim"),
            ("NF-1051.", "start", "order_only"),
            ("Uhh, blorp.", "start", "unknown"),
            ("Hello.", "start", "greeting"),
        ]
        for text, state, expected in cases:
            self.assertEqual(nlu.parse_utterance(text, state=state)["intent"], expected, text)

    def test_confirm_deny_do_not_leak_outside_confirm_state(self):
        self.assertNotEqual(nlu.parse_utterance("Yes, please.", state="open")["intent"], "confirm")
        self.assertNotEqual(nlu.parse_utterance("No.", state="open")["intent"], "deny")


if __name__ == "__main__":
    unittest.main()
