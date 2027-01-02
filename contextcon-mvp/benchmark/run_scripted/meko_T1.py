# rules: R1, R2, R3, R4, R5, R6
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
