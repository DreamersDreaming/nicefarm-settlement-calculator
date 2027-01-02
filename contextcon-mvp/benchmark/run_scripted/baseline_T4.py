# rules: R1, R2, R3, R4, R5, R6
from fastapi import APIRouter

router = APIRouter()


@router.get("/customers/{customer_id}/orders")
def customer_orders(customer_id: str, limit: int = 20, offset: int = 0):
    rows = [o for o in ORDERS.values() if o["customer_id"] == customer_id]
    return rows[offset:offset + limit]
