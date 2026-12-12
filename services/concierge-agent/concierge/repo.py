"""Postgres read access. All schema assumptions live in the two SQL constants below."""
from __future__ import annotations

import asyncio

from .models import Guest, Ride

# ASSUMPTION: adjust column names to infra/postgres/init.sql if they differ.
GUEST_SQL = """
SELECT id::text AS id, name, height_cm, family_id::text AS family_id
FROM guests
WHERE id::text = $1 OR lower(name) = lower($1)
LIMIT 1
"""
RIDES_SQL = """
SELECT id::text AS id, name, min_height_cm, status, wait_minutes, (lower(environment::text) = 'indoor') AS is_indoor
FROM rides
ORDER BY name
"""


class GuestNotFound(Exception):
    pass


class PgRepo:
    def __init__(self, dsn: str):
        self._dsn = dsn
        self._pool = None
        self._lock = asyncio.Lock()

    async def _get_pool(self):
        if self._pool is None:
            async with self._lock:
                if self._pool is None:
                    import asyncpg

                    self._pool = await asyncpg.create_pool(self._dsn, min_size=1, max_size=4, timeout=5, command_timeout=5)
        return self._pool

    async def get_guest(self, guest_id: str) -> Guest:
        pool = await self._get_pool()
        row = await pool.fetchrow(GUEST_SQL, guest_id)
        if row is None:
            raise GuestNotFound(guest_id)
        return Guest(**dict(row))

    async def list_rides(self) -> list[Ride]:
        pool = await self._get_pool()
        return [Ride(**dict(r)) for r in await pool.fetch(RIDES_SQL)]

    async def close(self) -> None:
        if self._pool is not None:
            await self._pool.close()


