"""ClaimLine dialogue engine (Python) — the Twilio server-side twin of engine.js.

State machine:
  start → need_order → need_intent / need_claim_type / need_grade / need_quantity
        → need_confirm → ended | open

Every reply is assembled in code from verified data (data/orders.json) and the
deterministic math in domain.compute_claim(). The optional LLM adapter may only
propose intent + slots; see engine._llm_propose().
"""
from __future__ import annotations

import datetime as _dt
from typing import Any, Callable, Dict, List, Optional

from . import domain, nlu

GREETING = (
    "NiceFarm settlement desk, this is Sori. I can check a settlement or file a delivery claim. "
    "How can I help? You can also press 1 for a claim, or 2 for settlement status."
)
CANCEL_TEXT = "Okay, I won't file it. Is there anything else I can help with?"
GOODBYE_TEXT = "Thanks for calling NiceFarm. Goodbye."
REPROMPT_CONFIRM = "Would you like me to file this claim? Say yes, or press 1."


def _now_iso() -> str:
    return _dt.datetime.now(_dt.timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


class ClaimEngine:
    def __init__(self, dataset: Dict[str, Any], store: Any = None, call_id: Optional[str] = None,
                 llm: Any = None):
        self.desk: Dict[str, Any] = dataset["desk"]
        self.orders_by_id: Dict[str, Dict[str, Any]] = {o["order_id"]: o for o in dataset.get("orders", [])}
        self.store = store if store is not None else _MemoryStore()
        self.call_id = call_id
        self.llm = llm  # optional claimline.llm.LLMAdapter

        self.state = "start"
        self.intent: Optional[str] = None
        self.order_id: Optional[str] = None
        self.order: Optional[Dict[str, Any]] = None
        self.slots: Dict[str, Any] = self._empty_slots()
        self.pending: Optional[Dict[str, Any]] = None
        self.ticket: Optional[Dict[str, Any]] = None
        self.tickets: List[Dict[str, Any]] = []
        self.outcome: Optional[str] = None
        self.last_reply = ""
        self.last_calc: Optional[Dict[str, Any]] = None
        self.dtmf_buffer = ""
        self.type_changed = False
        self.transcript: List[Dict[str, str]] = []
        self.trace: List[Dict[str, str]] = []

    # ------------------------------------------------------------ helpers

    @staticmethod
    def _empty_slots() -> Dict[str, Any]:
        return {"claimType": None, "shortKg": None, "damagedBoxes": None, "damagedKg": None,
                "observedGrade": None, "affectedKg": None}

    def _trace(self, step: str, detail: str) -> None:
        self.trace.append({"step": step, "detail": detail})

    def _say(self, text: str) -> str:
        if text:
            self.transcript.append({"role": "agent", "text": text})
        self.last_reply = text
        return text

    def _hear(self, text: str) -> None:
        self.transcript.append({"role": "caller", "text": text})

    def _clear_claim_slots(self) -> None:
        self.slots = self._empty_slots()
        self.pending = None

    def _reset_order_state(self) -> None:
        self.order = None
        self._clear_claim_slots()

    def _clear_claim_slots_keep_outcome(self) -> None:
        outcome = self.outcome
        self.slots = self._empty_slots()
        self.outcome = outcome

    def _create_ticket(self, **fields: Any) -> str:
        ticket = {"reference": self.store.next_ref(), "created_at": _now_iso(), **fields}
        self.tickets.append(ticket)
        self.ticket = ticket
        try:
            self.store.add(ticket)
        except AttributeError:
            pass
        adj = ticket.get("adjustment_krw")
        self._trace("file_ticket", f"{ticket['reference']} {ticket['type']} {ticket['status']}" + (f" {adj} won" if adj is not None else ""))
        return ticket["reference"]

    # ------------------------------------------------------------ reply text (mirrors engine.js)

    @staticmethod
    def _W(n: Any) -> str:
        return domain.format_won(n)

    @staticmethod
    def _N(v: Any) -> str:
        return domain.fmt_num(v)

    def _order_summary(self, o: Dict[str, Any]) -> str:
        return (f"Got it — order {o['order_id']}: {o['delivered_kg']} kilos of {o['crop'].lower()}, "
                f"{o['grade']} grade, from {o['buyer']}.")

    def _other_grades(self, o: Dict[str, Any]) -> str:
        prices = o["grade_prices_krw_per_kg"]
        keys = [g for g in prices if g != o["grade"]]
        keys.sort(key=lambda g: prices[g], reverse=True)
        return " or ".join(keys)

    def _grade_question(self, o: Dict[str, Any], affected_kg: Any = None) -> str:
        what = f"those {self._N(affected_kg)} kilos" if affected_kg is not None else f"the {o['crop'].lower()}"
        return f"What grade did {what} arrive as — {self._other_grades(o)}? The invoice says {o['grade']}."

    def _status_text(self, o: Dict[str, Any]) -> str:
        unit = o["grade_prices_krw_per_kg"][o["grade"]]
        gross = domain.half_up(o["delivered_kg"] * unit)
        fee = domain.half_up(gross * o["fee_rate"])
        payout = gross - fee
        fee_pct = int(round(o["fee_rate"] * 100))
        date = domain.format_date(o["settlement_date"])
        if o["status"] == "paid":
            return (f"Order {o['order_id']}: {o['delivered_kg']} kilos at {self._W(unit)} won per kilo is "
                    f"{self._W(gross)} won. After the {fee_pct} percent commission of {self._W(fee)} won, "
                    f"the net settlement was {self._W(payout)} won, paid on {date}. Anything else?")
        return (f"Order {o['order_id']}: {o['delivered_kg']} kilos at {self._W(unit)} won per kilo is "
                f"{self._W(gross)} won. After the {fee_pct} percent commission of {self._W(fee)} won, "
                f"the net settlement is {self._W(payout)} won, scheduled for {date}. Anything else?")

    @staticmethod
    def _review_tail(limit: int) -> str:
        return (f"— above my {domain.format_won(limit)} won approval limit, so I'll file it for senior review. "
                f"A settlement lead will call you back within one business day. ")

    def _readback_text(self, calc: Dict[str, Any]) -> str:
        W, N = self._W, self._N
        frm = W(calc["payout_krw"])
        to = W(calc["revised_payout_krw"])
        adj = W(calc["adjustment_krw"])
        review = calc["policy"] == "senior_review"
        limit = self.desk["auto_approve_limit_krw"]
        if calc["claim_type"] == "short_weight":
            if review:
                return (f"{N(calc['short_kg'])} kilos at {W(calc['unit_price_krw'])} won per kilo is a {adj} won credit "
                        f"{self._review_tail(limit)}Your net settlement would go from {frm} to {to} won. "
                        f"Shall I file it? Say yes, or press 1.")
            return (f"{N(calc['short_kg'])} kilos on this {N(calc['delivered_kg'])} kilo order is {N(calc['percent'])} percent, "
                    f"above the {N(calc['tolerance_percent'])} percent weighing tolerance. At {W(calc['unit_price_krw'])} won per kilo, "
                    f"that's a {adj} won credit. Your net settlement goes from {frm} to {to} won. "
                    f"Shall I file this claim? Say yes, or press 1.")
        if calc["claim_type"] == "grade_mismatch":
            affected = (f"the full {N(calc['affected_kg'])} kilos" if calc.get("full_order")
                        else f"the {N(calc['affected_kg'])} kilos affected")
            head = (f"Grade {calc['observed_grade']} instead of {calc['invoiced_grade']} is {W(calc['price_diff_krw'])} won per kilo less. "
                    f"Over {affected}, that's a {adj} won credit")
            if review:
                return (f"{head} {self._review_tail(limit)}Your net settlement would go from {frm} to {to} won. "
                        f"Shall I file it? Say yes, or press 1.")
            return (f"{head}. Your net settlement goes from {frm} to {to} won. "
                    f"Shall I file this claim? Say yes, or press 1.")
        if calc.get("damaged_boxes") is not None:
            dmg_head = (f"{N(calc['damaged_boxes'])} boxes is {N(calc['damaged_kg'])} kilos at "
                        f"{W(calc['unit_price_krw'])} won per kilo")
        else:
            dmg_head = f"{N(calc['damaged_kg'])} kilos at {W(calc['unit_price_krw'])} won per kilo"
        if review:
            return (f"{dmg_head} — a {adj} won credit {self._review_tail(limit)}"
                    f"Your net settlement would go from {frm} to {to} won. Shall I file it? Say yes, or press 1.")
        return (f"{dmg_head} — a {adj} won credit. Your net settlement goes from {frm} to {to} won. "
                f"Shall I file this claim? Say yes, or press 1.")

    def _explain_text(self, calc: Dict[str, Any]) -> str:
        W, N = self._W, self._N
        frm = W(calc["payout_krw"])
        to = W(calc["revised_payout_krw"])
        adj = W(calc["adjustment_krw"])
        if calc["claim_type"] == "short_weight":
            return (f"{N(calc['short_kg'])} kilos at {W(calc['unit_price_krw'])} won per kilo is {adj} won. "
                    f"That's a {N(calc['percent'])} percent shortfall on {N(calc['delivered_kg'])} kilos, above the "
                    f"{N(calc['tolerance_percent'])} percent weighing tolerance. Your net settlement goes from {frm} to {to} won. "
                    f"Shall I file this claim? Say yes, or press 1.")
        if calc["claim_type"] == "grade_mismatch":
            return (f"Grade {calc['observed_grade']} is {W(calc['price_diff_krw'])} won per kilo below {calc['invoiced_grade']}. "
                    f"{N(calc['affected_kg'])} kilos at that difference is {adj} won. Your net settlement goes from {frm} to {to} won. "
                    f"Shall I file this claim? Say yes, or press 1.")
        return (f"{N(calc['damaged_kg'])} kilos at {W(calc['unit_price_krw'])} won per kilo is {adj} won. "
                f"Your net settlement goes from {frm} to {to} won. Shall I file this claim? Say yes, or press 1.")

    def _within_tolerance_text(self, calc: Dict[str, Any]) -> str:
        N = self._N
        return (f"{N(calc['short_kg'])} kilos is {N(calc['percent'])} percent of this {N(calc['delivered_kg'])} kilo order — "
                f"inside our {N(calc['tolerance_percent'])} percent weighing tolerance, so no credit applies. "
                f"Is there anything else I can help with?")

    def _no_discrepancy_text(self, calc: Dict[str, Any]) -> str:
        return (f"The invoice already shows {calc['invoiced_grade']} grade, so there's no grade difference to credit. "
                f"Is there anything else I can help with?")

    def _paid_offer_text(self, o: Dict[str, Any]) -> str:
        return (f"Order {o['order_id']} was already paid on {domain.format_date(o['settlement_date'])}. "
                f"I can't change a paid settlement on this call, but I can open an accounts review ticket and have a "
                f"settlement lead call you back within one business day. Would you like me to do that?")

    def _callback_text(self, ref: str) -> str:
        return ("Of course. I've flagged this call for a callback from the settlement team — they'll call you back within "
                f"one business day. Your reference is {ref}. Thanks for calling NiceFarm.")

    def _food_safety_text(self, ref: str) -> str:
        return ("I'm sorry to hear that. Food safety reports need a person right away, so I've flagged this call for the "
                f"settlement lead to call you back within one business day. Your reference is {ref}. Thanks for calling NiceFarm.")

    def _order_question(self) -> str:
        if self.intent == "status":
            return "Sure. What's the order number? It starts with N F, then four digits — for example, N F 1042."
        return "I can help with that. What's the order number? It starts with N F, then four digits — for example, N F 1042."

    # ------------------------------------------------------------ state machine

    def greeting(self) -> str:
        self.state = "start"
        self._trace("session", "call answered")
        return self._say(GREETING)

    def _merge_parsed(self, p: Dict[str, Any]) -> bool:
        changed = False
        if p.get("order_id") and p["order_id"] != self.order_id:
            self.order_id = p["order_id"]
            self._reset_order_state()
            self.dtmf_buffer = ""
            changed = True
            self._trace("slot", "order_id=" + p["order_id"])
        if p.get("claim_type") and p["claim_type"] != self.slots["claimType"]:
            if self.slots["claimType"]:
                self.type_changed = True
            self.slots = self._empty_slots()
            self.slots["claimType"] = p["claim_type"]
            self.pending = None
            changed = True
            self._trace("slot", "claim_type=" + p["claim_type"])
        if p.get("short_kg") is not None and p["short_kg"] != self.slots["shortKg"]:
            self.slots["shortKg"] = p["short_kg"]; changed = True; self._trace("slot", f"short_kg={p['short_kg']}")
        if p.get("damaged_boxes") is not None and p["damaged_boxes"] != self.slots["damagedBoxes"]:
            self.slots["damagedBoxes"] = p["damaged_boxes"]; changed = True; self._trace("slot", f"damaged_boxes={p['damaged_boxes']}")
        if p.get("damaged_kg") is not None and p["damaged_kg"] != self.slots["damagedKg"]:
            self.slots["damagedKg"] = p["damaged_kg"]; changed = True; self._trace("slot", f"damaged_kg={p['damaged_kg']}")
        if p.get("observed_grade") and p["observed_grade"] != self.slots["observedGrade"]:
            self.slots["observedGrade"] = p["observed_grade"]; changed = True; self._trace("slot", "observed_grade=" + p["observed_grade"])
        if p.get("affected_kg") is not None and p["affected_kg"] != self.slots["affectedKg"]:
            self.slots["affectedKg"] = p["affected_kg"]; changed = True; self._trace("slot", f"affected_kg={p['affected_kg']}")
        if p.get("intent") in ("claim", "status"):
            if self.intent != p["intent"]:
                self._trace("intent", p["intent"])
            self.intent = p["intent"]
        return changed

    def _lookup_if_needed(self) -> Optional[str]:
        if self.order_id and self.order is None:
            oid = self.order_id
            found = self.orders_by_id.get(oid)
            if not found:
                self._trace("lookup_order", f"{oid} → not found")
                self.order_id = None
                self.dtmf_buffer = ""
                self.state = "need_order"
                return (f"I can't find order {oid} in the settlement desk. "
                        f"Could you check the number and say it again?")
            self.order = found
            self.order_id = found["order_id"]
            self._trace("lookup_order", f"{oid} → {found['delivered_kg']} kg {found['crop']} ({found['grade']}), {found['buyer']}")
        return None

    def _evaluate_claim(self) -> str:
        calc = domain.compute_claim(self.order, self.slots, self.desk)  # type: ignore[arg-type]
        self.last_calc = calc
        prefix = ""
        if self.type_changed:
            prefix = {"short_weight": "Short weight, then — ", "grade_mismatch": "Grade issue, then — ",
                      "damaged": "Damaged boxes, then — "}[calc["claim_type"]]
            self.type_changed = False
        adj_txt = "out_of_range" if calc["adjustment_krw"] is None else f"{calc['adjustment_krw']} won"
        self._trace("compute_claim", f"{calc['claim_type']} → {adj_txt} (policy {calc['policy']})")
        if calc["policy"] == "within_tolerance":
            self.pending = None
            self.outcome = "within_tolerance"
            self.state = "open"
            self._clear_claim_slots_keep_outcome()
            return prefix + self._within_tolerance_text(calc)
        if calc["policy"] == "no_discrepancy":
            self.pending = None
            self.state = "open"
            self._clear_claim_slots_keep_outcome()
            return prefix + self._no_discrepancy_text(calc)
        if calc["policy"] == "out_of_range":
            ref = self._create_ticket(type="out_of_range_review", order_id=self.order["order_id"],
                                      status="pending_review", adjustment_krw=None, revised_payout_krw=None)
            self.pending = None
            self.outcome = "pending_review"
            self.state = "ended"
            return prefix + (f"That's more than the whole {self.order['delivered_kg']} kilo delivery, so I can't adjust it "
                             f"automatically. I'll flag this call for a settlement lead to call you back within one business day. "
                             f"Your reference is {ref}. Thanks for calling NiceFarm.")
        self.pending = {"kind": "claim", "calc": calc}
        self.state = "need_confirm"
        self._trace("policy_check", f"{calc['policy']} (limit {self.desk['auto_approve_limit_krw']} won)")
        return prefix + self._readback_text(calc)

    def _advance(self) -> str:
        not_found = self._lookup_if_needed()
        if not_found:
            return not_found

        if not self.intent:
            if self.order:
                self.state = "need_intent"
                return self._order_summary(self.order) + " Is this about a delivery claim, or the settlement status?"
            self.state = "start"
            return "I can check a settlement or file a delivery claim — what do you need?"

        if self.intent == "status":
            if not self.order:
                self.state = "need_order"
                return self._order_question()
            self.state = "open"
            if not self.outcome:
                self.outcome = "info"
            return self._status_text(self.order)

        if not self.order:
            self.state = "need_order"
            return self._order_question()

        o = self.order
        if o["status"] == "paid":
            self.pending = {"kind": "paid_review", "order": o, "calc": None}
            self.state = "need_confirm"
            self._trace("policy_check", "paid order → accounts review")
            return self._paid_offer_text(o)

        if not self.slots["claimType"]:
            self.state = "need_claim_type"
            return self._order_summary(o) + " What happened — short weight, a grade difference, or damaged boxes?"

        if self.slots["claimType"] == "short_weight":
            if self.slots["shortKg"] is None:
                self.state = "need_quantity"
                return self._order_summary(o) + " How many kilos short was the delivery?"
            return self._evaluate_claim()

        if self.slots["claimType"] == "grade_mismatch":
            if not self.slots["observedGrade"]:
                self.state = "need_grade"
                return self._order_summary(o) + " " + self._grade_question(o, self.slots["affectedKg"])
            return self._evaluate_claim()

        if self.slots["claimType"] == "damaged":
            if self.slots["damagedBoxes"] is None and self.slots["damagedKg"] is None:
                self.state = "need_quantity"
                return self._order_summary(o) + " How many boxes were damaged? You can also tell me the kilos."
            return self._evaluate_claim()

        self.state = "open"
        return "Is there anything else I can help with?"

    def _reprompt_text(self) -> str:
        if self.state == "need_order":
            return self._order_question()
        if self.state == "need_intent":
            return "Is this about a delivery claim, or the settlement status?"
        if self.state == "need_claim_type":
            return "What happened — short weight, a grade difference, or damaged boxes?"
        if self.state == "need_grade":
            return self._grade_question(self.order, self.slots["affectedKg"])
        if self.state == "need_quantity":
            if self.slots["claimType"] == "short_weight":
                return "How many kilos short was the delivery?"
            if self.slots["claimType"] == "damaged":
                return "How many boxes were damaged? You can also tell me the kilos."
            return "Could you tell me the quantity?"
        if self.state == "need_confirm":
            return REPROMPT_CONFIRM
        return "I can check a settlement or file a delivery claim — what do you need?"

    def _file_pending(self) -> str:
        if not self.pending:
            return "There is nothing to file right now. How can I help?"
        if self.pending["kind"] == "paid_review":
            o = self.pending["order"]
            ref = self._create_ticket(type="paid_order_review", order_id=o["order_id"], status="pending_review",
                                      adjustment_krw=None, revised_payout_krw=None)
            self.pending = None
            self.outcome = "pending_review"
            self.state = "ended"
            return (f"Filed for accounts review. Your reference is {ref}. A settlement lead will call you back "
                    f"within one business day. Thanks for calling NiceFarm.")
        calc = self.pending["calc"]
        self.last_calc = calc
        approved = calc["policy"] == "auto_approve"
        ref = self._create_ticket(type=calc["claim_type"], order_id=calc["order_id"],
                                  status="approved" if approved else "pending_review",
                                  adjustment_krw=calc["adjustment_krw"], revised_payout_krw=calc["revised_payout_krw"])
        self.pending = None
        self.outcome = "filed" if approved else "pending_review"
        self.state = "ended"
        if approved:
            return (f"Filed. Your claim reference is {ref}. The {self._W(calc['adjustment_krw'])} won credit will be "
                    f"applied to the settlement on {domain.format_date(self.order['settlement_date'])}. "
                    f"Thanks for calling NiceFarm.")
        return (f"Filed for senior review. Your reference is {ref}. A settlement lead will call you back within one "
                f"business day. Thanks for calling NiceFarm.")

    def _result(self, intent: str, reply: str) -> Dict[str, Any]:
        self._say(reply)
        return {
            "intent": intent,
            "state": self.state,
            "reply": reply,
            "outcome": self.outcome,
            "ticket": self.ticket,
            "tickets": list(self.tickets),
            "calculation": (self.pending or {}).get("calc") or self.last_calc,
        }

    # ------------------------------------------------------------ public turn API

    def reprompt_text(self) -> str:
        """Short reminder of the question currently being asked (used for idle/silence prompts)."""
        return self._reprompt_text()

    def log_event(self, step: str, detail: str) -> None:
        self._trace(step, detail)

    def handle_utterance(self, text: str) -> Dict[str, Any]:
        self._hear(text)
        p = nlu.parse_utterance(text, state=self.state, current_claim_type=self.slots["claimType"])

        # Optional LLM assist: only fills gaps when the deterministic parser is unsure.
        if self.llm is not None and (p["intent"] in ("unknown", "order_only") or (p["intent"] == "claim" and not p["claim_type"])):
            proposal = self.llm.propose(text, state=self.state, slots=self.slots, intent=self.intent)
            if proposal:
                p = self._merge_llm_proposal(p, proposal)

        self._trace("nlu", "intent={intent} order={order_id} type={claim_type} short={short_kg} boxes={damaged_boxes} "
                           "kg={damaged_kg} grade={observed_grade} affected={affected_kg}".format(**p))

        if p["intent"] == "sensitive":
            self.pending = None
            ref = self._create_ticket(type="food_safety_escalation", order_id=None, status="open",
                                      adjustment_krw=None, revised_payout_krw=None)
            self.outcome = "callback"
            self.state = "ended"
            return self._result("sensitive", self._food_safety_text(ref))
        if p["intent"] == "human":
            self.pending = None
            ref = self._create_ticket(type="callback", order_id=None, status="open",
                                      adjustment_krw=None, revised_payout_krw=None)
            self.outcome = "callback"
            self.state = "ended"
            return self._result("human", self._callback_text(ref))
        if p["intent"] == "repeat" and self.last_reply:
            return self._result("repeat", self.last_reply)
        if p["intent"] == "explain" and self.state == "need_confirm":
            if self.pending and self.pending.get("kind") == "claim" and self.pending.get("calc"):
                return self._result("explain", self._explain_text(self.pending["calc"]))
            return self._result("explain", "There's no new amount on this one — it's an already-paid settlement, so it "
                                          "goes to accounts review. Would you like me to file it? Say yes, or press 1.")

        if self.state == "ended":
            if p["intent"] in ("goodbye", "unknown", "greeting"):
                return self._result(p["intent"], GOODBYE_TEXT)
            if p["intent"] in ("claim", "status") or p.get("order_id"):
                self.intent = None
                self.order_id = None
                self._reset_order_state()
                self.outcome = None
                self.state = "start"
                self.last_calc = None
            else:
                return self._result(p["intent"], GOODBYE_TEXT)

        if self.state == "need_confirm":
            changed = self._merge_parsed(p)
            if changed:
                return self._result(p["intent"], self._advance())
            if p["intent"] == "confirm":
                return self._result("confirm", self._file_pending())
            if p["intent"] == "deny":
                self.pending = None
                self._clear_claim_slots_keep_outcome()
                self.outcome = "cancelled"
                self.state = "open"
                return self._result("deny", CANCEL_TEXT)
            if p["intent"] == "goodbye":
                self.pending = None
                self.outcome = "cancelled"
                self.state = "ended"
                return self._result("goodbye", "Okay, I won't file anything. Thanks for calling NiceFarm.")
            if p["intent"] in ("claim", "status"):
                return self._result(p["intent"], self._advance())
            return self._result(p["intent"], REPROMPT_CONFIRM)

        if p["intent"] == "goodbye":
            self.state = "ended"
            return self._result("goodbye", GOODBYE_TEXT)

        if p["intent"] == "greeting":
            return self._result("greeting", "Hi! I can check a settlement or file a delivery claim. What do you need? "
                                            "You can also press 1 for a claim, or 2 for settlement status.")

        changed = self._merge_parsed(p)
        if p["intent"] == "unknown" and not changed:
            return self._result("unknown", "Sorry, I didn't catch that. " + self._reprompt_text())
        return self._result(p["intent"], self._advance())

    def handle_dtmf(self, digit: str) -> Dict[str, Any]:
        digit = str(digit)
        self._trace("dtmf", digit)
        self.transcript.append({"role": "caller", "text": f"[keypad {digit}]"})
        if self.state == "need_confirm":
            if digit == "1":
                return self._result("confirm", self._file_pending())
            if digit == "2":
                self.pending = None
                self._clear_claim_slots_keep_outcome()
                self.outcome = "cancelled"
                self.state = "open"
                return self._result("deny", CANCEL_TEXT)
            return self._result("dtmf", "Press 1 to file, or 2 to cancel.")
        if self.state in ("start", "open"):
            if digit == "1":
                self.intent = "claim"
                self.state = "need_order"
                self._trace("intent", "claim (keypad 1)")
                return self._result("claim", self._order_question())
            if digit == "2":
                self.intent = "status"
                self.state = "need_order"
                self._trace("intent", "status (keypad 2)")
                return self._result("status", self._order_question())
            return self._result("dtmf", "Press 1 for a claim, or 2 for settlement status.")
        if self.state == "need_order":
            if digit not in "0123456789" or len(digit) != 1:
                return self._result("dtmf", "Please use the number keys for the order number.")
            self.dtmf_buffer += digit
            if len(self.dtmf_buffer) < 4:
                return self._result("dtmf", "")
            oid = "NF-" + self.dtmf_buffer
            self.dtmf_buffer = ""
            self.order_id = oid
            self._trace("slot", f"order_id={oid} (keypad)")
            return self._result("dtmf", self._advance())
        return self._result("dtmf", "")

    # ------------------------------------------------------------ optional LLM assist

    def _merge_llm_proposal(self, p: Dict[str, Any], proposal: Dict[str, Any]) -> Dict[str, Any]:
        """Validate an LLM proposal against a strict whitelist. Money is never taken from it."""
        allowed_intents = {"claim", "status", "human", "sensitive", "goodbye", "repeat", "unknown"}
        allowed_types = {"short_weight", "grade_mismatch", "damaged"}
        allowed_grades = {"Special", "A", "B"}
        merged = dict(p)
        if p["intent"] in ("unknown", "order_only") and proposal.get("intent") in allowed_intents and proposal["intent"] != "unknown":
            merged["intent"] = proposal["intent"]
            self._trace("llm_assist", "intent=" + proposal["intent"])
        if not merged.get("claim_type") and proposal.get("claim_type") in allowed_types:
            merged["claim_type"] = proposal["claim_type"]
            if proposal["claim_type"] != self.slots["claimType"]:
                merged["short_kg"] = None
                merged["damaged_boxes"] = None
                merged["damaged_kg"] = None
                merged["observed_grade"] = None
                merged["affected_kg"] = None
        # numeric slots are accepted only when the deterministic parser found nothing
        if merged.get("short_kg") is None and merged.get("claim_type") == "short_weight":
            v = proposal.get("short_kg")
            if isinstance(v, (int, float)) and 0 < v <= 100000:
                merged["short_kg"] = float(v)
        if merged.get("damaged_boxes") is None and merged.get("damaged_kg") is None and merged.get("claim_type") == "damaged":
            if isinstance(proposal.get("damaged_boxes"), (int, float)) and 0 < proposal["damaged_boxes"] <= 100000:
                merged["damaged_boxes"] = int(proposal["damaged_boxes"])
            elif isinstance(proposal.get("damaged_kg"), (int, float)) and 0 < proposal["damaged_kg"] <= 1000000:
                merged["damaged_kg"] = float(proposal["damaged_kg"])
        if not merged.get("observed_grade") and proposal.get("observed_grade") in allowed_grades:
            merged["observed_grade"] = proposal["observed_grade"]
        if merged.get("affected_kg") is None and isinstance(proposal.get("affected_kg"), (int, float)) and 0 < proposal["affected_kg"] <= 1000000:
            merged["affected_kg"] = float(proposal["affected_kg"])
        if merged.get("order_id") is None and isinstance(proposal.get("order_id"), str):
            import re as _re
            if _re.fullmatch(r"NF-\d{4}", proposal["order_id"]):
                merged["order_id"] = proposal["order_id"]
        return merged


class _MemoryStore:
    """Default store for tests: sequential references CLM-0001, CLM-0002, ..."""

    def __init__(self) -> None:
        self.seq = 0
        self.tickets: List[Dict[str, Any]] = []

    def next_ref(self) -> str:
        self.seq += 1
        return f"CLM-{self.seq:04d}"

    def add(self, ticket: Dict[str, Any]) -> None:
        self.tickets.append(ticket)
