from __future__ import annotations
from fastapi import Depends
from auth import require_ops

import json
from datetime import datetime, timezone

from fastapi import APIRouter

from deps import PoolDep, RedisDep

router = APIRouter(prefix="/admin/sim", tags=["admin"])

RAIN_WAIT_BUMP = 25


@router.post("/rain", dependencies=[Depends(require_ops)])
async def sim_rain(pool: PoolDep, redis: RedisDep):
    """Pause outdoor rides (weather_hold) — the 1-click rain-rebooking demo trigger."""
    async with pool.acquire() as conn:
        rows = await conn.fetch(
            """
            UPDATE rides
               SET status = 'weather_hold',
                   wait_minutes = LEAST(wait_minutes + $1, 600)
             WHERE environment = 'outdoor' AND status <> 'maintenance'
         RETURNING id, name, status, wait_minutes, environment
            """,
            RAIN_WAIT_BUMP,
        )
    ts = datetime.now(timezone.utc).isoformat()
    pipe = redis.pipeline(transaction=True)
    pipe.set("sim:weather", "rain")
    for r in rows:
        event = {
            "schema_version": 1,
            "event_id": "00000000-0000-4000-8000-00000000rain",
            "ts": ts,
            "ride_id": r["id"],
            "status": r["status"],
            "wait_minutes": r["wait_minutes"],
            "source": "operator",
        }
        pipe.set(f"wait:{r['id']}", json.dumps(event))
        pipe.hset(
            "waits:all",
            r["id"],
            json.dumps({"wait_minutes": r["wait_minutes"], "status": r["status"], "ts": ts}),
        )
    await pipe.execute()
    return {
        "weather": "rain",
        "held": [
            {"id": r["id"], "name": r["name"], "status": r["status"], "wait_minutes": r["wait_minutes"]}
            for r in rows
        ],
    }


@router.post("/reset", dependencies=[Depends(require_ops)])
async def sim_reset(pool: PoolDep, redis: RedisDep):
    async with pool.acquire() as conn:
        rows = await conn.fetch(
            """
            UPDATE rides
               SET status = 'open',
                   wait_minutes = GREATEST(wait_minutes - $1, 0)
             WHERE status = 'weather_hold'
         RETURNING id, name, status, wait_minutes, environment
            """,
            RAIN_WAIT_BUMP,
        )
    ts = datetime.now(timezone.utc).isoformat()
    pipe = redis.pipeline(transaction=True)
    pipe.delete("sim:weather")
    for r in rows:
        event = {
            "schema_version": 1,
            "event_id": "00000000-0000-4000-8000-00000000rst0",
            "ts": ts,
            "ride_id": r["id"],
            "status": r["status"],
            "wait_minutes": r["wait_minutes"],
            "source": "operator",
        }
        pipe.set(f"wait:{r['id']}", json.dumps(event))
        pipe.hset(
            "waits:all",
            r["id"],
            json.dumps({"wait_minutes": r["wait_minutes"], "status": r["status"], "ts": ts}),
        )
    await pipe.execute()
    return {
        "weather": "clear",
        "reopened": [
            {"id": r["id"], "name": r["name"], "status": r["status"], "wait_minutes": r["wait_minutes"]}
            for r in rows
        ],
    }
