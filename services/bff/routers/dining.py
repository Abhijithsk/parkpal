from __future__ import annotations
from fastapi import Depends
from auth import require_ops

import secrets
import string
from datetime import datetime, timedelta, timezone
from typing import Literal
from uuid import UUID, uuid4

import asyncpg
from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from deps import PoolDep

router = APIRouter(tags=["dining"])

ALPHABET = string.ascii_uppercase + string.digits
ALLOWED_TRANSITIONS: dict[str, set[str]] = {
    "placed": {"preparing", "cancelled"},
    "preparing": {"ready", "cancelled"},
    "ready": {"picked_up", "cancelled"},
    "picked_up": set(),
    "cancelled": set(),
}


class OrderItemIn(BaseModel):
    menu_item_id: str
    quantity: int = Field(ge=1, le=20)


class CreateOrder(BaseModel):
    family_id: UUID
    restaurant_id: str = Field(pattern=r"^[a-z0-9]+(-[a-z0-9]+)*$")
    items: list[OrderItemIn] = Field(min_length=1)


class PatchOrderStatus(BaseModel):
    status: Literal["placed", "preparing", "ready", "picked_up", "cancelled"]


def _pickup_code() -> str:
    return "".join(secrets.choice(ALPHABET) for _ in range(4))


@router.get("/api/restaurants")
async def list_restaurants(pool: PoolDep):
    async with pool.acquire() as conn:
        restaurants = await conn.fetch(
            """
            SELECT id, name, zone, environment, prep_minutes, status, map_x, map_y
              FROM restaurants
             ORDER BY zone, name
            """
        )
        items = await conn.fetch(
            """
            SELECT id, restaurant_id, name, category, price_cents, available
              FROM menu_items
             ORDER BY restaurant_id, category, name
            """
        )
    by_rest: dict[str, list] = {}
    for item in items:
        by_rest.setdefault(item["restaurant_id"], []).append(
            {
                "id": item["id"],
                "name": item["name"],
                "category": item["category"],
                "price_cents": item["price_cents"],
                "available": item["available"],
            }
        )
    return [
        {
            "id": r["id"],
            "name": r["name"],
            "zone": r["zone"],
            "environment": r["environment"],
            "prep_minutes": r["prep_minutes"],
            "status": r["status"],
            "map_x": r["map_x"],
            "map_y": r["map_y"],
            "menu": by_rest.get(r["id"], []),
        }
        for r in restaurants
    ]


@router.post("/api/orders")
async def create_order(body: CreateOrder, pool: PoolDep):
    async with pool.acquire() as conn:
        rest = await conn.fetchrow(
            "SELECT id, status, prep_minutes FROM restaurants WHERE id = $1",
            body.restaurant_id,
        )
        if rest is None:
            raise HTTPException(status_code=404, detail={"error": "restaurant_not_found"})
        if rest["status"] != "open":
            raise HTTPException(status_code=409, detail={"error": "restaurant_closed"})

        merged: dict[str, int] = {}
        for item in body.items:
            merged[item.menu_item_id] = merged.get(item.menu_item_id, 0) + item.quantity
        wanted = list(merged)
        menu_rows = await conn.fetch(
            """
            SELECT id, restaurant_id, price_cents, available
              FROM menu_items
             WHERE id = ANY($1::text[])
            """,
            wanted,
        )
        menu = {r["id"]: r for r in menu_rows}
        total = 0
        lines: list[tuple[str, int, int]] = []
        for menu_item_id, quantity in merged.items():
            row = menu.get(menu_item_id)
            if row is None:
                raise HTTPException(status_code=422, detail={"error": "unknown_menu_item", "id": menu_item_id})
            if row["restaurant_id"] != body.restaurant_id:
                raise HTTPException(status_code=422, detail={"error": "menu_item_wrong_restaurant", "id": menu_item_id})
            if not row["available"]:
                raise HTTPException(status_code=409, detail={"error": "menu_item_unavailable", "id": menu_item_id})
            total += row["price_cents"] * quantity
            lines.append((menu_item_id, quantity, row["price_cents"]))

        order_id = uuid4()
        now = datetime.now(timezone.utc)
        eta = now + timedelta(minutes=int(rest["prep_minutes"]))

        last_exc: Exception | None = None
        for _ in range(8):
            code = _pickup_code()
            try:
                async with conn.transaction():
                    await conn.execute(
                        """
                        INSERT INTO food_orders
                          (id, family_id, restaurant_id, status, pickup_code, total_cents, placed_at, estimated_ready_at)
                        VALUES ($1, $2, $3, 'placed', $4, $5, $6, $7)
                        """,
                        order_id,
                        body.family_id,
                        body.restaurant_id,
                        code,
                        total,
                        now,
                        eta,
                    )
                    await conn.executemany(
                        """
                        INSERT INTO food_order_items (order_id, menu_item_id, quantity, unit_price_cents)
                        VALUES ($1, $2, $3, $4)
                        """,
                        [(order_id, mid, qty, price) for mid, qty, price in lines],
                    )
                last_exc = None
                break
            except asyncpg.UniqueViolationError as exc:
                last_exc = exc
                continue
        if last_exc is not None:
            raise HTTPException(status_code=503, detail={"error": "pickup_code_exhausted"})

    return {
        "id": str(order_id),
        "family_id": str(body.family_id),
        "restaurant_id": body.restaurant_id,
        "status": "placed",
        "pickup_code": code,
        "total_cents": total,
        "placed_at": now.isoformat(),
        "estimated_ready_at": eta.isoformat(),
        "items": [
            {"menu_item_id": mid, "quantity": qty, "unit_price_cents": price} for mid, qty, price in lines
        ],
    }


@router.patch("/api/orders/{order_id}/status", dependencies=[Depends(require_ops)])
async def patch_order_status(order_id: UUID, body: PatchOrderStatus, pool: PoolDep):
    async with pool.acquire() as conn:
        row = await conn.fetchrow(
            "SELECT id, status FROM food_orders WHERE id = $1",
            order_id,
        )
        if row is None:
            raise HTTPException(status_code=404, detail={"error": "order_not_found"})
        current = row["status"]
        if body.status == current:
            return {"id": str(order_id), "status": current}
        if body.status not in ALLOWED_TRANSITIONS.get(current, set()):
            raise HTTPException(
                status_code=409,
                detail={"error": "illegal_transition", "from": current, "to": body.status},
            )
        ready_at = datetime.now(timezone.utc) if body.status == "ready" else None
        picked_up_at = datetime.now(timezone.utc) if body.status == "picked_up" else None
        updated = await conn.fetchrow(
            """
            UPDATE food_orders
               SET status = $2::food_order_status,
                   ready_at = COALESCE($3, ready_at),
                   picked_up_at = COALESCE($4, picked_up_at)
             WHERE id = $1
         RETURNING id, status, pickup_code, ready_at, picked_up_at, updated_at
            """,
            order_id,
            body.status,
            ready_at,
            picked_up_at,
        )
    return {
        "id": str(updated["id"]),
        "status": updated["status"],
        "pickup_code": updated["pickup_code"],
        "ready_at": updated["ready_at"].isoformat() if updated["ready_at"] else None,
        "picked_up_at": updated["picked_up_at"].isoformat() if updated["picked_up_at"] else None,
        "updated_at": updated["updated_at"].isoformat(),
    }
