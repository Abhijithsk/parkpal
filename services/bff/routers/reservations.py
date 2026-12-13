from __future__ import annotations

import asyncio
import json
from typing import Literal
from uuid import UUID, uuid4

import asyncpg
from fastapi import APIRouter, Header, HTTPException, Response
from pydantic import BaseModel, Field
from redis.asyncio import Redis

from deps import PoolDep, RedisDep, SettingsDep
from slots import claim_slot, fetch_slot, refund_slot
from turnstile import sign_pass_token

router = APIRouter(prefix="/api/reservations", tags=["virtual-pass"])

_ACTIVE = ("held", "confirmed")


class GuestIn(BaseModel):
    guest_id: UUID
    role: Literal["rider", "non_rider"] = "rider"


class CreateReservation(BaseModel):
    family_id: UUID
    ride_id: str = Field(pattern=r"^[a-z0-9]+(-[a-z0-9]+)*$")
    slot_id: UUID
    rider_count: int = Field(ge=1, le=10)
    guests: list[GuestIn] = Field(default_factory=list)


def _pg_http(exc: asyncpg.PostgresError) -> HTTPException:
    msg = str(exc)
    if "slot_full" in msg:
        return HTTPException(status_code=409, detail={"error": "slot_full", "message": msg})
    if "height_safety_violation" in msg:
        return HTTPException(status_code=422, detail={"error": "height_safety_violation", "message": msg})
    if "guest_family_mismatch" in msg:
        return HTTPException(status_code=422, detail={"error": "guest_family_mismatch", "message": msg})
    return HTTPException(status_code=400, detail={"error": "constraint_violation", "message": msg})


async def _idempotent_get(redis: Redis, key: str) -> dict | None:
    raw = await redis.get(f"idemp:{key}")
    if not raw:
        return None
    try:
        return json.loads(raw)
    except json.JSONDecodeError:
        return None


async def _idempotent_set(redis: Redis, key: str, payload: dict, ttl: int) -> None:
    await redis.set(f"idemp:{key}", json.dumps(payload), ex=ttl)


@router.post("")
async def create_reservation(
    body: CreateReservation,
    pool: PoolDep,
    redis: RedisDep,
    settings: SettingsDep,
    response: Response,
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
):
    if not idempotency_key or not (8 <= len(idempotency_key.strip()) <= 128):
        raise HTTPException(
            status_code=400,
            detail={"error": "idempotency_key_required", "message": "Header Idempotency-Key (8-128 chars) is required."},
        )
    key = idempotency_key.strip()

    cached = await _idempotent_get(redis, key)
    if cached:
        response.headers["Idempotent-Replay"] = "true"
        return cached["body"]

    lock_ok = await redis.set(f"idemp:lock:{key}", "1", nx=True, ex=30)
    if not lock_ok:
        for _ in range(20):
            cached = await _idempotent_get(redis, key)
            if cached:
                response.headers["Idempotent-Replay"] = "true"
                return cached["body"]
            await asyncio.sleep(0.05)
        raise HTTPException(status_code=409, detail={"error": "idempotency_in_progress"})

    riders = [g for g in body.guests if g.role == "rider"]
    if body.guests and len(riders) != body.rider_count:
        await redis.delete(f"idemp:lock:{key}")
        raise HTTPException(
            status_code=422,
            detail={"error": "rider_count_mismatch", "message": "rider_count must equal the number of guests with role=rider."},
        )

    claimed = False
    reservation_id = uuid4()
    try:
        async with pool.acquire() as conn:
            slot = await fetch_slot(conn, body.slot_id)
            if slot is None:
                raise HTTPException(status_code=404, detail={"error": "slot_not_found"})
            if slot["ride_id"] != body.ride_id:
                raise HTTPException(status_code=422, detail={"error": "slot_ride_mismatch"})

            remaining = await claim_slot(
                redis,
                slot_id=body.slot_id,
                n=body.rider_count,
                capacity=slot["capacity"],
                booked=slot["booked"],
                sha=getattr(redis, "_claim_sha", None),
            )
            if remaining < 0:
                raise HTTPException(
                    status_code=409,
                    detail={"error": "slot_full", "slot_id": str(body.slot_id), "rider_count": body.rider_count},
                )
            claimed = True

            try:
                async with conn.transaction():
                    await conn.execute(
                        """
                        INSERT INTO reservations (id, family_id, ride_id, slot_id, status, rider_count)
                        VALUES ($1, $2, $3, $4, 'confirmed', $5)
                        """,
                        reservation_id,
                        body.family_id,
                        body.ride_id,
                        body.slot_id,
                        body.rider_count,
                    )
                    for guest in body.guests:
                        await conn.execute(
                            """
                            INSERT INTO reservation_guests (reservation_id, guest_id, role)
                            VALUES ($1, $2, $3::guest_ride_role)
                            """,
                            reservation_id,
                            guest.guest_id,
                            guest.role,
                        )
                    row = await conn.fetchrow(
                        """
                        SELECT r.id, r.family_id, r.ride_id, r.slot_id, r.status, r.rider_count,
                               r.created_at, s.slot_start, s.slot_end, s.capacity, s.booked
                          FROM reservations r
                          JOIN ride_slots s ON s.id = r.slot_id
                         WHERE r.id = $1
                        """,
                        reservation_id,
                    )
            except asyncpg.ForeignKeyViolationError as exc:
                raise HTTPException(status_code=422, detail={"error": "foreign_key", "message": str(exc)}) from exc
            except asyncpg.PostgresError as exc:
                raise _pg_http(exc) from exc
    except HTTPException:
        if claimed:
            await refund_slot(redis, slot_id=body.slot_id, n=body.rider_count)
        raise
    except Exception:
        if claimed:
            await refund_slot(redis, slot_id=body.slot_id, n=body.rider_count)
        raise

    payload = {
        "id": str(row["id"]),
        "family_id": str(row["family_id"]),
        "ride_id": row["ride_id"],
        "slot_id": str(row["slot_id"]),
        "status": row["status"],
        "rider_count": row["rider_count"],
        "slot_start": row["slot_start"].isoformat(),
        "slot_end": row["slot_end"].isoformat(),
        "slot_booked": row["booked"],
        "slot_capacity": row["capacity"],
        "created_at": row["created_at"].isoformat(),
        "pass_token": sign_pass_token(str(row["id"]), row["ride_id"], str(row["family_id"])),
    }
    await _idempotent_set(
        redis,
        key,
        {"status_code": 200, "body": payload},
        settings.idempotency_ttl_seconds,
    )
    response.status_code = 201
    return payload


@router.get("")
async def list_reservations(pool: PoolDep, family_id: UUID | None = None):
    async with pool.acquire() as conn:
        await conn.execute(
            """
            CREATE TABLE IF NOT EXISTS turnstile_redemptions (
                reservation_id UUID PRIMARY KEY,
                redeemed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
                scanned_by TEXT NOT NULL
            )
            """
        )
        if family_id:
            rows = await conn.fetch(
                """
                SELECT r.id, r.family_id, r.ride_id, rd.name AS ride_name, r.slot_id,
                       r.status, r.rider_count, r.created_at, s.slot_start, s.slot_end,
                       tr.redeemed_at
                  FROM reservations r
                  JOIN rides rd ON rd.id = r.ride_id
                  JOIN ride_slots s ON s.id = r.slot_id
                  LEFT JOIN turnstile_redemptions tr ON tr.reservation_id = r.id
                 WHERE r.family_id = $1
                 ORDER BY r.created_at DESC
                 LIMIT 25
                """,
                family_id,
            )
        else:
            rows = await conn.fetch(
                """
                SELECT r.id, r.family_id, r.ride_id, rd.name AS ride_name, r.slot_id,
                       r.status, r.rider_count, r.created_at, s.slot_start, s.slot_end,
                       tr.redeemed_at
                  FROM reservations r
                  JOIN rides rd ON rd.id = r.ride_id
                  JOIN ride_slots s ON s.id = r.slot_id
                  LEFT JOIN turnstile_redemptions tr ON tr.reservation_id = r.id
                 ORDER BY r.created_at DESC
                 LIMIT 25
                """
            )
        return [
            {
                "id": str(row["id"]),
                "family_id": str(row["family_id"]),
                "ride_id": row["ride_id"],
                "ride_name": row["ride_name"],
                "slot_id": str(row["slot_id"]),
                "status": "redeemed" if row["redeemed_at"] else str(row["status"]),
                "rider_count": row["rider_count"],
                "slot_start": row["slot_start"].isoformat(),
                "slot_end": row["slot_end"].isoformat(),
                "created_at": row["created_at"].isoformat(),
                "redeemed_at": row["redeemed_at"].isoformat() if row["redeemed_at"] else None,
                "pass_token": sign_pass_token(str(row["id"]), row["ride_id"], str(row["family_id"])),
            }
            for row in rows
        ]
