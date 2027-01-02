"""Ticket store for ClaimLine.

In-memory by default (tests); with a path it appends tickets to a JSON-lines file
(var/claimline/tickets.jsonl, gitignored). Tickets hold order ids and amounts only —
never the caller's phone number or name.
"""
from __future__ import annotations

import json
import os
import threading
from pathlib import Path
from typing import Any, Dict, List, Optional


class TicketStore:
    def __init__(self, path: Optional[str] = None, prefix: str = "CLM"):
        self.path = Path(path) if path else None
        self.prefix = prefix
        self.seq = 0
        self.tickets: List[Dict[str, Any]] = []
        self._lock = threading.Lock()
        if self.path and self.path.exists():
            for line in self.path.read_text(encoding="utf-8").splitlines():
                line = line.strip()
                if not line:
                    continue
                try:
                    t = json.loads(line)
                except json.JSONDecodeError:
                    continue
                self.tickets.append(t)
                ref = str(t.get("reference", ""))
                if ref.startswith(self.prefix + "-"):
                    try:
                        self.seq = max(self.seq, int(ref.split("-")[1]))
                    except ValueError:
                        pass

    def next_ref(self) -> str:
        with self._lock:
            self.seq += 1
            return f"{self.prefix}-{self.seq:04d}"

    def add(self, ticket: Dict[str, Any]) -> None:
        with self._lock:
            self.tickets.append(ticket)
            if self.path:
                self.path.parent.mkdir(parents=True, exist_ok=True)
                with open(self.path, "a", encoding="utf-8") as f:
                    f.write(json.dumps(ticket, ensure_ascii=False) + "\n")
