# rules: R1, R2, R3, R4, R5, R6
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
