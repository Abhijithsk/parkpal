"""BFF proxy to the Concierge Agent (default http://127.0.0.1:8001)."""
from __future__ import annotations

import os

import httpx
from fastapi import APIRouter
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

router = APIRouter(prefix="/api/concierge", tags=["concierge"])

CONCIERGE_URL = os.environ.get("CONCIERGE_URL", "http://127.0.0.1:8001").rstrip("/")
_client: httpx.AsyncClient | None = None


class ChatIn(BaseModel):
    guest_id: str = Field(min_length=1, max_length=64)
    message: str = Field(min_length=1, max_length=1000)


class RebookIn(BaseModel):
    guest_id: str = Field(min_length=1, max_length=64)
    affected_ride_id: str = Field(min_length=1, max_length=64)


def _http() -> httpx.AsyncClient:
    global _client
    if _client is None:
        _client = httpx.AsyncClient(timeout=httpx.Timeout(35.0, connect=3.0))
    return _client


async def _forward(path: str, payload: dict) -> JSONResponse:
    try:
        r = await _http().post(f"{CONCIERGE_URL}{path}", json=payload)
    except httpx.ConnectError:
        return JSONResponse({"detail": "concierge-agent unavailable"}, status_code=503)
    except httpx.TimeoutException:
        return JSONResponse({"detail": "concierge-agent timed out"}, status_code=504)
    try:
        body = r.json()
    except ValueError:
        body = {"detail": "invalid response from concierge-agent"}
        return JSONResponse(body, status_code=502)
    return JSONResponse(body, status_code=r.status_code)


@router.post("/chat")
async def chat(body: ChatIn) -> JSONResponse:
    return await _forward("/chat", body.model_dump())


@router.post("/rebook-weather")
async def rebook_weather(body: RebookIn) -> JSONResponse:
    return await _forward("/rebook-weather", body.model_dump())
