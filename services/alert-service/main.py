import asyncio
import json
import logging
import os
from datetime import datetime, timezone
from pathlib import Path

from aiokafka import AIOKafkaConsumer
from motor.motor_asyncio import AsyncIOMotorClient
import redis.asyncio as aioredis


def load_root_env():
    """Loads key=value pairs from the repo root .env if not already set in the environment."""
    env_path = Path(__file__).resolve().parents[2] / ".env"
    if not env_path.exists():
        return
    for line in env_path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, val = line.split("=", 1)
        os.environ.setdefault(key.strip(), val.strip().strip('"').strip("'"))


load_root_env()

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
log = logging.getLogger("alert-service")

KAFKA_BOOTSTRAP = os.getenv("REDPANDA_BROKERS") or os.getenv("KAFKA_BOOTSTRAP_SERVERS", "127.0.0.1:19092")
REDIS_URL = os.getenv("REDIS_URL", "redis://127.0.0.1:6380/0")
MONGO_URL = os.getenv("MONGO_URL", "mongodb://parkpal:parkpal_dev@127.0.0.1:27018/parkpal?authSource=admin")
MONGO_DB = os.getenv("MONGO_DB", "parkpal")

TOPICS = [
    "parkpal.public.rides",
    "parkpal.public.food_orders",
    "parkpal.public.reservations",
    "alerts.outbound.v1",
]


def unwrap_debezium(raw: dict) -> tuple[dict | None, dict | None]:
    """Handles both Debezium envelope ({payload: {before, after}}) and flat payloads."""
    body = raw.get("payload", raw)
    if "after" in body or "before" in body:
        return body.get("before"), body.get("after")
    return None, body


async def publish_alert(r: aioredis.Redis, db, guest_id: str, alert_type: str, payload: dict):
    event = {
        "type": alert_type,
        "guest_id": guest_id,
        "payload": payload,
        "ts": datetime.now(timezone.utc).isoformat(),
    }
    encoded = json.dumps(event)
    await r.publish(f"alerts:{guest_id}", encoded)
    if guest_id != "all":
        await r.publish("alerts:all", encoded)

    await db["alerts_log"].insert_one({
        "guest_id": guest_id,
        "type": alert_type,
        "payload": payload,
        "delivered_at": datetime.now(timezone.utc),
    })
    log.info("Published alert [%s] -> alerts:%s", alert_type, guest_id)


async def handle_ride_cdc(r: aioredis.Redis, db, before: dict | None, after: dict | None):
    if not after:
        return
    ride_id = after.get("id") or after.get("slug")
    old_status = (before or {}).get("status")
    new_status = after.get("status")

    if not ride_id or old_status == new_status:
        return

    # 1. Invalidate stale wait cache & update live status in Redis
    await r.delete(f"wait:{ride_id}")
    await r.hdel("waits:all", str(ride_id))
    await r.set(f"ride:status:{ride_id}", str(new_status))
    log.info("Cache invalidated for ride=%s (%s -> %s)", ride_id, old_status, new_status)

    # 2. Record status transition in MongoDB
    await db["ride_status_history"].insert_one({
        "ride_id": ride_id,
        "from": old_status,
        "to": new_status,
        "cause": "cdc_update",
        "ts": datetime.now(timezone.utc),
    })

    # 3. Broadcast closure/pause/weather_hold alert
    if str(new_status).lower() in ("closed", "paused", "weather_hold"):
        await publish_alert(
            r,
            db,
            guest_id="all",
            alert_type="RIDE_STATUS_CHANGED",
            payload={
                "ride_id": ride_id,
                "name": after.get("name", ride_id),
                "status": new_status,
                "message": f"{after.get('name', ride_id)} is now {new_status}.",
            },
        )


async def handle_food_order_cdc(r: aioredis.Redis, db, before: dict | None, after: dict | None):
    if not after:
        return
    old_status = str((before or {}).get("status", "")).lower()
    new_status = str(after.get("status", "")).lower()
    if new_status == "ready" and old_status != "ready":
        guest_id = str(after.get("guest_id", "all"))
        pickup_code = after.get("pickup_code", "N/A")
        await publish_alert(
            r,
            db,
            guest_id=guest_id,
            alert_type="TRAY_READY",
            payload={
                "order_id": str(after.get("id")),
                "pickup_code": pickup_code,
                "message": f"Your tray is ready! Pickup code: {pickup_code}",
            },
        )


async def main():
    r = aioredis.from_url(REDIS_URL, decode_responses=True)
    mongo = AsyncIOMotorClient(MONGO_URL)
    db = mongo[MONGO_DB]

    consumer = AIOKafkaConsumer(
        *TOPICS,
        bootstrap_servers=KAFKA_BOOTSTRAP,
        group_id="parkpal-alert-service",
        auto_offset_reset="latest",
        value_deserializer=lambda v: json.loads(v.decode("utf-8")) if v else {},
    )
    await consumer.start()
    log.info("alert-service listening on %s -> %s", KAFKA_BOOTSTRAP, TOPICS)

    try:
        async for msg in consumer:
            try:
                if msg.topic == "parkpal.public.rides":
                    before, after = unwrap_debezium(msg.value)
                    await handle_ride_cdc(r, db, before, after)
                elif msg.topic == "parkpal.public.food_orders":
                    before, after = unwrap_debezium(msg.value)
                    await handle_food_order_cdc(r, db, before, after)
                elif msg.topic == "alerts.outbound.v1":
                    data = msg.value
                    await publish_alert(
                        r,
                        db,
                        guest_id=str(data.get("guest_id", "all")),
                        alert_type=data.get("type", "AGENT_ALERT"),
                        payload=data.get("payload", data),
                    )
            except Exception as exc:
                log.exception("Failed processing %s: %s", msg.topic, exc)
    finally:
        await consumer.stop()
        await r.aclose()
        mongo.close()


if __name__ == "__main__":
    asyncio.run(main())
