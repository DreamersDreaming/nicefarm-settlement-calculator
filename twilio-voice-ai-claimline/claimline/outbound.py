"""Outbound call trigger — the "call me" half of the hackathon's testing requirement.

POST /api/outbound-call {"to": "+15551234567"} places a real outbound call with the
Twilio Programmable Voice REST API so a judge can hear Sori on their own phone:

    Twilio Calls API → POST {PUBLIC_BASE_URL}/twiml → <Connect><ConversationRelay> → /ws

Requires TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_CALLER_ID (a verified Twilio
number) and PUBLIC_BASE_URL. Without them the endpoint answers 503 — it never
pretends a call was placed. Uses only the standard library (urllib).
"""
from __future__ import annotations

import base64
import json
import re
import urllib.error
import urllib.parse
import urllib.request
from typing import Any, Dict, Optional

E164_RE = re.compile(r"^\+[1-9]\d{6,14}$")


class OutboundCallError(Exception):
    def __init__(self, message: str, status: Optional[int] = None, body: str = ""):
        super().__init__(message)
        self.status = status
        self.body = body


def place_outbound_call(to_number: str, from_number: str, twiml_url: str,
                        account_sid: str, auth_token: str,
                        api_base: Optional[str] = None, timeout: float = 15.0) -> Dict[str, Any]:
    if not E164_RE.match(to_number or ""):
        raise OutboundCallError("destination must be an E.164 phone number, e.g. +15551234567")
    base = (api_base or "https://api.twilio.com").rstrip("/")
    url = f"{base}/2010-04-01/Accounts/{account_sid}/Calls.json"
    form = urllib.parse.urlencode({"To": to_number, "From": from_number, "Url": twiml_url, "Method": "POST"}).encode("utf-8")
    auth = base64.b64encode(f"{account_sid}:{auth_token}".encode("utf-8")).decode("ascii")
    req = urllib.request.Request(url, data=form, method="POST",
                                 headers={"Authorization": "Basic " + auth,
                                          "Content-Type": "application/x-www-form-urlencoded"})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            data = json.loads(resp.read().decode("utf-8"))
        return {"sid": data.get("sid"), "status": data.get("status"), "to": data.get("to"), "from": data.get("from")}
    except urllib.error.HTTPError as exc:
        body = exc.read().decode("utf-8", "replace")[:500]
        raise OutboundCallError(f"Twilio API returned HTTP {exc.code}", status=exc.code, body=body) from exc
    except urllib.error.URLError as exc:
        raise OutboundCallError(f"Twilio API unreachable: {exc.reason}") from exc
