"""Redpanda publisher (Kafka protocol). Never raises into the request path."""
from __future__ import annotations

import asyncio
import json
import logging

log = logging.getLogger("concierge.events")


class EventPublisher:
    def __init__(self, bootstrap: str):
        self._bootstrap = bootstrap
        self._producer = None
        self._lock = asyncio.Lock()

    async def _ensure(self):
        async with self._lock:
            if self._producer is None:
                from aiokafka import AIOKafkaProducer

                p = AIOKafkaProducer(
                    bootstrap_servers=self._bootstrap,
                    acks="all",
                    enable_idempotence=True,
                    request_timeout_ms=5000,
                    value_serializer=lambda v: json.dumps(v).encode(),
                    key_serializer=lambda k: k.encode(),
                )
                await asyncio.wait_for(p.start(), timeout=6)
                self._producer = p
            return self._producer

    async def publish(self, topic: str, key: str, value: dict) -> bool:
        try:
            p = await self._ensure()
            await asyncio.wait_for(p.send_and_wait(topic, value=value, key=key), timeout=6)
            return True
        except Exception as e:  # broker down must not break the demo response
            log.error("publish to %s failed: %s", topic, e)
            async with self._lock:
                if self._producer is not None:
                    try:
                        await self._producer.stop()
                    except Exception:
                        pass
                    self._producer = None
            return False

    async def close(self) -> None:
        if self._producer is not None:
            await self._producer.stop()
