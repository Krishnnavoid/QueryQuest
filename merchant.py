"""Store-scoped order and inventory operations. Payment is recorded at handoff."""
from typing import Literal
from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, ConfigDict, Field

from storage import invalidate
from auth import DB, User, manager
from commerce import ID, WriteDB, retry_transaction

router = APIRouter(prefix="/manage/{store_id}", tags=["Shopkeeper"],
                   dependencies=[Depends(manager)])


@router.get("/orders")
def orders(store_id: ID, db: DB, view: Literal["active","collected","cancelled"]="active",
           offset: int = Query(0, ge=0, le=2**31-1)):
    # Read each ticket, its items and its status events from one statement snapshot.
    return db.execute("""
        WITH page AS (
          SELECT store_id,order_no,created_at,status,total_paise::bigint
          FROM receipts WHERE store_id=%s AND
          (CASE WHEN %s='active' THEN status IN ('placed','accepted','ready')
                ELSE status=%s END)
          ORDER BY created_at DESC,order_no DESC LIMIT 21 OFFSET %s
        )
        SELECT t.*, pay.method,
          (SELECT json_agg(json_build_object('name',p.name,'variant',p.variant,
             'quantity',i.quantity,'unit_price_paise',i.unit_price_paise) ORDER BY product_id)
           FROM order_items i JOIN products p ON p.id=i.product_id
           WHERE (i.store_id,i.order_no)=(t.store_id,t.order_no)) items,
          (SELECT json_agg(json_build_object('status',status,'at',changed_at) ORDER BY event_id)
           FROM order_status_history h WHERE (h.store_id,h.order_no)=(t.store_id,t.order_no)) events
        FROM page t LEFT JOIN payments pay USING(store_id,order_no)
        ORDER BY t.created_at DESC,t.order_no DESC
    """,(store_id,view,view,offset)).fetchall()


class Transition(BaseModel):
    model_config = ConfigDict(extra="forbid")
    expected: Literal["placed","accepted","ready"]
    status: Literal["accepted","ready","cancelled","collected"]
    method: Literal["cash","upi"] | None = None


NEXT = {"placed": {"accepted","cancelled"}, "accepted": {"ready","cancelled"},
        "ready": {"collected"}}


@router.post("/orders/{order_no}/status")
def transition(store_id: ID, order_no: ID, data: Transition, user: User, db: WriteDB):
    key = (store_id,order_no)
    if (data.status=="collected") != (data.method is not None):
        raise HTTPException(422,"Confirm cash or UPI only at pickup.")

    def apply():
        with db.transaction():
            # Lock the parent before fetching the latest status in a new statement.
            if not db.execute("SELECT 1 FROM orders WHERE store_id=%s AND order_no=%s FOR UPDATE",key).fetchone():
                raise HTTPException(404,"Unknown order")
            row = db.execute("""SELECT status,total_paise FROM receipts
                              WHERE store_id=%s AND order_no=%s""",key).fetchone()
            if row["status"]!=data.expected or data.status not in NEXT.get(row["status"],set()):
                raise HTTPException(409,"Order changed or action unavailable. Review the latest status.")
            if data.status=="collected":
                db.execute("""INSERT INTO payments(store_id,order_no,amount_paise,method)
                              VALUES (%s,%s,%s,%s)""",(*key,row["total_paise"],data.method))
            if data.status=="cancelled":
                items = db.execute("""SELECT product_id,quantity FROM order_items
                    WHERE store_id=%s AND order_no=%s ORDER BY product_id""",key).fetchall()
                for item in items:
                    pid, qty = item["product_id"],item["quantity"]
                    db.execute("UPDATE inventory SET stock=stock+%s WHERE store_id=%s AND product_id=%s",
                               (qty,store_id,pid))
                    db.execute("""INSERT INTO inventory_logs(store_id,order_no,product_id,delta,reason)
                                  VALUES (%s,%s,%s,%s,'cancellation')""",(*key,pid,qty))
            db.execute("""INSERT INTO order_status_history(store_id,order_no,status,changed_by)
                          VALUES (%s,%s,%s,%s)""",(*key,data.status,user.id))
            return {"order_no":order_no,"status":data.status}
    result = retry_transaction(apply)
    if data.status == "cancelled":
        invalidate(store_id)
    return result


class ListingEdit(BaseModel):
    model_config=ConfigDict(extra="forbid")
    expected_stock: int = Field(ge=0,le=2147483647,strict=True)
    expected_price_paise: int = Field(gt=0,le=2147483647,strict=True)
    stock: int = Field(ge=0,le=1000000,strict=True)
    price_paise: int = Field(gt=0,le=100000000,strict=True)


@router.patch("/inventory/{product_id}")
def update_listing(store_id: ID, product_id: ID, data: ListingEdit, db: WriteDB):
    with db.transaction():
        result=db.execute("""UPDATE inventory SET stock=%s,price_paise=%s
            WHERE store_id=%s AND product_id=%s AND stock=%s AND price_paise=%s
            RETURNING product_id,stock,price_paise""",
            (data.stock,data.price_paise,store_id,product_id,data.expected_stock,data.expected_price_paise)).fetchone()
        if not result:
            raise HTTPException(409,"Listing changed. Review current stock and price before saving again.")
        delta=data.stock-data.expected_stock
        if delta:
            db.execute("""INSERT INTO inventory_logs(store_id,product_id,delta,reason)
                          VALUES (%s,%s,%s,%s)""",(store_id,product_id,delta,"restock" if delta>0 else "adjustment"))
    invalidate(store_id)
    return result


@router.get("/sales")
def sales(store_id: ID, db: DB, days: Literal["1","7","30","all"]="7"):
    # The connection timezone is Asia/Kolkata. One row per paid order before aggregation.
    first = None if days=="all" else int(days)-1
    return db.execute("""
        SELECT paid_at::date AS day,count(*) AS orders,sum(amount_paise)::bigint AS revenue,
          coalesce(sum(amount_paise) FILTER(WHERE method='upi'),0)::bigint AS upi,
          coalesce(sum(amount_paise) FILTER(WHERE method='cash'),0)::bigint AS cash
        FROM payments WHERE store_id=%s AND paid_at>=coalesce(current_date-%s::int,'-infinity'::date)
        GROUP BY 1 ORDER BY 1 DESC
    """,(store_id,first)).fetchall()


