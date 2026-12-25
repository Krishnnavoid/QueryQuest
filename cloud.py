"""Render-only entry point. The ordinary desktop app still runs main:app."""
import os
import secrets
from urllib.parse import parse_qs, urlsplit
from starlette.middleware.sessions import SessionMiddleware
from starlette.responses import HTMLResponse, JSONResponse, RedirectResponse

def validate():
    for key in ("JWT_SECRET","PILOT_CODE"):
        if len(os.environ.get(key,'')) < 24:
            raise RuntimeError("Missing or short "+key)
    if len(os.environ["JWT_SECRET"])<32:
        raise RuntimeError("JWT_SECRET needs 32+ characters")
    if not os.environ.get("DATABASE_URL","").startswith(("postgresql://","postgres://")):
        raise RuntimeError("Set DATABASE_URL")
    if parse_qs(urlsplit(os.environ["DATABASE_URL"]).query).get("sslmode") not in (["require"],["verify-full"]):
        raise RuntimeError("Use the direct Neon TLS URL")
    if not os.environ.get("MONGODB_URI","").startswith("mongodb+srv://"):
        raise RuntimeError("Use Atlas SRV")
    if not os.environ.get("REDIS_URL","").startswith("rediss://"):
        raise RuntimeError("Use the Redis TLS URL")

validate()
os.environ.update(QUERYQUEST_CLOUD="1",PG_POOL="1")
from main import app

FORM="""<!doctype html><html lang="en"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>QueryQuest | Private pilot</title><style>
body{font:17px system-ui;background:#f4f8f2;color:#114638;margin:12vh auto;max-width:360px;padding:22px}
form{background:white;border-radius:22px;padding:24px}input,button{display:block;font:inherit;padding:12px;border:1px solid #cedecc;border-radius:10px;margin:12px 0;width:100%;box-sizing:border-box}button{background:#10664e;color:white}</style>
<form method="post" action="/enter"><strong>QueryQuest</strong><h1>Campus pilot</h1>
<label>Private access code<input type="password" name="code" maxlength="256" required></label>
<button>Open campus menu</button><small>Practice orders only. No real payments.</small></form></html>"""


@app.middleware("http")
async def gate(request,call_next):
    if request.url.path=="/live":
        return JSONResponse({"status":"running"})
    if request.url.path=="/enter" and request.method=="POST":
        data=bytearray()
        async for part in request.stream():
            data.extend(part)
            if len(data)>2048:
                return HTMLResponse("Too large",413)
        value=parse_qs(data.decode(errors="replace")).get("code",[""])[0]
        if secrets.compare_digest(value.encode(),os.environ["PILOT_CODE"].encode()):
            request.session["pilot"]=True
            return RedirectResponse("/",303)
        return HTMLResponse(FORM.replace("Private access code","Incorrect code. Try again."),403)
    if not request.session.get("pilot"):
        if request.url.path in ("/","/shop"):
            return HTMLResponse(FORM,headers={"Cache-Control":"no-store"})
        return JSONResponse({"detail":"Open the private pilot first."},401)
    response=await call_next(request)
    response.headers["X-Content-Type-Options"]="nosniff"
    response.headers["X-Frame-Options"]="DENY"
    response.headers["Referrer-Policy"]="no-referrer"
    if not request.url.path.startswith("/assets/"):
        response.headers["Cache-Control"]="no-store"
    return response


app.add_middleware(SessionMiddleware,secret_key=os.environ["PILOT_CODE"],https_only=True,
                   session_cookie="__Host-queryquest",same_site="lax",max_age=43200)

