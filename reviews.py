"""Store-specific verified reviews. Never import this module into checkout logic."""
import os
from datetime import datetime, timezone
from functools import lru_cache
from pathlib import Path
from typing import Literal

from fastapi import APIRouter, HTTPException, Query
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field
from pymongo import MongoClient
from pymongo.errors import DuplicateKeyError

from auth import DB, User
from commerce import ID

router = APIRouter(prefix="/stores/{store_id}", tags=["Reviews"])


async def unavailable(request, exc):
    return JSONResponse(status_code=503, content={"detail": "Reviews are temporarily unavailable. Please retry."})


@lru_cache
def client():
    if os.getenv("MONGODB_URI"):
        return MongoClient(os.environ["MONGODB_URI"], tz_aware=True, maxPoolSize=5,
                           serverSelectionTimeoutMS=5000, timeoutMS=8000)
    host = os.getenv("REVIEWS_HOST")
    if not host:
        raise HTTPException(503, "Reviews are not configured in this lab.")
    return MongoClient(host, username="reviews", password=Path("/run/secrets/reviews").read_text().strip(),
                       authSource="queryquest", tz_aware=True, serverSelectionTimeoutMS=1600,
                       connectTimeoutMS=1200, timeoutMS=3000, maxPoolSize=12)


@lru_cache
def collection():
    # Lazy setup lets the commerce API boot even when the reviews service is down.
    coll = client().queryquest.reviews
    coll.create_index([("store_id",1),("product_id",1),("customer_id",1)], unique=True)
    coll.create_index([("store_id",1),("product_id",1),("updated_at",-1),("_id",-1)])
    return coll


class Review(BaseModel):
    model_config = ConfigDict(extra="forbid")
    rating: int = Field(strict=True, ge=1, le=5)
    comment: str = Field(default="", max_length=600)
    tags: list[Literal["Good value","Great taste","Well packed","Fresh"]] = Field(default_factory=list,max_length=4)


PUBLIC = {"_id":0,"rating":1,"comment":1,"tags":1,"updated_at":1}


def key(store_id, product_id, user):
    return dict(store_id=store_id,product_id=product_id,customer_id=user.id)


def purchase(db, store_id, product_id, user):
    if store_id in user.store_ids or user.role == "admin":
        return None
    return db.execute("""
       SELECT r.order_no FROM receipts r JOIN order_items i USING(store_id,order_no)
       WHERE r.customer_id=%s AND r.store_id=%s AND i.product_id=%s AND r.status='collected'
       ORDER BY r.created_at DESC,r.order_no DESC LIMIT 1
    """,(user.id,store_id,product_id)).fetchone()


@router.get("/ratings")
def ratings(store_id: ID):
    return list(collection().aggregate([
        {"$match":{"store_id":store_id}},
        {"$group":{"_id":"$product_id","average":{"$avg":"$rating"},"count":{"$sum":1}}},
        {"$project":{"_id":0,"product_id":"$_id","average":1,"count":1}},
        {"$sort":{"product_id":1}}
    ]))


@router.get("/products/{product_id}/reviews")
def reviews(store_id: ID, product_id: ID, offset: int = Query(0,ge=0,le=1000000)):
    result = next(collection().aggregate([
        {"$match":{"store_id":store_id,"product_id":product_id}},
        {"$sort":{"updated_at":-1,"_id":-1}},
        {"$facet":{
            "summary":[{"$group":{"_id":None,"average":{"$avg":"$rating"},"count":{"$sum":1}}}],
            "items":[{"$skip":offset},{"$limit":10},{"$project":PUBLIC}]
        }}
    ]))
    summary = result["summary"][0] if result["summary"] else {"average":None,"count":0}
    return dict(items=result["items"],count=summary["count"],average=summary["average"])


@router.get("/products/{product_id}/reviews/me")
def mine(store_id: ID, product_id: ID, user: User, db: DB):
    return {"eligible":bool(purchase(db,store_id,product_id,user)),
            "review":collection().find_one(key(store_id,product_id,user),PUBLIC)}


@router.put("/products/{product_id}/reviews/me")
def save(store_id: ID, product_id: ID, data: Review, user: User, db: DB):
    verified = purchase(db,store_id,product_id,user)
    if not verified:
        raise HTTPException(403, "Only customers who collected this item can rate it.")
    now = datetime.now(timezone.utc)
    fields = dict(rating=data.rating,comment=data.comment.strip(),tags=list(dict.fromkeys(data.tags)),
                  verified_order=verified["order_no"],updated_at=now)
    identity = key(store_id,product_id,user)
    update = {"$set":fields,"$setOnInsert":{"created_at":now}}
    try:
        collection().update_one(identity, update, upsert=True)
    except DuplicateKeyError:
        # Concurrent first writes can race on the same unique listing/customer key.
        if not collection().update_one(identity, update).matched_count:
            raise HTTPException(409,"Review changed. Reload and try again.")
    return {"saved":True}


@router.delete("/products/{product_id}/reviews/me")
def remove(store_id: ID, product_id: ID, user: User):
    return {"removed":bool(collection().delete_one(key(store_id,product_id,user)).deleted_count)}

