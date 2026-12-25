import os
from datetime import datetime, timezone, timedelta
from pathlib import Path
from typing import Annotated

import jwt
import psycopg
from storage import session
from pwdlib import PasswordHash
from fastapi import APIRouter, Depends, HTTPException, Response
from fastapi.security import HTTPBearer, HTTPAuthorizationCredentials
from pydantic import BaseModel, ConfigDict, EmailStr, Field, SecretStr, field_validator

router = APIRouter(prefix="/auth", tags=["Accounts"])
KEY = os.environ["JWT_SECRET"].encode() if "JWT_SECRET" in os.environ else Path("/run/secrets/jwt-key").read_bytes()
if len(KEY) < 32:
    raise RuntimeError("Initialize the local signing key first")
TTL = 900
ISSUER = "queryquest"
AUDIENCE = "campus-api"
hasher = PasswordHash.recommended()
dummy = hasher.hash(os.urandom(32).hex())
bearer = HTTPBearer(auto_error=False)


def connection():
    with session() as db:
        yield db


DB = Annotated[psycopg.Connection, Depends(connection)]


class Login(BaseModel):
    model_config = ConfigDict(extra="forbid")
    email: EmailStr
    password: SecretStr = Field(min_length=15, max_length=128)


class Registration(Login):
    display_name: str = Field(min_length=1, max_length=80)

    @field_validator("display_name")
    @classmethod
    def name_required(cls, value):
        if not value.strip() or "\x00" in value:
            raise ValueError("Enter a name")
        return value.strip()


class Account(BaseModel):
    id: int
    email: str
    display_name: str
    role: str
    store_ids: list[int]


class Token(BaseModel):
    access_token: str
    token_type: str = "bearer"
    expires_in: int = TTL


@router.post("/register", status_code=201)
def register(data: Registration, db: DB):
    digest = hasher.hash(data.password.get_secret_value())
    db.read_only = False
    with db.transaction():
        user = db.execute("""
            INSERT INTO users(email,display_name) VALUES (%s,%s)
            ON CONFLICT(email) DO NOTHING RETURNING id,email,display_name
        """, (data.email.lower(), data.display_name)).fetchone()
        if not user:
            raise HTTPException(409, "Email unavailable")
        db.execute("INSERT INTO credentials(user_id,password_hash) VALUES (%s,%s)",
                   (user["id"], digest))
    return {**user, "role": "student"}


def unauthorized():
    return HTTPException(401, "Authentication required or invalid",
                         headers={"WWW-Authenticate": "Bearer"})


@router.post("/login")
def login(data: Login, db: DB, response: Response) -> Token:
    row = db.execute("""
        SELECT user_id,password_hash,active FROM credentials
        JOIN users ON users.id=user_id WHERE email=%s
    """, (data.email.lower(),)).fetchone()
    valid = hasher.verify(data.password.get_secret_value(), row["password_hash"] if row else dummy)
    if not valid or not row or not row["active"]:
        raise unauthorized()
    now = datetime.now(timezone.utc)
    payload = dict(sub=str(row["user_id"]), iss=ISSUER, aud=AUDIENCE,
                   iat=now, exp=now+timedelta(seconds=TTL))
    response.headers["Cache-Control"] = "no-store"
    return Token(access_token=jwt.encode(payload, KEY, algorithm="HS256"))


def current(db: DB, token: Annotated[HTTPAuthorizationCredentials | None, Depends(bearer)]) -> Account:
    if not token:
        raise unauthorized()
    try:
        claims = jwt.decode(token.credentials, KEY, algorithms=["HS256"],
                            issuer=ISSUER, audience=AUDIENCE,
                            options={"require": ["sub","exp","iat","iss","aud"]})
        uid = int(claims["sub"])
    except (jwt.InvalidTokenError, ValueError, TypeError):
        raise unauthorized()
    row = db.execute("""
        SELECT u.id,u.email,u.display_name,u.is_admin,
        ARRAY(SELECT id FROM stores WHERE owner_id=u.id
              UNION SELECT store_id FROM store_managers WHERE user_id=u.id ORDER BY 1) store_ids
        FROM users u JOIN credentials c ON c.user_id=u.id WHERE u.id=%s AND c.active
    """, (uid,)).fetchone()
    if not row:
        raise unauthorized()
    role = "admin" if row["is_admin"] else "shopkeeper" if row["store_ids"] else "student"
    return Account(**row, role=role)


User = Annotated[Account, Depends(current)]


@router.get("/me")
def me(user: User) -> Account:
    return user


def admin(user: User):
    if user.role != "admin":
        raise HTTPException(403, "Administrator access required")


def manager(store_id: int, user: User):
    if user.role != "admin" and store_id not in user.store_ids:
        raise HTTPException(403, "Store access required")



