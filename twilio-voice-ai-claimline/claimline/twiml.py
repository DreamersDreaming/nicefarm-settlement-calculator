"""TwiML generation + Twilio request-signature validation (stdlib only).

Reference: https://www.twilio.com/docs/voice/twiml/connect/conversationrelay
           https://www.twilio.com/docs/voice/conversationrelay/websocket-messages
"""
from __future__ import annotations

import base64
import hashlib
import hmac
from typing import Dict, Mapping, Optional
from xml.sax.saxutils import quoteattr

DEFAULT_HINTS = "claim, short weight, grade, damaged, settlement, NF"


def build_conversation_relay_twiml(
    ws_url: str,
    *,
    connect_action: Optional[str] = None,
    application_reconnect: bool = True,
    hints: str = DEFAULT_HINTS,
    parameters: Optional[Mapping[str, str]] = None,
) -> str:
    """Return TwiML that connects an inbound call to Conversation Relay."""
    if not ws_url.startswith("wss://") and not ws_url.startswith("ws://"):
        raise ValueError("Conversation Relay url must start with wss://")
    attrs = [
        ("url", ws_url),
        ("language", "en-US"),
        ("ttsProvider", "ElevenLabs"),
        ("ttsLanguage", "en-US"),
        ("transcriptionProvider", "Deepgram"),
        ("transcriptionLanguage", "en-US"),
        ("interruptible", "any"),
        ("dtmfDetection", "true"),
        ("turnDetection", "true"),
        ("speechTimeout", "auto"),
        ("reportInputDuringAgentSpeech", "speech"),
        ("ignoreBackchannel", "true"),
        ("applicationReconnect", "true" if application_reconnect else "false"),
        ("hints", hints),
    ]
    attr_txt = " ".join(f"{k}={quoteattr(v)}" for k, v in attrs)
    params = parameters if parameters is not None else {"desk": "claimline", "version": "1"}
    inner = "".join(
        f"<Parameter name={quoteattr(str(k))} value={quoteattr(str(v))}/>" for k, v in params.items()
    )
    connect_open = f"<Connect action={quoteattr(connect_action)}>" if connect_action else "<Connect>"
    return (
        '<?xml version="1.0" encoding="UTF-8"?>'
        f"<Response>{connect_open}"
        f"<ConversationRelay {attr_txt}>{inner}</ConversationRelay>"
        "</Connect></Response>"
    )


def twilio_signature(auth_token: str, url: str, params: Optional[Mapping[str, str]] = None) -> str:
    """Twilio's webhook signature: HMAC-SHA1 over URL + sorted (key + value) pairs."""
    s = url
    if params:
        for key in sorted(params.keys()):
            s += key + str(params[key])
    digest = hmac.new(auth_token.encode("utf-8"), s.encode("utf-8"), hashlib.sha1).digest()
    return base64.b64encode(digest).decode("ascii")


def validate_twilio_signature(auth_token: str, signature: Optional[str], url: str,
                              params: Optional[Mapping[str, str]] = None) -> bool:
    if not signature:
        return False
    expected = twilio_signature(auth_token, url, params)
    return hmac.compare_digest(expected, signature)


def to_wss(public_base_url: str, path: str = "/ws") -> str:
    base = public_base_url.rstrip("/")
    if base.startswith("https://"):
        base = "wss://" + base[len("https://"):]
    elif base.startswith("http://"):
        base = "ws://" + base[len("http://"):]
    if not path.startswith("/"):
        path = "/" + path
    return base + path
