from __future__ import annotations

import asyncio
import json
import logging

from aiokafka import AIOKafkaConsumer
from redis.asyncio import Redis

from settings import Settings

log = logging.getLogger("parkpal.bff.waits")


async def apply_wait_event(redis: Redis, event: dict) -> None:
    ride_id = event["ride_id"]
    payload = json.dumps(event)
    summary = json.dumps(
        {
            "wait_minutes": event.get("wait_minutes"),
            "status": event.get("status"),
            "ts": event.get("ts"),
            "queue_length": event.get("queue_length"),
        }
    )
    pipe = redis.pipeline(transaction=True)
    pipe.set(f"wait:{ride_id}", payload)
    pipe.hset("waits:all", ride_id, summary)
    await pipe.execute()


async def consume_wait_times(redis: Redis, settings: Settings, stop: asyncio.Event) -> None:
    if not settings.kafka_enabled:
        log.info("kafka consumer disabled")
        return

    backoff = 2.0
    while not stop.is_set():
        consumer: AIOKafkaConsumer | None = None
        try:
            consumer = AIOKafkaConsumer(
                settings.kafka_wait_topic,
                bootstrap_servers=settings.kafka_bootstrap_servers.split(","),
                group_id=settings.kafka_consumer_group,
                enable_auto_commit=True,
                auto_offset_reset="latest",
                value_deserializer=lambda b: json.loads(b.decode("utf-8")),
                key_deserializer=lambda b: b.decode("utf-8") if b else None,
            )
            await consumer.start()
            log.info(
                "consuming %s from %s",
                settings.kafka_wait_topic,
                settings.kafka_bootstrap_servers,
            )
            backoff = 2.0
            while not stop.is_set():
                batch = await consumer.getmany(timeout_ms=1000, max_records=50)
                for _tp, messages in batch.items():
                    for msg in messages:
                        if isinstance(msg.value, dict) and "ride_id" in msg.value:
                            await apply_wait_event(redis, msg.value)
        except asyncio.CancelledError:
            raise
        except Exception:
            log.exception("wait consumer loop failed; retrying in %.0fs", backoff)
            try:
                await asyncio.wait_for(stop.wait(), timeout=backoff)
            except TimeoutError:
                pass
            backoff = min(backoff * 2, 30)
        finally:
            if consumer is not None:
                try:
                    await consumer.stop()
                except Exception:
                    log.debug("consumer stop failed", exc_info=True)
