from __future__ import annotations

from pathlib import Path
from uuid import UUID

import asyncpg
from redis.asyncio import Redis

_LUA_PATH = Path(__file__).resolve().parent / "redis_lua" / "claim_slot.lua"
CLAIM_SLOT_LUA = _LUA_PATH.read_text(encoding="utf-8")


def remaining_key(slot_id: UUID | str) -> str:
    return f"slot:{slot_id}:remaining"


async def load_claim_script(redis: Redis) -> str:
    return await redis.script_load(CLAIM_SLOT_LUA)


async def claim_slot(
    redis: Redis,
    *,
    slot_id: UUID,
    n: int,
    capacity: int,
    booked: int,
    sha: str | None = None,
) -> int:
    """Atomically decrement remaining. Returns remaining after claim, or -1 if oversell."""
    key = remaining_key(slot_id)
    args = (key, n, capacity, booked)
    if sha:
        try:
            return int(await redis.evalsha(sha, 1, *args))
        except Exception as exc:  # NOSONAR — NOSCRIPT fallback
            if "NOSCRIPT" not in str(exc).upper():
                raise
    return int(await redis.eval(CLAIM_SLOT_LUA, 1, *args))


async def refund_slot(redis: Redis, *, slot_id: UUID, n: int) -> int:
    return int(await redis.incrby(remaining_key(slot_id), n))


async def fetch_slot(conn: asyncpg.Connection, slot_id: UUID) -> asyncpg.Record | None:
    return await conn.fetchrow(
        """
        SELECT id, ride_id, slot_start, slot_end, capacity, booked
          FROM ride_slots
         WHERE id = $1
        """,
        slot_id,
    )
