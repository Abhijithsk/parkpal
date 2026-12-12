from __future__ import annotations

import asyncio
import json
import logging
import random
import sys
import uuid
from datetime import datetime, timezone
from pathlib import Path

from aiokafka import AIOKafkaProducer
from dotenv import load_dotenv
from pydantic_settings import BaseSettings, SettingsConfigDict
from redis.asyncio import Redis

if sys.platform == "win32":
    asyncio.set_event_loop_policy(asyncio.WindowsSelectorEventLoopPolicy())

_REPO_ROOT = Path(__file__).resolve().parents[2]
load_dotenv(_REPO_ROOT / ".env", override=False)

log = logging.getLogger("parkpal.ride-sim")
logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")

RIDES = [
    # id, zone, environment, base wait
    ("thunder-run", "Frontier Ridge", "outdoor", 45),
    ("space-dome", "Galaxy Quarter", "indoor", 20),
    ("splash-canyon", "Frontier Ridge", "outdoor", 35),
    ("cosmic-carousel", "Galaxy Quarter", "indoor", 10),
    ("haunted-hollow", "Spooky Lane", "indoor", 25),
    ("sky-swing", "Frontier Ridge", "outdoor", 30),
    ("mirror-maze", "Spooky Lane", "indoor", 5),
    ("galaxy-railway", "Galaxy Quarter", "outdoor", 15),
]

ZONES = [
    ("frontier-ridge", 2500),
    ("galaxy-quarter", 2200),
    ("spooky-lane", 1400),
]


class Settings(BaseSettings):
    model_config = SettingsConfigDict(extra="ignore")
    kafka_bootstrap_servers: str = "localhost:19092"
    redis_url: str = "redis://:redis_dev_pw@localhost:6380/0"
    kafka_wait_topic: str = "ride.wait.v1"
    kafka_footfall_topic: str = "crowd.footfall.v1"
    tick_seconds: float = 5.0


def utcnow() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


async def publish_forever(settings: Settings) -> None:
    waits = {ride_id: base for ride_id, _z, _e, base in RIDES}
    producer = AIOKafkaProducer(
        bootstrap_servers=settings.kafka_bootstrap_servers.split(","),
        acks="all",
    )
    redis = Redis.from_url(settings.redis_url, decode_responses=True)
    await producer.start()
    log.info("ride-sim producing to %s", settings.kafka_bootstrap_servers)
    try:
        while True:
            weather = await redis.get("sim:weather")
            raining = weather == "rain"
            ts = utcnow()
            for ride_id, _zone, env, base in RIDES:
                delta = random.randint(-3, 4)
                waits[ride_id] = max(0, min(600, waits[ride_id] + delta))
                status = "weather_hold" if raining and env == "outdoor" else "open"
                wait = 0 if status == "weather_hold" else waits[ride_id]
                event = {
                    "schema_version": 1,
                    "event_id": str(uuid.uuid4()),
                    "ts": ts,
                    "ride_id": ride_id,
                    "status": status,
                    "wait_minutes": wait,
                    "queue_length": wait * random.randint(6, 10),
                    "source": "ride-sim",
                }
                await producer.send_and_wait(
                    settings.kafka_wait_topic,
                    json.dumps(event).encode("utf-8"),
                    key=ride_id.encode("utf-8"),
                )
            for zone_id, cap in ZONES:
                count = int(cap * random.uniform(0.35, 0.9))
                if raining and zone_id == "frontier-ridge":
                    count = int(count * 0.6)
                footfall = {
                    "schema_version": 1,
                    "event_id": str(uuid.uuid4()),
                    "ts": ts,
                    "zone_id": zone_id,
                    "count": count,
                    "density": round(min(1.0, count / cap), 4),
                    "window_seconds": int(settings.tick_seconds) or 5,
                }
                await producer.send_and_wait(
                    settings.kafka_footfall_topic,
                    json.dumps(footfall).encode("utf-8"),
                    key=zone_id.encode("utf-8"),
                )
            log.info("tick weather=%s waits=%s", weather or "clear", waits)
            await asyncio.sleep(settings.tick_seconds)
    finally:
        await producer.stop()
        await redis.aclose()


def main() -> None:
    settings = Settings()
    asyncio.run(publish_forever(settings))


if __name__ == "__main__":
    main()
