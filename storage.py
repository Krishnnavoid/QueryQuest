"""Per-worker PostgreSQL sessions and best-effort public menu caching."""
import json
import os
import secrets
from contextlib import contextmanager
from functools import lru_cache

import psycopg
from psycopg.rows import dict_row
from psycopg_pool import ConnectionPool
import redis
from redis.backoff import NoBackoff
from redis.retry import Retry

OPTIONS = dict(row_factory=dict_row, connect_timeout=4,
               options="-c default_transaction_read_only=on -c statement_timeout=5000 "
                       "-c search_path=pg_catalog,phase3 -c timezone=Asia/Kolkata")
CLOUD = os.getenv("QUERYQUEST_CLOUD") == "1"
if CLOUD:
    OPTIONS = dict(row_factory=dict_row, connect_timeout=12)


def configure(db):
    if CLOUD:
        db.execute("SET search_path=pg_catalog,phase3")
        db.execute("SET TIME ZONE 'Asia/Kolkata'")
        db.execute("SET statement_timeout=8000")
        db.commit()


POOLS = {}
if os.getenv("PG_POOL","1")!="0":
    # Use separate budgets: authenticated writes already hold a reader.
    for role in ("reader","writer"):
        POOLS[role]=ConnectionPool(os.environ["DATABASE_URL"],kwargs=OPTIONS,
            name=role,min_size=0 if CLOUD else 2,max_size=5 if CLOUD else 16,
            configure=configure,max_idle=60 if CLOUD else 600,
            timeout=15 if CLOUD else 4,max_waiting=48,open=False,
            check=ConnectionPool.check_connection)


def open_pools():
    for pool in POOLS.values():
        pool.open()


def close_pools():
    for pool in POOLS.values():
        pool.close()


@contextmanager
def session(write=False):
    pool=POOLS.get("writer" if write else "reader")
    source=pool.connection() if pool else psycopg.connect(os.environ["DATABASE_URL"],**OPTIONS)
    with source as db:
        db.read_only=not write
        db.isolation_level=psycopg.IsolationLevel.READ_COMMITTED
        yield db


TTL=30
url=os.getenv("REDIS_URL")
cache=redis.Redis.from_url(url,socket_timeout=1 if CLOUD else .15,socket_connect_timeout=1 if CLOUD else .15,
        retry=Retry(NoBackoff(),0),decode_responses=True) if url else None


def generation(store):
    return f"qq:v1:menu:{store}:generation"


def invalidate(store):
    if cache is None:
        return
    try:
        # A late result from a pre-commit query stays in the old namespace.
        cache.set(generation(store),secrets.token_hex(16),ex=3600)
    except redis.RedisError:
        # The SQL commit is final. Any unreachable entry expires on its own.
        pass


def menu(store,params,load,response):
    response.headers["X-Cache"]="BYPASS"
    if cache is None or store is None:
        return load()
    try:
        version=cache.get(generation(store))
        if not version:
            cache.set(generation(store),secrets.token_hex(16),nx=True,ex=3600)
            version=cache.get(generation(store))
        if not version:
            return load()
        key=f"qq:v1:menu:{store}:{version}:"+json.dumps(params,separators=(',',':'))
        value=cache.get(key)
        if value is not None:
            rows=json.loads(value)
            response.headers["X-Cache"]="HIT"
            return rows
    except (redis.RedisError,ValueError):
        return load()
    rows=load()
    try:
        cache.set(key,json.dumps(rows),ex=TTL)
        response.headers["X-Cache"]="MISS"
    except redis.RedisError:
        pass
    return rows


