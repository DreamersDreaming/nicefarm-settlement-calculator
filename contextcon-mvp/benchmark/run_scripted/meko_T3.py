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
