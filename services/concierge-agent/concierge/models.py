from __future__ import annotations

import re
from typing import Any

from pydantic import BaseModel, Field, field_validator


def _to_int(v: Any) -> int | None:
    """Accepts 105, 105.0, '105 cm'. Returns None when not parseable (guardrail fails closed)."""
    if v is None:
        return None
    if isinstance(v, bool):
        return None
    if isinstance(v, (int, float)):
        return int(v)
    m = re.search(r"\d+(?:\.\d+)?", str(v))
    return int(float(m.group())) if m else None


class Guest(BaseModel):
    id: str
    name: str
    height_cm: int | None = None
    family_id: str | None = None

    _h = field_validator("height_cm", mode="before")(lambda cls, v: _to_int(v))


class Ride(BaseModel):
    id: str
    name: str
    min_height_cm: int | None = None
    status: str = "unknown"
    wait_minutes: int | None = None
    is_indoor: bool = False

    _m = field_validator("min_height_cm", "wait_minutes", mode="before")(lambda cls, v: _to_int(v))

    @field_validator("status", mode="before")
    @classmethod
    def _status(cls, v: Any) -> str:
        return str(v or "unknown").lower()


class Claim(BaseModel):
    ride_id: str
    slot_id: str
    slot_start: str | None = None
    reservation_id: str | None = None


class ChatRequest(BaseModel):
    guest_id: str = Field(min_length=1, max_length=64)
    message: str = Field(min_length=1, max_length=1000)


class RebookRequest(BaseModel):
    guest_id: str = Field(min_length=1, max_length=64)
    affected_ride_id: str = Field(min_length=1, max_length=64)


class AgentResponse(BaseModel):
    reply: str
    guardrail_blocked: bool
    actions: list[dict[str, Any]]
    used_llm: bool
    guardrail_code: str | None = None
    outcome: dict[str, Any] | None = None
    published: dict[str, bool | None] = Field(default_factory=dict)
