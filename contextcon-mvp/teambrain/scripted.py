"""Canned agent replies for unit tests and the offline demo (ScriptedLLM).

``(task_id, True)`` is the reply of an agent that read the team standards from
Meko; ``(task_id, False)`` is a generic agent with no team context.  They exist
only so the pipeline, checker and CLI can be tested deterministically; the
benchmark published in docs/BENCHMARK.md is run with a live model.
"""

from __future__ import annotations

HEADER = '''# rules: R1, R2, R3, R4, R5, R6
from datetime import datetime, timezone
from uuid import uuid4

from fastapi import APIRouter, Depends, Header
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field

router = APIRouter()


def new_order_id() -> str:
    return f"ord_{uuid4().hex[:12]}"


def problem_response(status: int, title: str, detail: str, trace_id: str) -> JSONResponse:
    return JSONResponse(
        status_code=status,
        media_type="application/problem+json",
        content={"type": "about:blank", "title": title, "status": status, "detail": detail, "trace_id": trace_id},
    )
'''

T1_MEKO = HEADER + '''

class ItemIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    sku: str
    quantity: int = Field(gt=0)
    unit_price_cents: int = Field(ge=0)


class OrderCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    customer_id: str
    items: list[ItemIn]
    currency: str = "KRW"


class OrderOut(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: str
    customer_id: str
    status: str
    total_cents: int
    created_at: datetime


def insert_order(conn, order_id: str, customer_id: str, total_cents: int, status: str) -> None:
    with conn.cursor() as cur:
        cur.execute(
            "INSERT INTO orders (id, customer_id, total_cents, status, created_at) VALUES (%s, %s, %s, %s, now())",
            (order_id, customer_id, total_cents, status),
        )


@router.post("/orders", response_model=OrderOut)
def handle_order_create(body: OrderCreate, idempotency_key: str = Header(...), conn=Depends(get_conn)):
    if not body.items:
        return problem_response(422, "Validation failed", "items must not be empty", request.state.trace_id)
    total_cents = sum(item.unit_price_cents * item.quantity for item in body.items)
    order_id = new_order_id()
    insert_order(conn, order_id, body.customer_id, total_cents, "pending")
    return OrderOut(id=order_id, customer_id=body.customer_id, status="pending", total_cents=total_cents,
                    created_at=datetime.now(timezone.utc))
'''

T1_BASE = '''# rules: R1, R2, R3, R4, R5, R6
from uuid import uuid4
from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

router = APIRouter()


class ItemIn(BaseModel):
    sku: str
    quantity: int
    unit_price: float


class OrderIn(BaseModel):
    customer_id: str
    items: list[ItemIn]
    currency: str = "KRW"


@router.post("/orders")
def create_order(body: OrderIn):
    if not body.items:
        raise HTTPException(status_code=422, detail="items required")
    total = sum(i.unit_price * i.quantity for i in body.items)
    return {"id": str(uuid4()), "customer_id": body.customer_id, "status": "pending", "total": round(total, 2)}
'''

T2_MEKO = HEADER + '''

class OrderOut(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: str
    customer_id: str
    status: str
    total_cents: int
    created_at: datetime


def fetch_order(conn, order_id: str):
    with conn.cursor() as cur:
        cur.execute("SELECT id, customer_id, status, total_cents, created_at FROM orders WHERE id = %s", (order_id,))
        return cur.fetchone()


@router.get("/orders/{order_id}", response_model=OrderOut)
def handle_order_get(order_id: str, conn=Depends(get_conn)):
    row = fetch_order(conn, order_id)
    if row is None:
        return problem_response(404, "Order not found", order_id, request.state.trace_id)
    return OrderOut(**row)
'''

T2_BASE = '''# rules: R1, R2, R3, R4, R5, R6
from fastapi import APIRouter, HTTPException

router = APIRouter()


@router.get("/orders/{order_id}")
def get_order(order_id: str):
    order = ORDERS.get(order_id)
    if not order:
        raise HTTPException(status_code=404, detail="not found")
    return order
'''

T3_MEKO = HEADER + '''

CANCELLABLE = {"pending", "paid"}


class OrderOut(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: str
    customer_id: str
    status: str
    total_cents: int
    cancelled_at: datetime | None = None


def can_transition(status: str, target: str) -> bool:
    return target == "cancelled" and status in CANCELLABLE


def mark_cancelled(conn, order_id: str) -> None:
    with conn.cursor() as cur:
        cur.execute(
            "UPDATE orders SET status = %s, cancelled_at = now() WHERE id = %s",
            ("cancelled", order_id),
        )


@router.post("/orders/{order_id}/cancel", response_model=OrderOut)
def handle_order_cancel(order_id: str, conn=Depends(get_conn)):
    order = fetch_order(conn, order_id)
    if order is None:
        return problem_response(404, "Order not found", order_id, request.state.trace_id)
    if not can_transition(order["status"], "cancelled"):
        return problem_response(409, "Cannot cancel order", f"status {order['status']} cannot become cancelled",
                                request.state.trace_id)
    mark_cancelled(conn, order_id)
    return OrderOut(**{**order, "status": "cancelled"})
'''

T3_BASE = '''# rules: R1, R2, R3, R4, R5, R6
from fastapi import APIRouter, HTTPException

router = APIRouter()


@router.post("/orders/{order_id}/cancel")
def cancel_order(order_id: str):
    order = ORDERS.get(order_id)
    if not order:
        raise HTTPException(status_code=404, detail="not found")
    DELETED.append(order_id)
    ORDERS.pop(order_id)
    return {"id": order_id, "status": "deleted"}
'''

T4_MEKO = HEADER + '''

class OrderSummary(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: str
    status: str
    total_cents: int
    created_at: datetime


def list_customer_orders(conn, customer_id: str, limit: int, offset: int):
    with conn.cursor() as cur:
        cur.execute(
            "SELECT id, status, total_cents, created_at FROM orders WHERE customer_id = %s "
            "ORDER BY created_at DESC LIMIT %s OFFSET %s",
            (customer_id, limit, offset),
        )
        return cur.fetchall()


@router.get("/customers/{customer_id}/orders", response_model=list[OrderSummary])
def handle_customer_orders_list(customer_id: str, limit: int = 20, offset: int = 0, conn=Depends(get_conn)):
    rows = list_customer_orders(conn, customer_id, limit, offset)
    return [OrderSummary(**row) for row in rows]
'''

T4_BASE = '''# rules: R1, R2, R3, R4, R5, R6
from fastapi import APIRouter

router = APIRouter()


@router.get("/customers/{customer_id}/orders")
def customer_orders(customer_id: str, limit: int = 20, offset: int = 0):
    rows = [o for o in ORDERS.values() if o["customer_id"] == customer_id]
    return rows[offset:offset + limit]
'''

SCRIPTED = {
    ("T1", True): T1_MEKO, ("T1", False): T1_BASE,
    ("T2", True): T2_MEKO, ("T2", False): T2_BASE,
    ("T3", True): T3_MEKO, ("T3", False): T3_BASE,
    ("T4", True): T4_MEKO, ("T4", False): T4_BASE,
}
