from __future__ import annotations

import asyncpg

from settings import Settings, asyncpg_dsn


async def create_pool(settings: Settings) -> asyncpg.Pool:
    return await asyncpg.create_pool(
        dsn=asyncpg_dsn(settings.database_url),
        min_size=settings.db_pool_min_size,
        max_size=settings.db_pool_max_size,
        command_timeout=15,
        statement_cache_size=0,
    )
