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
