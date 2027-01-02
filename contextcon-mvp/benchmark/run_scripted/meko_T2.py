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
