from __future__ import annotations

from uuid import UUID
from fastapi import APIRouter, Depends
from pydantic import BaseModel

from auth import require_ops
from deps import PoolDep
from turnstile import verify_pass_token

router = APIRouter(prefix="/api/turnstile", tags=["turnstile"])


class VerifyRequest(BaseModel):
    pass_token: str


@router.post("/verify")
async def verify_turnstile_pass(
    body: VerifyRequest,
    pool: PoolDep,
    ops_user: dict = Depends(require_ops),
):
    try:
        claims = verify_pass_token(body.pass_token)
        reservation_id = UUID(claims["rid"])
    except Exception as exc:
        return {"decision": "DENIED", "reason": f"Invalid QR pass: {exc}"}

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

        row = await conn.fetchrow(
            """
            SELECT r.id, r.ride_id, r.status, r.rider_count,
                   rd.name AS ride_name, rd.status AS ride_status
              FROM reservations r
              JOIN rides rd ON rd.id = r.ride_id
             WHERE r.id = $1
            """,
            reservation_id,
        )
        if row is None:
            return {"decision": "DENIED", "reason": "Reservation not found in database"}

        if str(row["status"]) not in ("confirmed", "held"):
            return {
                "decision": "DENIED",
                "reason": f"Reservation status is '{row['status']}' (not active)",
                "reservation_id": str(row["id"]),
                "ride_name": row["ride_name"],
            }

        if str(row["ride_status"]) == "weather_hold":
            return {
                "decision": "DENIED",
                "reason": f"{row['ride_name']} is currently on weather hold",
                "reservation_id": str(row["id"]),
                "ride_name": row["ride_name"],
            }

        # Atomic single-use redemption guard (prevents replay & race conditions)
        redeemed = await conn.fetchrow(
            """
            INSERT INTO turnstile_redemptions (reservation_id, scanned_by)
            VALUES ($1, $2)
            ON CONFLICT (reservation_id) DO NOTHING
            RETURNING redeemed_at
            """,
            reservation_id,
            ops_user.get("sub", "ops"),
        )
        if redeemed is None:
            prev = await conn.fetchrow(
                "SELECT redeemed_at FROM turnstile_redemptions WHERE reservation_id = $1",
                reservation_id,
            )
            return {
                "decision": "DENIED",
                "reason": "Pass already redeemed (replay blocked)",
                "reservation_id": str(row["id"]),
                "ride_name": row["ride_name"],
                "redeemed_at": prev["redeemed_at"].isoformat() if prev else None,
            }

        return {
            "decision": "GRANTED",
            "reason": f"Welcome aboard {row['ride_name']} ({row['rider_count']} rider(s))",
            "reservation_id": str(row["id"]),
            "ride_name": row["ride_name"],
            "rider_count": row["rider_count"],
            "redeemed_at": redeemed["redeemed_at"].isoformat(),
        }
