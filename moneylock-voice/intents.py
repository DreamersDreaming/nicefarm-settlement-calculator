"""Korean utterance → intent for the MoneyLock Voice Desk.

Pure text logic: no network, no Twilio import. The desk routes replies from the
intent returned here.

Intents:
  lot           one lot id was recognised (lot_id)
  ambiguous     several lots match (lot_ids)
  verdict_list  a verdict category was asked (verdict: PASS/REVIEW/HOLD/CONFLICT)
  advance       advance-eligible amount
  summary       batch summary
  help          usage help
  greeting      hello
  fallback      not understood
"""

from __future__ import annotations

from typing import Any

HELP_WORDS = ("도움말", "도움", "help", "사용법", "기능", "뭐물어", "어떻게물어")
GREETING_WORDS = ("안녕", "여보세요", "하이", "반가")
ADVANCE_WORDS = ("선지급", "선급", "한도", "대출", "advance")
SUMMARY_WORDS = ("전체", "요약", "현황", "배치", "총액", "몇건", "전체적")
CONFLICT_WORDS = ("불일치", "충돌", "conflict", "문제")
HOLD_WORDS = ("보류", "hold", "멈춘")
REVIEW_WORDS = ("검토", "review")
PASS_WORDS = ("통과", "pass", "합격")

# Spoken Korean letter names that may appear when a lot id is dictated.
SPOKEN_LETTERS = {
    "에스": "s",
    "에이": "a",
    "비": "b",
    "씨": "c",
    "디": "d",
}


def compact(text: str) -> str:
    return "".join(ch for ch in (text or "").lower() if ch.isalnum())


def spoken_to_ascii(text: str) -> str:
    out = (text or "").lower()
    for ko, en in SPOKEN_LETTERS.items():
        out = out.replace(ko, en)
    return out


def parse_intent(text: str, desk: Any) -> dict[str, Any]:
    raw = (text or "").strip()
    flat = compact(raw)
    if not flat:
        return {"intent": "fallback"}

    if any(word in flat for word in HELP_WORDS):
        return {"intent": "help"}

    if any(word in flat for word in GREETING_WORDS) and len(flat) <= 14:
        return {"intent": "greeting"}

    converted = spoken_to_ascii(raw)
    hits = desk.find_lots_in_text(converted)
    if len(hits) == 1:
        return {"intent": "lot", "lot_id": hits[0]["lot"]["id"]}
    if len(hits) > 1:
        return {"intent": "ambiguous", "lot_ids": [h["lot"]["id"] for h in hits]}

    if any(word in flat for word in ADVANCE_WORDS):
        return {"intent": "advance"}

    if any(word in flat for word in CONFLICT_WORDS):
        return {"intent": "verdict_list", "verdict": "CONFLICT"}
    if any(word in flat for word in HOLD_WORDS):
        return {"intent": "verdict_list", "verdict": "HOLD"}
    if any(word in flat for word in REVIEW_WORDS):
        return {"intent": "verdict_list", "verdict": "REVIEW"}
    if any(word in flat for word in PASS_WORDS):
        return {"intent": "verdict_list", "verdict": "PASS"}

    if any(word in flat for word in SUMMARY_WORDS):
        return {"intent": "summary"}

    return {"intent": "fallback"}
