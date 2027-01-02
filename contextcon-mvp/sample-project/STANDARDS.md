# orders-api — Engineering Standards (team source of truth)

All code merged into `orders-api` follows these rules, whatever coding agent wrote it. Each rule has an id (R1…R6) so reviews and generated code can cite it.

**R1 — Errors are RFC 7807 problem+json.** Every error response MUST use the media type `application/problem+json` and carry the fields `type`, `title`, `status`, `detail` and `trace_id`. Never return a bare `{"error": "..."}` body and never raise a raw `HTTPException` without the problem envelope.

**R2 — Route handlers are named `handle_<resource>_<action>`.** FastAPI route handlers MUST be named `handle_<resource>_<action>` (for example `handle_order_create`, `handle_order_cancel`). Names such as `create_order` or `get_order` are rejected in review.

**R3 — Bodies are Pydantic v2 models with `extra="forbid"`.** Every request and response body MUST be a Pydantic v2 `BaseModel` whose `model_config = ConfigDict(extra="forbid")`. No raw `dict` bodies, no dataclasses, no v1 `class Config`.

**R4 — Money is integer minor units (cents).** Amounts MUST be integers in minor units (cents) — for example `amount_cents: int`. Never use `float` for money and never `round()` a money value.

**R5 — Order ids carry the `ord_` prefix.** Order ids are strings that start with `ord_` (generate them with `new_order_id()` → `f"ord_{uuid4().hex[:12]}"`). Never expose a bare UUID as an order id.

**R6 — DB access goes through repository functions that take `conn`.** Routers and services never open a connection. Every repository function accepts an explicit `conn` transaction/connection parameter, and no module calls `sqlite3.connect(...)`, `psycopg.connect(...)` or `SessionLocal()` inside request-handling code.
