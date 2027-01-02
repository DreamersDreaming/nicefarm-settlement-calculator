"""Twilio Conversation Relay WebSocket session handler.

Implements the message contract documented at
https://www.twilio.com/docs/voice/conversationrelay/websocket-messages

Inbound (Twilio → us): setup, prompt, dtmf, interrupt, error, end
Outbound (us → Twilio): text (streamed tokens with `last`), end (with handoffData)

The handler is transport-agnostic: `send` is any async callable that delivers a dict
over the open WebSocket. That lets the test-suite drive a real fake-Twilio client
over the FastAPI WebSocket route with no external services.
"""
from __future__ import annotations

import asyncio
import json
import re
from dataclasses import dataclass
from typing import Any, Awaitable, Callable, Dict, Optional

from .engine import ClaimEngine

SendFn = Callable[[Dict[str, Any]], Awaitable[None]]

_TOKEN_RE = re.compile(r"\S+\s*")

_HANDOFF_REASONS = {
    "filed": ("claim-filed", "Verified claim filed on the call"),
    "pending_review": ("senior-review", "Claim filed for senior review / callback"),
    "callback": ("callback-requested", "Caller asked for a person or a safety escalation"),
    "cancelled": ("caller-cancelled", "Caller declined to file"),
    "within_tolerance": ("within-tolerance", "Shortfall inside weighing tolerance — no credit"),
    "info": ("info-only", "Settlement status given"),
}


@dataclass
class RelayConfig:
    token_delay_ms: int = 0            # delay between streamed text tokens (0 = no artificial delay)
    end_delay_ms: Optional[int] = None  # None = never send `end` ourselves; Twilio hangs up
    idle_seconds: float = 0.0          # >0 = re-prompt once if the caller is silent this long


def tokenize(text: str):
    return _TOKEN_RE.findall(text or "")


class RelaySession:
    def __init__(self, engine: ClaimEngine, send: SendFn, config: Optional[RelayConfig] = None,
                 session_id: Optional[str] = None):
        self.engine = engine
        self.send = send
        self.config = config or RelayConfig()
        self.session_id = session_id
        self.started = False
        self.closed = False
        self.queue: "asyncio.Queue[Optional[Dict[str, Any]]]" = asyncio.Queue()
        self._send_lock = asyncio.Lock()
        self._cancel_stream = False
        self._idle_task: Optional["asyncio.Task[Any]"] = None
        self._end_task: Optional["asyncio.Task[Any]"] = None
        self._worker_task: Optional["asyncio.Task[Any]"] = asyncio.create_task(self._worker())

    # ------------------------------------------------------------ transport

    def attach(self, send: SendFn) -> None:
        """Bind a fresh WebSocket after an applicationReconnect reconnect."""
        self.send = send
        self.closed = False

    async def _raw_send(self, msg: Dict[str, Any]) -> None:
        async with self._send_lock:
            await self.send(msg)

    async def feed(self, msg: Dict[str, Any]) -> None:
        """Feed one inbound JSON message from Twilio. Interrupts bypass the queue."""
        if msg.get("type") == "interrupt":
            await self._handle_interrupt(msg)
        else:
            await self.queue.put(msg)

    async def _worker(self) -> None:
        while True:
            msg = await self.queue.get()
            if msg is None:
                break
            try:
                await self._process(msg)
            except Exception as exc:  # never kill the session on one bad message
                self.engine.log_event("error", f"{type(exc).__name__}: {exc}")

    async def stop(self) -> None:
        self._cancel_idle()
        self._cancel_end()
        await self.queue.put(None)
        if self._worker_task:
            try:
                await asyncio.wait_for(self._worker_task, timeout=1.0)
            except (asyncio.TimeoutError, asyncio.CancelledError):
                self._worker_task.cancel()

    # ------------------------------------------------------------ protocol

    async def _handle_interrupt(self, msg: Dict[str, Any]) -> None:
        self._cancel_stream = True
        self.engine.log_event(
            "interrupt",
            f"utteranceUntilInterrupt={msg.get('utteranceUntilInterrupt', '')!r} durationMs={msg.get('durationUntilInterruptMs')}",
        )

    async def _process(self, msg: Dict[str, Any]) -> None:
        mtype = msg.get("type")
        if mtype == "setup":
            await self._on_setup(msg)
        elif mtype == "prompt":
            if msg.get("last") is False:
                self.engine.log_event("partial_prompt", str(msg.get("voicePrompt", ""))[:120])
                return
            self._cancel_idle()
            self._cancel_end()
            res = self.engine.handle_utterance(str(msg.get("voicePrompt", "")))
            await self._respond(res)
        elif mtype == "dtmf":
            self._cancel_idle()
            self._cancel_end()
            res = self.engine.handle_dtmf(str(msg.get("digit", "")))
            await self._respond(res)
        elif mtype == "end":
            self.closed = True
            self.engine.log_event("session", "call ended by Twilio")
            self._cancel_idle()
            self._cancel_end()
            await self.queue.put(None)
        elif mtype == "error":
            self.engine.log_event("twilio_error", str(msg.get("description", ""))[:300])
        else:
            self.engine.log_event("message", f"ignored type={mtype}")

    async def _on_setup(self, msg: Dict[str, Any]) -> None:
        self.session_id = msg.get("sessionId") or self.session_id
        connection_type = msg.get("connectionType", "initial")
        self.engine.log_event(
            "setup",
            f"sessionId={self.session_id} callSid={msg.get('callSid')} connectionType={connection_type} "
            f"reconnectAttempt={msg.get('reconnectAttempt')}",
        )
        if self.started:
            # applicationReconnect re-established the WebSocket: keep the same engine/state.
            # Twilio replays buffered events next; just re-arm the silence timer.
            self._arm_idle()
            return
        self.started = True
        greeting = self.engine.greeting()
        await self._stream_text(greeting)
        self._arm_idle()

    async def _respond(self, res: Dict[str, Any]) -> None:
        reply = res.get("reply") or ""
        if reply:
            await self._stream_text(reply)
        if self.engine.state == "ended":
            self._cancel_idle()
            self._schedule_end()
        else:
            self._arm_idle()

    async def _stream_text(self, text: str) -> None:
        tokens = tokenize(text)
        if not tokens:
            return
        self._cancel_stream = False
        delay = max(0, self.config.token_delay_ms) / 1000.0
        for i, tok in enumerate(tokens):
            if self._cancel_stream:
                self.engine.log_event("stream", "aborted by interrupt")
                return
            is_last = i == len(tokens) - 1
            await self._raw_send({"type": "text", "token": tok, "last": is_last, "interruptible": True})
            if not is_last and delay > 0:
                await asyncio.sleep(delay)

    # ------------------------------------------------------------ timers

    def _cancel_idle(self) -> None:
        if self._idle_task and not self._idle_task.done():
            self._idle_task.cancel()
        self._idle_task = None

    def _cancel_end(self) -> None:
        if self._end_task and not self._end_task.done():
            self._end_task.cancel()
        self._end_task = None

    def _arm_idle(self) -> None:
        self._cancel_idle()
        if self.config.idle_seconds and self.config.idle_seconds > 0 and self.engine.state != "ended" and not self.closed:
            self._idle_task = asyncio.create_task(self._idle_fire())

    async def _idle_fire(self) -> None:
        try:
            await asyncio.sleep(self.config.idle_seconds)
            if self.closed or self.engine.state == "ended":
                return
            self.engine.log_event("idle_prompt", f"state={self.engine.state}")
            await self._stream_text("Are you still there? " + self.engine.reprompt_text())
        except asyncio.CancelledError:
            return
        except Exception as exc:
            self.engine.log_event("error", f"idle send failed: {type(exc).__name__}: {exc}")

    def _schedule_end(self) -> None:
        if self.config.end_delay_ms is None:
            return
        self._cancel_end()
        self._end_task = asyncio.create_task(self._end_fire())

    async def _end_fire(self) -> None:
        try:
            await asyncio.sleep(max(0, self.config.end_delay_ms or 0) / 1000.0)
            if self.closed or self.engine.state != "ended":
                return
            code, reason = _HANDOFF_REASONS.get(self.engine.outcome or "", ("call-complete", "Conversation finished"))
            handoff = {
                "reasonCode": code,
                "reason": reason,
                "outcome": self.engine.outcome,
                "reference": self.engine.ticket["reference"] if self.engine.ticket else None,
            }
            await self._raw_send({"type": "end", "handoffData": json.dumps(handoff)})
            self.closed = True
            await self.queue.put(None)
        except asyncio.CancelledError:
            return
        except Exception as exc:
            self.engine.log_event("error", f"end send failed: {type(exc).__name__}: {exc}")
