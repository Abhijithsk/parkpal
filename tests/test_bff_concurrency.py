"""Prove 200 concurrent Virtual Pass claims never oversell, and HTTP 429 rate limiting.

Requires the Module 1 stack (Postgres :5433, Redis :6380) from `.env`.
"""

from __future__ import annotations

import asyncio
import os
import sys
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest
import pytest_asyncio
from httpx import ASGITransport, AsyncClient

REPO_ROOT = Path(__file__).resolve().parents[1]
BFF_ROOT = REPO_ROOT / "services" / "bff"
sys.path.insert(0, str(BFF_ROOT))

os.environ.setdefault("KAFKA_ENABLED", "false")
os.environ["RATE_LIMIT_IP"] = "10000"
os.environ["RATE_LIMIT_DEVICE"] = "10000"
os.environ["RATE_LIMIT_TICKET"] = "10000"

from dotenv import load_dotenv  # noqa: E402

load_dotenv(REPO_ROOT / ".env", override=False)

from settings import get_settings  # noqa: E402

get_settings.cache_clear()

from main import app  # noqa: E402

FAMILY_ID = "f0000000-0000-4000-8000-000000000001"
RIDE_ID = "thunder-run"
SLOT_CAPACITY = 25
CONCURRENT = 200


@pytest_asyncio.fixture
async def client():
    async with app.router.lifespan_context(app):
        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://test") as ac:
            yield ac


async def _insert_slot(pool, capacity: int) -> uuid.UUID:
    start = datetime.now(timezone.utc).replace(microsecond=0) + timedelta(days=120)
    end = start + timedelta(minutes=15)
    async with pool.acquire() as conn:
        slot_id = await conn.fetchval(
            """
            INSERT INTO ride_slots (ride_id, slot_start, slot_end, capacity, booked)
            VALUES ($1, $2, $3, $4, 0)
            RETURNING id
            """,
            RIDE_ID,
            start,
            end,
            capacity,
        )
    return slot_id


async def _cleanup_slot(pool, redis, slot_id: uuid.UUID) -> None:
    async with pool.acquire() as conn:
        await conn.execute(
            """
            UPDATE reservations SET status = 'cancelled'
             WHERE slot_id = $1 AND status IN ('held', 'confirmed')
            """,
            slot_id,
        )
        await conn.execute("DELETE FROM reservations WHERE slot_id = $1", slot_id)
        await conn.execute("DELETE FROM ride_slots WHERE id = $1", slot_id)
    await redis.delete(f"slot:{slot_id}:remaining")


@pytest.mark.asyncio
async def test_200_concurrent_claims_never_oversell(client: AsyncClient):
    pool = app.state.pool
    redis = app.state.redis
    slot_id = await _insert_slot(pool, SLOT_CAPACITY)
    try:
        async def claim(i: int):
            return await client.post(
                "/api/reservations",
                headers={"Idempotency-Key": f"conc-{uuid.uuid4()}", "X-Device-Id": "rush-gate-a"},
                json={
                    "family_id": FAMILY_ID,
                    "ride_id": RIDE_ID,
                    "slot_id": str(slot_id),
                    "rider_count": 1,
                    "guests": [],
                },
            )

        responses = await asyncio.gather(*[claim(i) for i in range(CONCURRENT)])
        statuses = [r.status_code for r in responses]
        created = [r for r in responses if r.status_code == 201]
        full = [r for r in responses if r.status_code == 409]
        other = [r for r in responses if r.status_code not in (201, 409)]

        assert not other, f"unexpected statuses: {[(r.status_code, r.text) for r in other[:5]]}"
        assert len(created) == SLOT_CAPACITY
        assert len(full) == CONCURRENT - SLOT_CAPACITY
        assert 429 not in statuses

        async with pool.acquire() as conn:
            booked = await conn.fetchval("SELECT booked FROM ride_slots WHERE id = $1", slot_id)
            confirmed = await conn.fetchval(
                """
                SELECT COALESCE(SUM(rider_count), 0)
                  FROM reservations
                 WHERE slot_id = $1 AND status IN ('held', 'confirmed')
                """,
                slot_id,
            )
        remaining = int(await redis.get(f"slot:{slot_id}:remaining") or 0)
        assert booked == SLOT_CAPACITY
        assert confirmed == SLOT_CAPACITY
        assert remaining == 0
        assert booked <= SLOT_CAPACITY
    finally:
        await _cleanup_slot(pool, redis, slot_id)


@pytest.mark.asyncio
async def test_rate_limit_returns_429_with_retry_after(client: AsyncClient):
    settings = app.state.settings
    previous = settings.rate_limit_ip
    settings.rate_limit_ip = 8
    route_key = "rl:ip:testclient:GET:/api/rides"
    try:
        await app.state.redis.delete(route_key)
        # httpx ASGI client uses host "test" / client "testclient"
        codes = []
        retry_after = None
        for _ in range(20):
            r = await client.get("/api/rides", headers={"X-Forwarded-For": "203.0.113.77"})
            codes.append(r.status_code)
            if r.status_code == 429:
                retry_after = r.headers.get("Retry-After")
                body = r.json()
                assert body["error"] == "rate_limited"
                assert body["scope"] == "ip"
                break
        assert 429 in codes, f"expected HTTP 429, got {codes}"
        assert retry_after is not None and int(retry_after) >= 1
    finally:
        settings.rate_limit_ip = previous
        await app.state.redis.delete("rl:ip:203.0.113.77:GET:/api/rides")
        await app.state.redis.delete(route_key)
