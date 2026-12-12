from __future__ import annotations

import json

from fastapi import APIRouter, HTTPException
from redis.asyncio import Redis

from deps import PoolDep, RedisDep

router = APIRouter(prefix="/api/rides", tags=["rides"])


async def _waits_map(redis: Redis) -> dict[str, dict]:
    raw = await redis.hgetall("waits:all")
    out: dict[str, dict] = {}
    for ride_id, payload in raw.items():
        try:
            out[ride_id] = json.loads(payload)
        except (TypeError, json.JSONDecodeError):
            continue
    return out


def _merge_ride(row, live: dict | None) -> dict:
    wait = row["wait_minutes"]
    status = row["status"]
    if live:
        if live.get("wait_minutes") is not None:
            wait = live["wait_minutes"]
        if live.get("status"):
            status = live["status"]
    return {
        "id": row["id"],
        "name": row["name"],
        "zone": row["zone"],
        "environment": row["environment"],
        "min_height_cm": row["min_height_cm"],
        "thrill_level": row["thrill_level"],
        "status": status,
        "wait_minutes": wait,
        "capacity_per_hour": row["capacity_per_hour"],
        "map_x": row["map_x"],
        "map_y": row["map_y"],
        "live_ts": live.get("ts") if live else None,
        "queue_length": live.get("queue_length") if live else None,
    }


@router.get("")
async def list_rides(pool: PoolDep, redis: RedisDep):
    live = await _waits_map(redis)
    async with pool.acquire() as conn:
        rows = await conn.fetch(
            """
            SELECT id, name, zone, environment, min_height_cm, thrill_level,
                   status, wait_minutes, capacity_per_hour, map_x, map_y
              FROM rides
             ORDER BY zone, name
            """
        )
    return [_merge_ride(r, live.get(r["id"])) for r in rows]


@router.get("/{slug}")
async def get_ride(slug: str, pool: PoolDep, redis: RedisDep):
    async with pool.acquire() as conn:
        row = await conn.fetchrow(
            """
            SELECT id, name, zone, environment, min_height_cm, thrill_level,
                   status, wait_minutes, capacity_per_hour, map_x, map_y
              FROM rides
             WHERE id = $1
            """,
            slug,
        )
        if row is None:
            raise HTTPException(status_code=404, detail={"error": "ride_not_found", "slug": slug})
        slots = await conn.fetch(
            """
            SELECT id, slot_start, slot_end, capacity, booked
              FROM ride_slots
             WHERE ride_id = $1 AND slot_start >= now() AND slot_start < now() + interval '4 hours'
             ORDER BY slot_start
             LIMIT 24
            """,
            slug,
        )
    raw = await redis.get(f"wait:{slug}")
    live = None
    if raw:
        try:
            event = json.loads(raw)
            live = {
                "wait_minutes": event.get("wait_minutes"),
                "status": event.get("status"),
                "ts": event.get("ts"),
                "queue_length": event.get("queue_length"),
            }
        except json.JSONDecodeError:
            live = None
    payload = _merge_ride(row, live)
    payload["slots"] = [
        {
            "id": str(s["id"]),
            "slot_start": s["slot_start"].isoformat(),
            "slot_end": s["slot_end"].isoformat(),
            "capacity": s["capacity"],
            "booked": s["booked"],
            "remaining": s["capacity"] - s["booked"],
        }
        for s in slots
    ]
    return payload
