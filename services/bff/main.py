from __future__ import annotations

import asyncio
import logging
import sys
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from redis.asyncio import Redis

from db import create_pool
from otel import setup_otel
from ratelimit import SlidingWindowRateLimitMiddleware
from routers import admin_router, dining_router, reservations_router, rides_router, sse
from settings import get_settings
from slots import load_claim_script
from wait_consumer import consume_wait_times

if sys.platform == "win32":
    asyncio.set_event_loop_policy(asyncio.WindowsSelectorEventLoopPolicy())

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
log = logging.getLogger("parkpal.bff")


@asynccontextmanager
async def lifespan(app: FastAPI):
    settings = get_settings()
    app.state.settings = settings
    app.state.pool = await create_pool(settings)
    app.state.redis = Redis.from_url(
        settings.redis_url,
        decode_responses=True,
        max_connections=256,
    )
    await app.state.redis.ping()
    sha = await load_claim_script(app.state.redis)
    app.state.claim_sha = sha
    app.state.redis._claim_sha = sha  # used by claim_slot via getattr
    log.info(
        "bff up  db=%s redis=%s kafka=%s otlp=%s port=%s",
        settings.database_url.split("@")[-1],
        settings.redis_url.split("@")[-1],
        settings.kafka_bootstrap_servers,
        settings.otel_exporter_otlp_endpoint,
        settings.bff_port,
    )
    stop = asyncio.Event()
    consumer_task = asyncio.create_task(consume_wait_times(app.state.redis, settings, stop), name="wait-consumer")
    app.state.wait_stop = stop
    app.state.wait_task = consumer_task
    try:
        yield
    finally:
        stop.set()
        consumer_task.cancel()
        try:
            await consumer_task
        except asyncio.CancelledError:
            pass
        await app.state.redis.aclose()
        await app.state.pool.close()


def create_app() -> FastAPI:
    settings = get_settings()
    app = FastAPI(title="ParkPal BFF", version="0.1.0", lifespan=lifespan)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=["*"],
        allow_methods=["*"],
        allow_headers=["*"],
    )
    app.add_middleware(SlidingWindowRateLimitMiddleware, settings=settings)
    app.include_router(rides_router)
    app.include_router(reservations_router)
    app.include_router(dining_router)
    app.include_router(admin_router)
    from routers import guests
    from routers import auth
    app.include_router(auth.router)
    from routers import turnstile
    app.include_router(turnstile.router)
    app.include_router(guests.router)
    app.include_router(sse.router)

    @app.get("/health")
    async def health():
        db_ok = False
        redis_ok = False
        try:
            async with app.state.pool.acquire() as conn:
                await conn.fetchval("SELECT 1")
            db_ok = True
        except Exception:
            log.exception("health db")
        try:
            redis_ok = bool(await app.state.redis.ping())
        except Exception:
            log.exception("health redis")
        status = "ok" if db_ok and redis_ok else "degraded"
        return {
            "status": status,
            "postgres": db_ok,
            "redis": redis_ok,
            "service": settings.otel_service_name,
        }

    setup_otel(app, settings)
    return app


app = create_app()

from routers.concierge import router as concierge_router
app.include_router(concierge_router)

