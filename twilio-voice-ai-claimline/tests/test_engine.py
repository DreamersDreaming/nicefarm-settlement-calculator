import json
import tempfile
import unittest
from pathlib import Path

from claimline.engine import ClaimEngine, GREETING, GOODBYE_TEXT
from claimline.store import TicketStore


def make_engine(store=None, llm=None):
    ds = json.loads((Path(__file__).resolve().parent.parent / "data" / "orders.json").read_text(encoding="utf-8"))
    return ClaimEngine(ds, store=store, llm=llm)


class EngineLifecycleTest(unittest.TestCase):
    def test_greeting(self):
        e = make_engine()
        self.assertEqual(e.greeting(), GREETING)
        self.assertEqual(e.state, "start")
        self.assertEqual(e.transcript[0], {"role": "agent", "text": GREETING})
        self.assertIn("press 1", GREETING)

    def test_unknown_reprompt_then_human(self):
        e = make_engine()
        e.greeting()
        r = e.handle_utterance("Uhh, blorp.")
        self.assertEqual(r["intent"], "unknown")
        self.assertIn("didn't catch that", r["reply"])
        self.assertEqual(e.state, "start")
        r = e.handle_utterance("Let me talk to a human.")
        self.assertEqual(r["intent"], "human")
        self.assertEqual(e.ticket["type"], "callback")
        self.assertEqual(e.ticket["status"], "open")
        self.assertEqual(e.outcome, "callback")
        self.assertEqual(e.state, "ended")

    def test_status_then_new_request_after_ended(self):
        store = TicketStore(None)
        e = make_engine(store=store)
        e.greeting()
        r = e.handle_utterance("When will I get paid for NF-1042?")
        self.assertIn("3,532,800 won", r["reply"])
        self.assertEqual(e.outcome, "info")
        e.handle_utterance("No, that's all. Thanks.")
        self.assertEqual(e.state, "ended")
        r = e.handle_utterance("Thanks, bye.")
        self.assertEqual(r["reply"], GOODBYE_TEXT)
        # a brand-new claim on the same call starts a fresh request and gets the next ticket ref
        r = e.handle_utterance("Now file a claim on NF-1042, 6 kilos short.")
        self.assertEqual(e.state, "need_confirm")
        r = e.handle_utterance("Yes.")
        self.assertIn("CLM-0001", r["reply"])
        self.assertEqual(e.state, "ended")

    def test_short_weight_out_of_range_escalates(self):
        e = make_engine()
        e.greeting()
        r = e.handle_utterance("Claim on NF-1042 — 500 kilos short.")
        self.assertEqual(e.ticket["type"], "out_of_range_review")
        self.assertEqual(e.ticket["status"], "pending_review")
        self.assertIsNone(e.ticket["adjustment_krw"])
        self.assertEqual(e.outcome, "pending_review")
        self.assertEqual(e.state, "ended")
        self.assertIn("more than the whole 240 kilo delivery", r["reply"])

    def test_grade_no_discrepancy(self):
        e = make_engine()
        e.greeting()
        e.handle_utterance("Grade issue on NF-1049.")
        r = e.handle_utterance("It arrived as Special.")
        self.assertIn("already shows A grade", r["reply"])
        self.assertEqual(e.state, "open")
        self.assertIsNone(e.ticket)
        self.assertEqual(e.last_calc["policy"], "no_discrepancy")

    def test_damaged_in_kilos(self):
        e = make_engine()
        e.greeting()
        e.handle_utterance("Damaged goods on NF-1049 — 12 kilos.")
        self.assertEqual(e.state, "need_confirm")
        self.assertEqual(e.last_calc["damaged_kg"], 12.0)
        self.assertEqual(e.last_calc["adjustment_krw"], 42000)
        self.assertIn("42,000 won", e.last_reply)
        r = e.handle_utterance("Yes.")
        self.assertEqual(e.ticket["status"], "approved")
        self.assertEqual(e.ticket["adjustment_krw"], 42000)

    def test_repeat_and_explain_and_reprompt_at_confirm(self):
        e = make_engine()
        e.greeting()
        e.handle_utterance("Claim on NF-1042 — 6 kilos short.")
        readback = e.last_reply
        r = e.handle_utterance("Can you repeat that?")
        self.assertEqual(r["intent"], "repeat")
        self.assertEqual(r["reply"], readback)
        r = e.handle_utterance("Hmm, not sure.")
        self.assertIn("Would you like me to file this claim?", r["reply"])
        self.assertEqual(e.state, "need_confirm")
        e.handle_utterance("How did you get 96,000?")
        self.assertIn("6 kilos at 16,000 won per kilo is 96,000 won", r["reply"] if False else e.last_reply)
        r = e.handle_utterance("Yes.")
        self.assertIn("Filed", r["reply"])

    def test_goodbye_at_confirm_cancels_without_ticket(self):
        e = make_engine()
        e.greeting()
        e.handle_utterance("Claim on NF-1042 — 6 kilos short.")
        r = e.handle_utterance("Thanks, bye.")
        self.assertIn("won't file anything", r["reply"])
        self.assertEqual(e.outcome, "cancelled")
        self.assertIsNone(e.ticket)
        self.assertEqual(e.state, "ended")

    def test_dtmf_confirm_and_cancel_and_start_choices(self):
        e = make_engine()
        e.greeting()
        r = e.handle_dtmf("9")
        self.assertIn("Press 1 for a claim, or 2 for settlement status", r["reply"])
        r = e.handle_dtmf("1")
        self.assertEqual(r["intent"], "claim")
        self.assertEqual(e.state, "need_order")
        for d in "1042":
            r = e.handle_dtmf(d)
        self.assertEqual(e.state, "need_claim_type")
        self.assertIn("What happened", r["reply"])
        e.handle_utterance("6 kilos short")
        r = e.handle_dtmf("2")
        self.assertEqual(r["intent"], "deny")
        self.assertEqual(e.outcome, "cancelled")
        self.assertIsNone(e.ticket)
        # status by keypad with a fresh engine
        e2 = make_engine()
        e2.greeting()
        e2.handle_dtmf("2")
        for d in "1042":
            r = e2.handle_dtmf(d)
        self.assertIn("3,532,800 won", r["reply"])
        self.assertEqual(e2.outcome, "info")
        e2.handle_utterance("Claim on NF-1042 — 6 kilos short.")
        r = e2.handle_dtmf("1")
        self.assertIn("CLM-0001", r["reply"])
        self.assertEqual(e2.outcome, "filed")

    def test_dtmf_bad_digit_in_need_order(self):
        e = make_engine()
        e.greeting()
        e.handle_dtmf("2")
        r = e.handle_dtmf("*")
        self.assertIn("number keys", r["reply"])
        self.assertEqual(e.state, "need_order")

    def test_sensitive_never_computes_money(self):
        e = make_engine()
        e.greeting()
        r = e.handle_utterance("The strawberries made my customer sick, she is in hospital. Order NF-1042.")
        self.assertEqual(r["intent"], "sensitive")
        self.assertEqual(e.ticket["type"], "food_safety_escalation")
        self.assertIsNone(e.last_calc)
        self.assertEqual(e.outcome, "callback")

    def test_trace_records_tools(self):
        e = make_engine()
        e.greeting()
        e.handle_utterance("Claim on NF-1042 — 6 kilos short.")
        e.handle_utterance("Yes.")
        steps = [t["step"] for t in e.trace]
        for expected in ["session", "nlu", "lookup_order", "compute_claim", "policy_check", "file_ticket"]:
            self.assertIn(expected, steps)
        self.assertEqual(len(e.transcript), 5)  # greeting, caller, agent, caller, agent


class TicketStoreTest(unittest.TestCase):
    def test_sequential_refs_and_persistence(self):
        with tempfile.TemporaryDirectory() as td:
            path = Path(td) / "tickets.jsonl"
            s1 = TicketStore(str(path))
            self.assertEqual(s1.next_ref(), "CLM-0001")
            s1.add({"reference": "CLM-0001", "type": "callback", "status": "open"})
            s2 = TicketStore(str(path))
            self.assertEqual(s2.seq, 1)
            self.assertEqual(s2.next_ref(), "CLM-0002")
            self.assertEqual(len(s2.tickets), 1)


class FakeLLM:
    def __init__(self, proposal):
        self.proposal = proposal
        self.calls = 0

    def propose(self, text, state=None, slots=None, intent=None):
        self.calls += 1
        return self.proposal


class EngineLLMAssistTest(unittest.TestCase):
    def test_llm_only_fills_understanding_and_cannot_change_money(self):
        # deterministic parser sees nothing here; the (mocked) LLM proposes the slots.
        llm = FakeLLM({"intent": "claim", "claim_type": "short_weight", "short_kg": 6,
                       "order_id": "NF-1042", "adjustment_krw": 999999, "confidence": 0.9})
        e = make_engine(llm=llm)
        e.greeting()
        r = e.handle_utterance("we're down six on the strawberry delivery, order NF-1042")
        self.assertEqual(llm.calls, 1)
        self.assertEqual(e.state, "need_confirm")
        self.assertEqual(e.last_calc["adjustment_krw"], 96000)  # computed by the ledger, not the LLM
        self.assertIn("96,000 won", r["reply"])
        r = e.handle_utterance("Yes.")
        self.assertEqual(e.ticket["adjustment_krw"], 96000)
        self.assertEqual(e.ticket["status"], "approved")

    def test_llm_failure_falls_back_to_deterministic(self):
        class FailingLLM:
            def propose(self, *a, **k):
                return None
        e = make_engine(llm=FailingLLM())
        e.greeting()
        r = e.handle_utterance("Uhh, blorp.")
        self.assertEqual(r["intent"], "unknown")
        r = e.handle_utterance("Claim on NF-1042 — 6 kilos short.")
        self.assertEqual(e.state, "need_confirm")


if __name__ == "__main__":
    unittest.main()
