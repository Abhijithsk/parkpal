from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
from typing import Any

TURNSTILE_SECRET = os.getenv("TURNSTILE_SECRET", os.getenv("JWT_SECRET", "parkpal-turnstile-secret-change-in-prod"))


def _b64u(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _b64u_decode(s: str) -> bytes:
    pad = "=" * (-len(s) % 4)
    return base64.urlsafe_b64decode(s + pad)


def sign_pass_token(reservation_id: str, ride_id: str, family_id: str) -> str:
    body = _b64u(
        json.dumps(
            {"rid": str(reservation_id), "ride": ride_id, "fam": str(family_id)},
            separators=(",", ":"),
        ).encode()
    )
    sig = _b64u(hmac.new(TURNSTILE_SECRET.encode(), body.encode(), hashlib.sha256).digest())
    return f"PP1.{body}.{sig}"


def verify_pass_token(token: str) -> dict[str, Any]:
    parts = token.strip().split(".")
    if len(parts) != 3 or parts[0] != "PP1":
        raise ValueError("Malformed pass token")
    _, body, sig = parts
    expected = _b64u(hmac.new(TURNSTILE_SECRET.encode(), body.encode(), hashlib.sha256).digest())
    if not hmac.compare_digest(sig, expected):
        raise ValueError("Invalid cryptographic signature")
    return json.loads(_b64u_decode(body))
