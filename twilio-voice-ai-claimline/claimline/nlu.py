"""ClaimLine deterministic NLU — English fast-path parser.

Mirrors parseUtterance() in engine.js. It only labels intent and extracts slots;
every amount is computed by domain.compute_claim(). An optional LLM adapter
(claimline/llm.py) may propose intent/slots when this parser is unsure — the engine
validates the proposal and still computes all money itself.
"""
from __future__ import annotations

import re
from typing import Any, Dict, Optional

NUM_UNITS = {
    "zero": 0, "one": 1, "two": 2, "three": 3, "four": 4, "five": 5, "six": 6, "seven": 7,
    "eight": 8, "nine": 9, "ten": 10, "eleven": 11, "twelve": 12, "thirteen": 13, "fourteen": 14,
    "fifteen": 15, "sixteen": 16, "seventeen": 17, "eighteen": 18, "nineteen": 19, "twenty": 20,
    "thirty": 30, "forty": 40, "fifty": 50, "sixty": 60, "seventy": 70, "eighty": 80, "ninety": 90,
}
_NUM_WORDS = list(NUM_UNITS.keys()) + ["hundred", "thousand"]
_NUM_ALT = "|".join(_NUM_WORDS)
NUM_PHRASE_RE = re.compile(r"\b((?:" + _NUM_ALT + r")(?:[\s-]+(?:" + _NUM_ALT + r"))*)\b", re.IGNORECASE)

_RE = {
    "sensitive": re.compile(r"\b(?:sick|sickness|ill|illness|poison\w*|hospital|ambulance|allerg\w*|recall|food\s+safety|foodborne|lawsuit|lawyer|attorney|police|sue|died|death|injur\w*|contaminat\w*)\b"),
    "human": re.compile(r"\b(?:human|real\s+person|a\s+person|someone\s+real|agent|representative|operator|supervisor|manager|settlement\s+lead|call\s+me\s+back|callback)\b"),
    "repeat": re.compile(r"\b(?:repeat|say\s+(?:that|it)\s+again|what\s+was\s+that|again\s+please|pardon)\b"),
    "explain": re.compile(r"\b(?:how\s+did\s+you|how\s+do\s+you|how\s+is|how\s+was|why|breakdown|explain|calculate)\b"),
    "greeting": re.compile(r"^(?:hi|hello|hey|good\s+(?:morning|afternoon|evening))\b"),
    "goodbye": re.compile(r"\b(?:bye|goodbye|good\s+bye|that's\s+all|thats\s+all|that\s+is\s+all|nothing\s+else|nothing\s+more|hang\s+up|end\s+(?:the\s+)?call|we're\s+done|i'm\s+done)\b"),
    "confirm": re.compile(r"^(?:yes|yeah|yep|yup|sure|ok|okay|correct|right|confirm|please\s+do|go\s+ahead|file\s+it|do\s+it)\b|\b(?:file\s+it|file\s+the\s+claim|go\s+ahead|please\s+file|confirm\s+it)\b"),
    "deny": re.compile(r"^(?:no|nope|nah|don'?t|do\s+not|not\s+now|never\s*mind|cancel|stop)\b"),
    "claimWord": re.compile(r"\b(?:claim|issue|problem|complain\w*|dispute|refund|credit|return|reject\w*|wrong)\b"),
    "statusWord": re.compile(r"\b(?:when|paid|pay|payout|payment|settle\w*|status|how\s+much|amount|net|remit\w*|deposit|transfer|scheduled?)\b"),
}

_TYPE_RES = {
    "damaged": re.compile(r"\b(?:damag\w*|crush\w*|bruis\w*|rotten|spoil\w*|broken|broke|squash\w*|smash\w*|burst|mould|mold)\b"),
    "short_weight": re.compile(r"\b(?:short\w*|missing|less|fewer|lighter?|underweight|under\s+weight|weight)\b"),
    "grade_mismatch": re.compile(r"\b(?:grade|downgrade\w*|quality)\b"),
}

_KG_RE = re.compile(r"(\d+(?:\.\d+)?)\s*(?:kilos?|kilograms?|kgs?)\b")
_BOX_RE = re.compile(r"(\d+)\s*(?:boxes|box|cartons?|crates?)\b")
_ORDER_NF_RE = re.compile(r"\b(?:n\s*\.?\s*f|nice\s*farm)\s*[-#:]?\s*(\d{4})\b")
_ORDER_WORD_RE = re.compile(r"\border\s*(?:number|no\.?|#)?\s*(?:is\s*)?[#:]?\s*(\d{4})\b")
_ORDER_BARE_RE = re.compile(r"\b(\d{4})\b")
_GRADE_DIRECT_RE = re.compile(r"\bgrade\s*(special|[ab])\b")
_GRADE_AS_RE = re.compile(r"\b(?:arrived|arrive|came|come|delivered|sent|marked|labeled|labelled)\s+(?:as\s+|in\s+)?(?:grade\s+)?(special|[ab])\b")
_GRADE_BARE_A_RE = re.compile(r"^\s*(?:it'?s|it\s+is|it\s+was|they\s+are|they\s+were|as)?\s*a\s*[.!]*\s*$")


def words_to_number(phrase: str) -> Optional[int]:
    total = 0
    current = 0
    for p in phrase.strip().split():
        p = p.lower().strip("-")
        for sub in p.split("-"):
            if not sub:
                continue
            if sub in NUM_UNITS:
                current += NUM_UNITS[sub]
            elif sub == "hundred":
                current = (current or 1) * 100
            elif sub == "thousand":
                total += (current or 1) * 1000
                current = 0
            else:
                return None
    return total + current


def _replace_number_word(m: "re.Match[str]") -> str:
    n = words_to_number(m.group(1))
    return m.group(0) if n is None else str(n)


def normalize(text: str) -> str:
    t = str(text or "").lower().replace("\u2019", "'")
    t = re.sub(r"(\d),(?=\d{3}\b)", r"\1", t)
    t = NUM_PHRASE_RE.sub(_replace_number_word, t)
    return re.sub(r"\s+", " ", t).strip()


def _map_grade(g: str) -> str:
    g = g.lower()
    return "Special" if g == "special" else g.upper()


def _last_match_index(regex: "re.Pattern[str]", t: str) -> int:
    idx = -1
    for m in regex.finditer(t):
        idx = m.start()
    return idx


def _extract_order_id(t: str, allow_bare: bool) -> Optional[str]:
    m = _ORDER_NF_RE.search(t)
    if m:
        return "NF-" + m.group(1)
    m = _ORDER_WORD_RE.search(t)
    if m:
        return "NF-" + m.group(1)
    if allow_bare:
        m = _ORDER_BARE_RE.search(t)
        if m:
            return "NF-" + m.group(1)
    return None


def _extract_grade(t: str, expect_grade: bool) -> Optional[str]:
    m = _GRADE_DIRECT_RE.search(t)
    if m:
        return _map_grade(m.group(1))
    m = _GRADE_AS_RE.search(t)
    if m:
        return _map_grade(m.group(1))
    if expect_grade:
        if re.search(r"\bspecial\b", t):
            return "Special"
        if re.search(r"\bb\b", t):
            return "B"
        if _GRADE_BARE_A_RE.match(t):
            return "A"
    return None


def _extract_claim_type(t: str) -> Optional[str]:
    best = None
    best_idx = -1
    for ctype in ("damaged", "short_weight", "grade_mismatch"):
        idx = _last_match_index(_TYPE_RES[ctype], t)
        if idx > best_idx:
            best_idx = idx
            best = ctype
    return best


def parse_utterance(text: str, state: str = "start", current_claim_type: Optional[str] = None) -> Dict[str, Any]:
    t = normalize(text)
    allow_bare_order = state == "need_order"
    expect_grade = state == "need_grade"
    expect_quantity = state == "need_quantity"

    order_id = _extract_order_id(t, allow_bare_order)
    grade = _extract_grade(t, expect_grade)
    claim_type = _extract_claim_type(t)

    kg_m = _KG_RE.search(t)
    box_m = _BOX_RE.search(t)
    kg_val = float(kg_m.group(1)) if kg_m else None
    box_val = float(box_m.group(1)) if box_m else None

    bare_text = t
    if order_id:
        bare_text = re.sub(r"\b(?:n\s*\.?\s*f|nice\s*farm)?\s*[-#:]?\s*\d{4}\b", " ", bare_text)
    if kg_m:
        bare_text = bare_text.replace(kg_m.group(0), " ", 1)
    if box_m:
        bare_text = bare_text.replace(box_m.group(0), " ", 1)
    bare_text = re.sub(r"\d+(?:\.\d+)?\s*(?:percent|%)", " ", bare_text)
    bare_hit = re.search(r"\b(\d+(?:\.\d+)?)\b", bare_text)
    bare_num = float(bare_hit.group(1)) if bare_hit else None

    effective_type = claim_type or current_claim_type or None
    out: Dict[str, Any] = {
        "raw": str(text or ""),
        "normalized": t,
        "order_id": order_id,
        "claim_type": claim_type,
        "observed_grade": grade,
        "short_kg": None,
        "damaged_boxes": None,
        "damaged_kg": None,
        "affected_kg": None,
        "intent": "unknown",
    }

    if effective_type == "short_weight":
        if kg_val is not None:
            out["short_kg"] = kg_val
        elif expect_quantity and bare_num is not None:
            out["short_kg"] = bare_num
    elif effective_type == "damaged":
        if box_val is not None:
            out["damaged_boxes"] = int(round(box_val))
        elif kg_val is not None:
            out["damaged_kg"] = kg_val
        elif expect_quantity and bare_num is not None:
            out["damaged_boxes"] = int(round(bare_num))
    elif effective_type == "grade_mismatch":
        if kg_val is not None:
            out["affected_kg"] = kg_val

    flags = {name: bool(rx.search(t)) for name, rx in _RE.items()}
    out["flags"] = flags

    if flags["sensitive"]:
        out["intent"] = "sensitive"
    elif flags["human"]:
        out["intent"] = "human"
    elif flags["repeat"]:
        out["intent"] = "repeat"
    elif flags["explain"] and state == "need_confirm":
        out["intent"] = "explain"
    elif state == "need_confirm" and flags["confirm"]:
        out["intent"] = "confirm"
    elif state == "need_confirm" and flags["deny"]:
        out["intent"] = "deny"
    elif flags["greeting"] and not out["claim_type"] and not out["order_id"] and not flags["statusWord"] and not flags["claimWord"]:
        out["intent"] = "greeting"
    elif flags["goodbye"]:
        out["intent"] = "goodbye"
    elif out["claim_type"] or flags["claimWord"]:
        out["intent"] = "claim"
    elif flags["statusWord"]:
        out["intent"] = "status"
    elif out["order_id"]:
        out["intent"] = "order_only"
    elif effective_type and (
        out["short_kg"] is not None or out["damaged_boxes"] is not None
        or out["damaged_kg"] is not None or out["affected_kg"] is not None or out["observed_grade"]
    ):
        out["intent"] = "claim"

    return out
