from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
import time
from typing import Any

from fastapi import Depends, HTTPException, Request

JWT_SECRET = os.getenv("JWT_SECRET", "parkpal-dev-secret-change-in-prod")
JWT_TTL_SECONDS = int(os.getenv("JWT_TTL_SECONDS", "86400"))
ENABLE_QUICK_LOGIN = os.getenv("ENABLE_QUICK_LOGIN", "true").lower() == "true"

DEFAULT_FAMILY_ID = "f0000000-0000-4000-8000-000000000001"


def _b64u(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _b64u_decode(s: str) -> bytes:
    pad = "=" * (-len(s) % 4)
    return base64.urlsafe_b64decode(s + pad)


def hash_password(password: str, salt: str = "parkpal-v1") -> str:
    dk = hashlib.pbkdf2_hmac("sha256", password.encode(), salt.encode(), 100_000)
    return f"{salt}${dk.hex()}"


def verify_password(password: str, stored: str) -> bool:
    salt, _ = stored.split("$", 1)
    return hmac.compare_digest(hash_password(password, salt), stored)


# Seeded demo accounts (real password hashes + roles)
USERS: dict[str, dict[str, Any]] = {
    "family@parkpal.app": {
        "email": "family@parkpal.app",
        "name": "Maya's Family",
        "role": "guest",
        "family_id": DEFAULT_FAMILY_ID,
        "password_hash": hash_password("parkpal123"),
    },
    "ops@parkpal.app": {
        "email": "ops@parkpal.app",
        "name": "Park Ops Control",
        "role": "ops",
        "family_id": DEFAULT_FAMILY_ID,
        "password_hash": hash_password("ops123"),
    },
}


def create_access_token(user: dict[str, Any]) -> str:
    header = _b64u(json.dumps({"alg": "HS256", "typ": "JWT"}, separators=(",", ":")).encode())
    payload = _b64u(
        json.dumps(
            {
                "sub": user["email"],
                "name": user["name"],
                "role": user["role"],
                "family_id": user["family_id"],
                "exp": int(time.time()) + JWT_TTL_SECONDS,
            },
            separators=(",", ":"),
        ).encode()
    )
    sig = _b64u(hmac.new(JWT_SECRET.encode(), f"{header}.{payload}".encode(), hashlib.sha256).digest())
    return f"{header}.{payload}.{sig}"


def decode_token(token: str) -> dict[str, Any]:
    try:
        header_b64, payload_b64, sig_b64 = token.split(".")
        expected = _b64u(
            hmac.new(JWT_SECRET.encode(), f"{header_b64}.{payload_b64}".encode(), hashlib.sha256).digest()
        )
        if not hmac.compare_digest(sig_b64, expected):
            raise ValueError("Invalid signature")
        payload = json.loads(_b64u_decode(payload_b64))
        if payload.get("exp", 0) < int(time.time()):
            raise ValueError("Token expired")
        return payload
    except Exception as exc:
        raise HTTPException(status_code=401, detail=f"Invalid or expired token: {exc}") from exc


def get_current_user(request: Request) -> dict[str, Any]:
    auth = request.headers.get("Authorization", "")
    if not auth.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Missing Bearer token")
    return decode_token(auth[7:].strip())


def require_ops(user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    if user.get("role") != "ops":
        raise HTTPException(status_code=403, detail="Park Ops role required")
    return user
