import os, time, jwt
from passlib.context import CryptContext
from fastapi import HTTPException, Header

pwd = CryptContext(schemes=["pbkdf2_sha256"], deprecated="auto")
JWT_SECRET = os.getenv("JWT_SECRET", "dev_secret_change_me")
JWT_ALG = "HS256"
JWT_EXP = 60 * 60 * 6

USERS = {
    "analyst": {"hash": pwd.hash("analyst123"), "role": "analyst"},
    "viewer":  {"hash": pwd.hash("viewer123"),  "role": "viewer"},
}

def login(payload: dict):
    u, p = payload.get("username",""), payload.get("password","")
    user = USERS.get(u)
    if not user or not pwd.verify(p, user["hash"]):
        raise HTTPException(401, "Invalid username or password")
    now = int(time.time())
    token = jwt.encode(
        {"sub": u, "role": user["role"], "iat": now, "exp": now + JWT_EXP},
        JWT_SECRET, algorithm=JWT_ALG
    )
    return {"access_token": token, "token_type": "bearer", "role": user["role"]}

def require_user(authorization: str = Header(None)):
    if not authorization or not authorization.lower().startswith("bearer "):
        raise HTTPException(401, "Missing Bearer token")
    token = authorization.split(" ",1)[1].strip()
    try:
        return jwt.decode(token, JWT_SECRET, algorithms=[JWT_ALG])
    except Exception:
        raise HTTPException(401, "Invalid or expired token")

def require_analyst(authorization: str = Header(None)):
    c = require_user(authorization)
    if c.get("role") != "analyst":
        raise HTTPException(403, "Analyst role required")
    return c
