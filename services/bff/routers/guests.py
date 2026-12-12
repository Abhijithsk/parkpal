from __future__ import annotations

import uuid
import asyncpg
from fastapi import APIRouter, HTTPException, Query, Request
from pydantic import BaseModel, Field

router = APIRouter(prefix="/api/guests", tags=["guests"])

DEFAULT_FAMILY_ID = "f0000000-0000-4000-8000-000000000001"


def _get_pool(request: Request) -> asyncpg.Pool:
    for val in request.app.state._state.values():
        if isinstance(val, asyncpg.Pool):
            return val
    raise HTTPException(status_code=500, detail="Database pool not initialized")


class GuestCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=60)
    height_cm: int = Field(..., ge=50, le=230)
    is_child: bool = False
    family_id: str = DEFAULT_FAMILY_ID


@router.get("")
async def list_guests(request: Request, family_id: str = Query(default=DEFAULT_FAMILY_ID)):
    pool = _get_pool(request)
    rows = await pool.fetch(
        """
        SELECT id::text, family_id::text, name, height_cm, is_child
        FROM guests
        WHERE family_id = $1::uuid
        ORDER BY created_at ASC, name ASC
        """,
        family_id,
    )
    return [dict(r) for r in rows]


@router.post("", status_code=201)
async def create_guest(body: GuestCreate, request: Request):
    pool = _get_pool(request)
    gid = str(uuid.uuid4())
    row = await pool.fetchrow(
        """
        INSERT INTO guests (id, family_id, name, height_cm, is_child)
        VALUES ($1::uuid, $2::uuid, $3, $4, $5)
        RETURNING id::text, family_id::text, name, height_cm, is_child
        """,
        gid,
        body.family_id,
        body.name.strip(),
        body.height_cm,
        body.is_child,
    )
    return dict(row)
