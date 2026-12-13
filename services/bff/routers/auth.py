from __future__ import annotations

from typing import Literal
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel

from auth import (
    ENABLE_QUICK_LOGIN,
    USERS,
    create_access_token,
    get_current_user,
    verify_password,
)

router = APIRouter(prefix="/api/auth", tags=["auth"])


class LoginRequest(BaseModel):
    email: str
    password: str


class QuickLoginRequest(BaseModel):
    role: Literal["guest", "ops"]


def _public_user(u: dict) -> dict:
    return {
        "email": u["email"],
        "name": u["name"],
        "role": u["role"],
        "family_id": u["family_id"],
    }


@router.post("/login")
async def login(body: LoginRequest):
    user = USERS.get(body.email.strip().lower())
    if not user or not verify_password(body.password, user["password_hash"]):
        raise HTTPException(status_code=401, detail="Invalid email or password")
    return {"access_token": create_access_token(user), "token_type": "bearer", "user": _public_user(user)}


@router.post("/quick-login")
async def quick_login(body: QuickLoginRequest):
    if not ENABLE_QUICK_LOGIN:
        raise HTTPException(status_code=403, detail="Quick login is disabled")
    email = "ops@parkpal.app" if body.role == "ops" else "family@parkpal.app"
    user = USERS[email]
    return {"access_token": create_access_token(user), "token_type": "bearer", "user": _public_user(user)}


@router.get("/me")
async def me(user: dict = Depends(get_current_user)):
    return user
