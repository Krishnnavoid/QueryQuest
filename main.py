from typing import Annotated
import commerce, merchant, reviews
from pymongo.errors import PyMongoError
from auth import DB, router, admin, manager
from fastapi.exceptions import RequestValidationError
import psycopg

from fastapi import Depends, FastAPI, HTTPException, Path, Query
from fastapi.responses import JSONResponse
from pydantic import BaseModel

from contextlib import asynccontextmanager
from fastapi import Response
from storage import close_pools, open_pools, menu, session
from psycopg_pool import PoolTimeout, TooManyRequests


@asynccontextmanager
async def lifespan(app):
    open_pools()
    try:
        yield
    finally:
        close_pools()


app = FastAPI(lifespan=lifespan, title="QueryQuest Campus Pickup", version="11.0",
              description="Local synthetic data. Prices and revenue are in paise.")



app.include_router(router)
app.include_router(commerce.router)
app.include_router(merchant.router)
app.include_router(reviews.router)
app.add_exception_handler(PyMongoError, reviews.unavailable)


@app.exception_handler(RequestValidationError)
async def validation(request, exc):
    if request.url.path.startswith("/auth/"):
        return JSONResponse(status_code=422, content={"detail": "Invalid account fields. Use a valid email and 15-128 character password."})
    from fastapi.exception_handlers import request_validation_exception_handler
    return await request_validation_exception_handler(request, exc)


ID = Annotated[int, Path(gt=0, le=2**63-1)]


@app.exception_handler(PoolTimeout)
@app.exception_handler(TooManyRequests)
@app.exception_handler(psycopg.Error)
async def unavailable(request, exc):
    return JSONResponse(status_code=503, content={"detail": "Database request failed"})


class Named(BaseModel):
    id: int
    name: str


class Store(Named):
    pickup_location: str
    is_open: bool


class Product(Named):
    category_id: int
    variant: str


class Listing(Product):
    store_id: int
    price_paise: int
    stock: int


class Revenue(BaseModel):
    store_id: int
    name: str
    paid_orders: int
    revenue_paise: int


def require(row, kind):
    if row is None:
        raise HTTPException(404, f"{kind} not found")
    return row


@app.get("/health")
def health(db: DB):
    row = db.execute("SELECT count(*) AS products FROM phase3.products").fetchone()
    return {"status": "ok", "schema": "phase3", **row}


@app.get("/stores", tags=["Stores"])
def stores(db: DB, open_only: bool = False) -> list[Store]:
    return db.execute("""SELECT id,name,pickup_location,is_open FROM stores
                         WHERE NOT %s OR is_open ORDER BY id""", (open_only,)).fetchall()


@app.get("/stores/{store_id}", tags=["Stores"])
def store(store_id: ID, db: DB) -> Store:
    return require(db.execute("""SELECT id,name,pickup_location,is_open
                                 FROM stores WHERE id=%s""", (store_id,)).fetchone(), "Store")


@app.get("/categories", tags=["Catalogue"])
def categories(db: DB) -> list[Named]:
    return db.execute("SELECT id,name FROM categories ORDER BY id").fetchall()


@app.get("/products/{product_id}", tags=["Catalogue"])
def product(product_id: ID, db: DB) -> Product:
    return require(db.execute("""SELECT id,name,variant,category_id FROM products
                                 WHERE id=%s""", (product_id,)).fetchone(), "Product")


LISTINGS = """
SELECT p.id,p.name,p.variant,p.category_id,i.store_id,i.price_paise,i.stock
FROM inventory i JOIN products p ON p.id=i.product_id
"""


@app.get("/products", tags=["Catalogue"])
def products(response: Response, store_id: int | None = Query(None, gt=0, le=2**63-1),
             category_id: int | None = Query(None, gt=0, le=2**63-1),
             q: str = Query("", max_length=80), in_stock: bool = False,
             max_price_paise: int | None = Query(None, ge=0, le=2147483647),
             limit: int = Query(25, ge=1, le=100),
             offset: int = Query(0, ge=0, le=2147483647)) -> list[Listing]:
    """One listing per store and product. Search by literal name, ignoring case."""
    conditions = ["strpos(lower(p.name), lower(%s)) > 0"]
    values = [q.strip()]
    if store_id is not None:
        conditions.append("i.store_id=%s")
        values.append(store_id)
    if category_id is not None:
        conditions.append("p.category_id=%s")
        values.append(category_id)
    if max_price_paise is not None:
        conditions.append("i.price_paise<=%s")
        values.append(max_price_paise)
    if in_stock:
        conditions.append("i.stock>0")
    sql = LISTINGS + " WHERE " + " AND ".join(conditions)
    sql += " ORDER BY i.store_id,p.id LIMIT %s OFFSET %s"
    def load():
        with session() as db:
            return db.execute(sql, [*values, limit, offset]).fetchall()

    return menu(store_id, [category_id,q.strip(),in_stock,max_price_paise,limit,offset],load,response)


@app.get("/stores/{store_id}/products/{product_id}", tags=["Stores"])
def listing(store_id: ID, product_id: ID, db: DB) -> Listing:
    return require(db.execute(LISTINGS + " WHERE i.store_id=%s AND p.id=%s",
                              (store_id, product_id)).fetchone(), "Listing")


@app.get("/analytics/revenue", tags=["Analytics"], dependencies=[Depends(admin)])
def revenue(db: DB) -> list[Revenue]:
    """All-time payments, including stores with no sales."""
    return db.execute("""
        SELECT s.id AS store_id,s.name,count(p.order_no) AS paid_orders,
               coalesce(sum(p.amount_paise),0)::bigint AS revenue_paise
        FROM stores s LEFT JOIN payments p ON s.id=p.store_id
        GROUP BY s.id ORDER BY revenue_paise DESC,s.id
    """).fetchall()



@app.get("/stores/{store_id}/revenue", tags=["Analytics"], dependencies=[Depends(manager)])
def store_revenue(store_id: ID, db: DB) -> Revenue:
    return require(db.execute("""
        SELECT s.id AS store_id,s.name,count(p.order_no) AS paid_orders,
               coalesce(sum(p.amount_paise),0)::bigint AS revenue_paise
        FROM stores s LEFT JOIN payments p ON s.id=p.store_id
        WHERE s.id=%s GROUP BY s.id
    """, (store_id,)).fetchone(), "Store")




# Keep API paths and /docs intact. Only expose Vite output.
from pathlib import Path as FilePath
from fastapi.staticfiles import StaticFiles
from fastapi.responses import FileResponse

student = FilePath(__file__).with_name("student")
if student.is_dir():
    app.mount("/assets", StaticFiles(directory=student / "assets"), name="student-assets")

    @app.get("/shop", include_in_schema=False)
    @app.get("/", include_in_schema=False)
    def storefront():
        return FileResponse(student / "index.html", headers={"Cache-Control": "no-cache"})



