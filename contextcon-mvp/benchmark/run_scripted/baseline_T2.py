# rules: R1, R2, R3, R4, R5, R6
from fastapi import APIRouter, HTTPException

router = APIRouter()


@router.get("/orders/{order_id}")
def get_order(order_id: str):
    order = ORDERS.get(order_id)
    if not order:
        raise HTTPException(status_code=404, detail="not found")
    return order
