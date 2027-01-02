"""MoneyLock Voice Desk — deterministic settlement verdict replies (Korean).

All figures come from data/lots.json, the published output of the MoneyLock
verdict engine (moneylock/verdict/v1). This module has no network code and no
speech code, so it can be unit-tested on its own.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

DATA_PATH = Path(__file__).resolve().parent / "data" / "lots.json"

VERDICT_KO = {
    "PASS": "통과",
    "REVIEW": "검토",
    "HOLD": "보류",
    "CONFLICT": "불일치",
}

REASON_KO = {
    "ALL_RECONCILED": "모든 증빙이 일치하고 장부 금액이 0원입니다.",
    "EVIDENCE_MISSING": "필수 증빙이 빠져 있습니다.",
    "EVIDENCE_MISMATCH": "증빙 간 수량·금액이 서로 다릅니다.",
    "AMOUNT_MISMATCH": "청구 금액이 수량 곱하기 단가와 다릅니다.",
    "LEDGER_GAP": "입금액과 예상 입금액 사이에 차액이 있습니다.",
    "PRICE_SPIKE": "정산 단가가 계약 단가보다 크게 높습니다.",
    "OPEN_DISPUTE": "미해결 반품·품질 분쟁이 등록되어 있습니다.",
    "VOLUME_ANOMALY": "출하 수량이 평소 평균보다 크게 많습니다.",
}

DOC_KO = {
    "Settlement statement": "정산서",
    "Tax invoice": "세금계산서",
    "Bank deposit": "통장 입금 내역",
    "Weighbridge ticket and waybill": "계근표·운송장",
    "Shrinkage agreement": "감모 합의서",
    "Return request capture": "반품 요청 기록",
    "Shipment history": "출하 이력",
}

STATE_KO = {
    "match": "일치",
    "warn": "확인 필요",
    "missing": "누락",
    "mismatch": "불일치",
}


def won(amount: int | float) -> str:
    """Format a KRW amount for speech, e.g. 4800000 -> '4,800,000원'."""
    return f"{int(round(amount)):,}원"


class Desk:
    def __init__(self, data_path: str | Path | None = None) -> None:
        path = Path(data_path) if data_path else DATA_PATH
        with open(path, "r", encoding="utf-8") as handle:
            self.data: dict[str, Any] = json.load(handle)
        self.totals: dict[str, Any] = self.data["totals"]
        self.lots: list[dict[str, Any]] = self.data["lots"]
        self._by_id = {entry["lot"]["id"].upper(): entry for entry in self.lots}
        self._by_compact: dict[str, list[dict[str, Any]]] = {}
        for entry in self.lots:
            lot = entry["lot"]
            compact = "".join(ch for ch in lot["id"].lower() if ch.isalnum())
            self._by_compact.setdefault(compact, []).append(entry)
            # also index the numeric part, e.g. "1105" -> S-1105-A
            digits = "".join(ch for ch in lot["id"] if ch.isdigit())
            if digits:
                self._by_compact.setdefault(digits, []).append(entry)

    # ---------- lookups ----------

    def get_lot(self, lot_id: str) -> dict[str, Any] | None:
        return self._by_id.get(lot_id.upper())

    def find_lots_in_text(self, text: str) -> list[dict[str, Any]]:
        compact = "".join(ch for ch in text.lower() if ch.isalnum())
        hits: list[dict[str, Any]] = []
        seen: set[str] = set()
        for key, entries in self._by_compact.items():
            if key in compact:
                for entry in entries:
                    lot_id = entry["lot"]["id"]
                    if lot_id not in seen:
                        seen.add(lot_id)
                        hits.append(entry)
        return hits

    def lots_with_verdict(self, verdict: str) -> list[dict[str, Any]]:
        return [entry for entry in self.lots if entry["verdict"]["verdict"] == verdict]

    # ---------- replies ----------

    def welcome(self) -> str:
        return (
            "안녕하세요. 좋은농장 머니락 정산 데스크입니다. "
            "출하 번호를 말씀하시거나, 전체 요약, 선지급 한도, 통과 건처럼 물어보세요. "
            "이 상담은 합성 시연 자료를 사용합니다."
        )

    def help_text(self) -> str:
        return (
            "이렇게 물어보세요. 첫째, 출하 번호. 예를 들어 에스 1105 에이. "
            "둘째, 전체 요약. 셋째, 통과 건, 보류 건, 검토 건, 불일치 건. "
            "넷째, 선지급 가능 금액. 다섯째, 도움말."
        )

    def fallback_text(self) -> str:
        return (
            "죄송합니다. 잘 알아듣지 못했습니다. "
            "출하 번호를 말씀하시거나, 전체 요약이라고 말씀해 주세요. 도움말이라고 하시면 안내해 드립니다."
        )

    def summary_text(self) -> str:
        t = self.totals
        passed = self.lots_with_verdict("PASS")
        passed_ids = ", ".join(entry["lot"]["id"] for entry in passed)
        held_bits = []
        for verdict in ("HOLD", "REVIEW", "CONFLICT"):
            ids = [entry["lot"]["id"] for entry in self.lots_with_verdict(verdict)]
            if ids:
                held_bits.append(f"{VERDICT_KO[verdict]} {', '.join(ids)}")
        held_pct = (
            round(t["heldInvoiced"] / t["invoiced"] * 100, 1) if t.get("invoiced") else round(t["heldShare"] * 100, 1)
        )
        return (
            f"시연 배치 {t['lots']}건의 요약입니다. "
            f"전체 청구 금액은 {won(t['invoiced'])}이고, 통과 {t['byVerdict']['PASS']}건 {won(t['passInvoiced'])}, "
            f"자동 보류는 {won(t['heldInvoiced'])}으로 전체의 {held_pct}퍼센트입니다. "
            f"선지급 가능 금액은 {won(t['advanceAmount'])}입니다. "
            f"통과 건은 {passed_ids}입니다. "
            f"나머지는 {'; '.join(held_bits)}입니다. "
            "모든 수치는 합성 시연 데이터입니다."
        )

    def verdict_list_text(self, verdict: str) -> str:
        entries = self.lots_with_verdict(verdict)
        ko = VERDICT_KO.get(verdict, verdict)
        if not entries:
            return f"{ko} 판정을 받은 출하 건은 없습니다."
        parts = []
        for entry in entries:
            lot = entry["lot"]
            v = entry["verdict"]
            reasons = ", ".join(REASON_KO.get(code, code) for code in v["reasonCodes"])
            parts.append(
                f"{lot['id']}, {lot['item']}, 청구 {won(v['amounts']['invoiced'])}, 입금 {won(v['amounts']['collected'])}. 이유는 {reasons}"
            )
        return f"{ko} 판정은 모두 {len(entries)}건입니다. " + " / ".join(parts)

    def advance_text(self) -> str:
        eligible = [entry for entry in self.lots if entry["verdict"]["advance"]["eligible"]]
        if not eligible:
            return "선지급 가능한 출하 건이 없습니다."
        parts = []
        for entry in eligible:
            v = entry["verdict"]
            parts.append(
                f"{entry['lot']['id']}는 입금 {won(v['amounts']['collected'])}의 50퍼센트인 {won(v['advance']['amount'])}"
            )
        return (
            f"선지급 가능한 건은 {len(eligible)}건입니다. "
            + ", ".join(parts)
            + f". 합계 선지급 가능 금액은 {won(self.totals['advanceAmount'])}입니다."
        )

    def issue_line(self, entry: dict[str, Any]) -> str:
        """Describe non-matching evidence items in Korean."""
        issues = []
        for item in entry["lot"]["evidence"]:
            state = item.get("state", "")
            if state == "match":
                continue
            doc = DOC_KO.get(item.get("doc", ""), item.get("doc", "증빙"))
            issues.append(f"{doc} {STATE_KO.get(state, state)}")
        return ", ".join(issues)

    def lot_text(self, entry: dict[str, Any]) -> str:
        lot = entry["lot"]
        v = entry["verdict"]
        amounts = v["amounts"]
        reasons = " ".join(REASON_KO.get(code, code) for code in v["reasonCodes"])
        lines = [
            f"출하 번호 {lot['id']}, {lot['item']}, 구매처 {lot['buyer']}입니다.",
            f"판정은 {VERDICT_KO[v['verdict']]}, {v['verdict']}입니다.",
            f"청구 금액 {won(amounts['invoiced'])}, 입금 확인 {won(amounts['collected'])}입니다.",
        ]
        if amounts.get("deduction"):
            lines.append(f"공제는 {won(amounts['deduction'])}입니다.")
        if amounts.get("dispute"):
            lines.append(f"분쟁 금액은 {won(amounts['dispute'])}입니다.")
        if amounts.get("unsettled"):
            lines.append(f"미정산 금액은 {won(amounts['unsettled'])}입니다.")
        if v["advance"]["eligible"]:
            lines.append(f"선지급 가능 금액은 {won(v['advance']['amount'])}입니다.")
        else:
            lines.append("선지급 대상은 아닙니다.")
        lines.append(f"사유는 {reasons}")
        issues = self.issue_line(entry)
        if issues:
            lines.append(f"확인이 필요한 증빙은 {issues}입니다.")
        return " ".join(lines)

    def ambiguous_text(self, entries: list[dict[str, Any]]) -> str:
        ids = ", ".join(entry["lot"]["id"] for entry in entries)
        return f"출하 번호가 여러 건과 일치합니다. {ids} 중 어느 건인가요?"

    def reply(self, text: str) -> str:
        """Route one utterance (transcribed speech) to a Korean reply."""
        from intents import parse_intent  # local import keeps desk.py importable alone

        intent = parse_intent(text, self)
        kind = intent["intent"]
        if kind == "lot":
            entry = self.get_lot(intent["lot_id"])
            if entry is None:
                return self.fallback_text()
            return self.lot_text(entry)
        if kind == "ambiguous":
            entries = [self.get_lot(lot_id) for lot_id in intent["lot_ids"]]
            return self.ambiguous_text([e for e in entries if e])
        if kind == "summary":
            return self.summary_text()
        if kind == "verdict_list":
            return self.verdict_list_text(intent["verdict"])
        if kind == "advance":
            return self.advance_text()
        if kind == "help":
            return self.help_text()
        if kind == "greeting":
            return "안녕하세요. 머니락 정산 데스크입니다. 출하 번호나 전체 요약이라고 말씀해 주세요."
        return self.fallback_text()

    def handle_dtmf(self, digit: str) -> str:
        """Keypad fallback: 1 summary, 2 PASS lots, 3 advance, 0 help."""
        mapping = {
            "1": self.summary_text,
            "2": lambda: self.verdict_list_text("PASS"),
            "3": self.advance_text,
            "0": self.help_text,
        }
        handler = mapping.get(str(digit))
        return handler() if handler else self.fallback_text()


# Convenience for tests and for the WebSocket layer.
_DEFAULT: Desk | None = None


def default_desk() -> Desk:
    global _DEFAULT
    if _DEFAULT is None:
        _DEFAULT = Desk()
    return _DEFAULT
