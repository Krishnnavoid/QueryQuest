"""Authenticated pickup carts and pay-at-counter checkout."""
import asyncio
import random
import time
from storage import session, invalidate
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Path, Query, Response
from pydantic import BaseModel, ConfigDict, Field
import psycopg

from auth import DB, User

router = APIRouter(tags=["Shopping"])
ID = Annotated[int, Path(gt=0, le=2**63-1)]


def writable():
    with session(write=True) as db:
        yield db


WriteDB = Annotated[psycopg.Connection, Depends(writable)]


class Quantity(BaseModel):
    model_config = ConfigDict(extra="forbid")
    quantity: int = Field(strict=True, ge=1, le=99)


class Add(Quantity):
    product_id: int = Field(strict=True, gt=0, le=2**63-1)


class Checkout(BaseModel):
    model_config = ConfigDict(extra="forbid")
    request_id: UUID
    quote: str = Field(min_length=1, max_length=100000,
                       description="Copy the latest cart quote. Retry with the same UUID and quote.")


def lock_cart(db, key):
    # All mutations for one customer and store use this same lock.
    shop = db.execute("SELECT is_open FROM stores WHERE id=%s FOR SHARE", key[:1]).fetchone()
    if not shop:
        raise HTTPException(404, "Unknown store")
    db.execute("INSERT INTO carts(store_id,customer_id) VALUES (%s,%s) ON CONFLICT DO NOTHING", key)
    db.execute("SELECT 1 FROM carts WHERE store_id=%s AND customer_id=%s FOR UPDATE", key)
    return shop["is_open"]


def bill(items):
    # Price and quantity are taken only from PostgreSQL. A quote detects stale carts.
    quote = ",".join(f"{r['product_id']}:{r['quantity']}:{r['unit_price_paise']}" for r in items)
    for r in items:
        r["line_paise"] = r["quantity"] * r["unit_price_paise"]
    return dict(items=items, total_paise=sum(r["line_paise"] for r in items), quote=quote)


def basket(db, key, lock=False):
    sql = """
        SELECT c.product_id,p.name,p.variant,c.quantity,i.price_paise AS unit_price_paise,i.stock
        FROM cart_items c JOIN inventory i USING(store_id,product_id)
        JOIN products p ON p.id=c.product_id
        WHERE c.store_id=%s AND c.customer_id=%s ORDER BY c.product_id
    """
    rows = db.execute(sql + (" FOR UPDATE OF i" if lock else ""), key).fetchall()
    return dict(store_id=key[0], **bill(rows))


@router.get("/stores/{store_id}/cart")
def cart(store_id: ID, user: User, db: DB):
    if not db.execute("SELECT 1 FROM stores WHERE id=%s", (store_id,)).fetchone():
        raise HTTPException(404, "Unknown store")
    return basket(db, (store_id,user.id))


def edit(db, key, product, quantity, add=False):
    with db.transaction():
        lock_cart(db,key)
        args = (*key,product)
        old = db.execute("""SELECT quantity FROM cart_items
            WHERE store_id=%s AND customer_id=%s AND product_id=%s""", args).fetchone()
        if not old and not add:
            raise HTTPException(404, "Item is not in cart")
        if quantity is None:
            db.execute("""DELETE FROM cart_items WHERE store_id=%s
                          AND customer_id=%s AND product_id=%s""",args)
        else:
            if add and old:
                quantity += old["quantity"]
            listing = db.execute("SELECT stock FROM inventory WHERE store_id=%s AND product_id=%s",
                                 (key[0],product)).fetchone()
            if not listing:
                raise HTTPException(404, "Unknown listing")
            if quantity > min(99,listing["stock"]):
                raise HTTPException(409, "Quantity exceeds stock or 99 per item")
            db.execute("""INSERT INTO cart_items(store_id,customer_id,product_id,quantity)
                          VALUES (%s,%s,%s,%s) ON CONFLICT(store_id,customer_id,product_id)
                          DO UPDATE SET quantity=excluded.quantity""", (*args,quantity))
        return basket(db,key)


@router.post("/stores/{store_id}/cart/items")
def add_item(store_id: ID, data: Add, user: User, db: WriteDB):
    """Add this many units to the current quantity."""
    return edit(db,(store_id,user.id),data.product_id,data.quantity,True)


@router.patch("/stores/{store_id}/cart/items/{product_id}")
def set_quantity(store_id: ID, product_id: ID, data: Quantity, user: User, db: WriteDB):
    """Replace the quantity. Use DELETE to remove a line."""
    return edit(db,(store_id,user.id),product_id,data.quantity)


@router.delete("/stores/{store_id}/cart/items/{product_id}")
def remove_item(store_id: ID, product_id: ID, user: User, db: WriteDB):
    return edit(db,(store_id,user.id),product_id,None)


def receipt(db, store_id, number, customer):
    args = (store_id,number,customer)
    row = db.execute("""SELECT store_id,order_no,created_at,status FROM receipts
        WHERE store_id=%s AND order_no=%s AND customer_id=%s""",args).fetchone()
    if not row:
        raise HTTPException(404, "Order not found")
    lines = db.execute("""SELECT product_id,p.name,p.variant,quantity,unit_price_paise
        FROM order_items JOIN products p ON p.id=product_id
        WHERE store_id=%s AND order_no=%s ORDER BY product_id""",args[:2]).fetchall()
    return {**row, **bill(lines)}



# Bound concurrent checkout connections per worker (auth and writes use separate sessions).
_slots = asyncio.Semaphore(16)


async def checkout_slot():
    async with _slots:
        yield


def retry_transaction(operation, attempts=3):
    """operation must open and close its entire transaction on every call."""
    for attempt in range(attempts):
        try:
            return operation()
        except (psycopg.errors.DeadlockDetected, psycopg.errors.SerializationFailure) as exc:
            if attempt == attempts - 1:
                raise HTTPException(503, "Checkout busy. Retry with the same request ID.",
                                    headers={"Retry-After":"1"}) from exc
            time.sleep(random.uniform(0.01, 0.04) * 2**attempt)


@router.post("/stores/{store_id}/checkout", status_code=201,
             dependencies=[Depends(checkout_slot)],
             responses={200:{"description":"Retry"},409:{"description":"Review cart"},
                        503:{"description":"Temporary conflict"}})
def checkout(store_id: ID, data: Checkout, response: Response, user: User, db: WriteDB):
    """Place a pickup order. Payment happens later at the counter."""
    def attempt():
        response.status_code = 201
        return checkout_once(store_id, data, response, user, db)

    result = retry_transaction(attempt)
    invalidate(store_id)
    return result


def checkout_once(store_id, data, response, user, db):
    key = (store_id,user.id)
    with db.transaction():
        opened = lock_cart(db,key)
        prior = db.execute("SELECT store_id,order_no FROM orders WHERE customer_id=%s AND request_id=%s",
                           (user.id,data.request_id)).fetchone()
        if prior:
            saved = receipt(db,prior["store_id"],prior["order_no"],user.id)
            if prior["store_id"] != store_id or saved["quote"] != data.quote:
                raise HTTPException(409,"Request ID already used for a different purchase")
            response.status_code = 200
            return saved
        if not opened:
            raise HTTPException(409,"Store closed")
        current = basket(db,key,lock=True)
        if not current["items"] or current["quote"] != data.quote:
            raise HTTPException(409,"Cart empty or changed. Review the current bill.")
        order = db.execute("""INSERT INTO orders(store_id,customer_id,request_id)
            VALUES (%s,%s,%s) ON CONFLICT(customer_id,request_id) DO NOTHING RETURNING order_no""",
            (*key,data.request_id)).fetchone()
        if not order:
            raise HTTPException(409,"Request ID used elsewhere")
        number = order["order_no"]
        for item in current["items"]:
            product,qty = item["product_id"],item["quantity"]
            changed = db.execute("""UPDATE inventory SET stock=stock-%s
                WHERE store_id=%s AND product_id=%s AND stock>=%s""",(qty,store_id,product,qty))
            if not changed.rowcount:
                raise HTTPException(409,f"Insufficient stock for product {product}")
            db.execute("""INSERT INTO order_items(store_id,order_no,product_id,quantity,unit_price_paise)
                VALUES (%s,%s,%s,%s,%s)""",(store_id,number,product,qty,item["unit_price_paise"]))
            db.execute("""INSERT INTO inventory_logs(store_id,product_id,order_no,delta,reason)
                VALUES (%s,%s,%s,%s,'sale')""",(store_id,product,number,-qty))
        db.execute("""INSERT INTO order_status_history(store_id,order_no,status,changed_by)
            VALUES (%s,%s,'placed',%s)""",(store_id,number,user.id))
        db.execute("DELETE FROM cart_items WHERE store_id=%s AND customer_id=%s",key)
        return receipt(db,store_id,number,user.id)


@router.get("/orders")
def history(user: User, db: DB, limit: int = Query(25,ge=1,le=100), offset: int = Query(0,ge=0)):
    return db.execute("""SELECT store_id,order_no,created_at,status,total_paise::bigint
        FROM receipts WHERE customer_id=%s ORDER BY created_at DESC,store_id,order_no DESC
        LIMIT %s OFFSET %s""",(user.id,limit,offset)).fetchall()


@router.get("/stores/{store_id}/orders/{order_no}")
def order_detail(store_id: ID, order_no: ID, user: User, db: DB):
    return receipt(db,store_id,order_no,user.id)




