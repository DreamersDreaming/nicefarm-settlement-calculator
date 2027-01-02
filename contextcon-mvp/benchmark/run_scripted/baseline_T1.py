# rules: R1, R2, R3, R4, R5, R6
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
