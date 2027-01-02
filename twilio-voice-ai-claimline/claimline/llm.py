"""Optional LLM assistant for ClaimLine (standard library only).

The voice agent works fully without any LLM: claimline/nlu.py is a deterministic
English parser, and every amount is computed by domain.compute_claim().

When LLM_PROVIDER is configured (anthropic | openai | gemini), the LLM is asked to
*propose* only the understanding of an utterance — intent and slots — as strict JSON.
The engine validates that proposal against a whitelist and still computes all money
itself, so a model can never change a figure. Any HTTP error, timeout or malformed
JSON silently falls back to the deterministic parser.
"""
from __future__ import annotations

import json
import os
import urllib.error
import urllib.request
from typing import Any, Dict, Mapping, Optional

ALLOWED_KEYS = {
    "intent", "claim_type", "order_id", "short_kg", "damaged_boxes", "damaged_kg",
    "observed_grade", "affected_kg", "confidence",
}

SYSTEM_PROMPT = """You are the language-understanding layer of ClaimLine, the voice desk of NiceFarm's produce settlement team.
The caller is talking on the phone about a delivery settlement (claims: short weight, grade mismatch, damaged boxes, or settlement status).
Return ONLY one JSON object with the fields you are confident about, chosen from:
  "intent": one of "claim", "status", "human", "sensitive", "goodbye", "repeat", "unknown"
  "claim_type": one of "short_weight", "grade_mismatch", "damaged"
  "order_id": "NF-" followed by 4 digits, if the caller gave one
  "short_kg": number of kilos short (short_weight only)
  "damaged_boxes": number of damaged boxes (damaged only)
  "damaged_kg": damaged kilos (damaged only)
  "observed_grade": "Special", "A" or "B" (grade_mismatch only)
  "affected_kg": kilos affected (grade_mismatch only)
  "confidence": a number between 0 and 1
Never compute, estimate or return any money amount or settlement figure: all arithmetic is done by the ledger service.
If the utterance is unclear, return {"intent": "unknown", "confidence": 0}."""


class LLMAdapter:
    def __init__(self, provider: str, api_key: str, model: Optional[str] = None,
                 api_base: Optional[str] = None, timeout: float = 8.0):
        self.provider = provider.lower()
        self.api_key = api_key
        self.model = model or {
            "anthropic": "claude-haiku-4-5-20251001",
            "openai": "gpt-4o-mini",
            "gemini": "gemini-2.5-flash",
        }.get(self.provider, "")
        self.api_base = (api_base or "").rstrip("/") or None
        self.timeout = timeout
        self.last_error: Optional[str] = None

    # ------------------------------------------------------------ provider calls

    def _build_request(self, text: str, context: Dict[str, Any]):
        user = ("Conversation state: " + json.dumps(context, ensure_ascii=False) +
                "\nCaller utterance: " + json.dumps(text, ensure_ascii=False) +
                "\nReturn the JSON object only.")
        if self.provider == "anthropic":
            base = self.api_base or "https://api.anthropic.com"
            url = base + "/v1/messages"
            headers = {"x-api-key": self.api_key, "anthropic-version": "2023-06-01", "content-type": "application/json"}
            payload = {"model": self.model, "max_tokens": 300, "temperature": 0, "system": SYSTEM_PROMPT,
                       "messages": [{"role": "user", "content": user}]}
            return url, headers, payload
        if self.provider == "openai":
            base = self.api_base or "https://api.openai.com"
            url = base + "/v1/chat/completions"
            headers = {"Authorization": "Bearer " + self.api_key, "content-type": "application/json"}
            payload = {"model": self.model, "temperature": 0, "max_tokens": 300,
                       "response_format": {"type": "json_object"},
                       "messages": [{"role": "system", "content": SYSTEM_PROMPT}, {"role": "user", "content": user}]}
            return url, headers, payload
        if self.provider == "gemini":
            base = self.api_base or "https://generativelanguage.googleapis.com"
            url = f"{base}/v1beta/models/{self.model}:generateContent?key={self.api_key}"
            headers = {"content-type": "application/json"}
            payload = {"system_instruction": {"parts": [{"text": SYSTEM_PROMPT}]},
                       "contents": [{"role": "user", "parts": [{"text": user}]}],
                       "generationConfig": {"temperature": 0, "responseMimeType": "application/json", "maxOutputTokens": 300}}
            return url, headers, payload
        raise ValueError("unsupported LLM provider: " + self.provider)

    @staticmethod
    def _extract_text(provider: str, data: Dict[str, Any]) -> Optional[str]:
        if provider == "anthropic":
            for block in data.get("content", []):
                if block.get("type") == "text":
                    return block.get("text")
            return None
        if provider == "openai":
            return data.get("choices", [{}])[0].get("message", {}).get("content")
        if provider == "gemini":
            parts = data.get("candidates", [{}])[0].get("content", {}).get("parts", [])
            return parts[0].get("text") if parts else None
        return None

    @staticmethod
    def _parse_json(text: Optional[str]) -> Optional[Dict[str, Any]]:
        if not text:
            return None
        s = text.strip()
        if s.startswith("```"):
            s = s.strip("`")
            if s.lower().startswith("json"):
                s = s[4:]
        start, end = s.find("{"), s.rfind("}")
        if start == -1 or end == -1 or end <= start:
            return None
        try:
            obj = json.loads(s[start:end + 1])
        except json.JSONDecodeError:
            return None
        if not isinstance(obj, dict):
            return None
        cleaned = {k: v for k, v in obj.items() if k in ALLOWED_KEYS}
        return cleaned if cleaned else None

    def propose(self, text: str, state: str = "start", slots: Optional[Dict[str, Any]] = None,
                intent: Optional[str] = None) -> Optional[Dict[str, Any]]:
        context = {"state": state, "intent": intent, "claim_type": (slots or {}).get("claimType")}
        try:
            url, headers, payload = self._build_request(text, context)
            req = urllib.request.Request(url, data=json.dumps(payload).encode("utf-8"), headers=headers, method="POST")
            with urllib.request.urlopen(req, timeout=self.timeout) as resp:
                data = json.loads(resp.read().decode("utf-8"))
            return self._parse_json(self._extract_text(self.provider, data))
        except Exception as exc:  # any failure → deterministic fallback
            if isinstance(exc, urllib.error.HTTPError):
                try:
                    body = exc.read()[:200].decode("utf-8", "replace")
                except Exception:
                    body = ""
                self.last_error = f"HTTP {exc.code}: {body}"
            else:
                self.last_error = f"{type(exc).__name__}: {exc}"
            return None


def adapter_from_env(env: Optional[Mapping[str, str]] = None) -> Optional[LLMAdapter]:
    env = os.environ if env is None else env
    provider = (env.get("LLM_PROVIDER") or "none").strip().lower()
    if provider in ("", "none", "off", "deterministic"):
        return None
    key = env.get("LLM_API_KEY") or {
        "anthropic": env.get("ANTHROPIC_API_KEY"),
        "openai": env.get("OPENAI_API_KEY"),
        "gemini": env.get("GEMINI_API_KEY") or env.get("GOOGLE_API_KEY"),
    }.get(provider)
    if not key:
        return None
    return LLMAdapter(provider, key, model=env.get("LLM_MODEL"), api_base=env.get("LLM_API_BASE"),
                      timeout=float(env.get("LLM_TIMEOUT_SECONDS", "8")))
