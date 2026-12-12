from __future__ import annotations

from functools import lru_cache
from pathlib import Path

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict

_REPO_ROOT = Path(__file__).resolve().parents[2]
_ENV_FILES = tuple(
    str(p) for p in (_REPO_ROOT / ".env", Path(__file__).resolve().parent / ".env") if p.is_file()
)


class Settings(BaseSettings):
    """Host-side defaults match `.env.example` (Postgres 5433, Redis 6380, Kafka 19092, OTLP 4317)."""

    model_config = SettingsConfigDict(
        env_file=_ENV_FILES or None,
        env_file_encoding="utf-8",
        extra="ignore",
        case_sensitive=False,
    )

    database_url: str = "postgresql://parkpal:parkpal_dev_pw@localhost:5433/parkpal"
    redis_url: str = "redis://:redis_dev_pw@localhost:6380/0"
    kafka_bootstrap_servers: str = "localhost:19092"
    otel_exporter_otlp_endpoint: str = "http://localhost:4317"
    otel_service_namespace: str = "parkpal"
    otel_service_name: str = "parkpal-bff"

    bff_host: str = "127.0.0.1"
    bff_port: int = 8000

    db_pool_min_size: int = 5
    db_pool_max_size: int = 80

    rate_limit_enabled: bool = True
    rate_limit_window_seconds: int = 60
    rate_limit_ip: int = 120
    rate_limit_device: int = 60
    rate_limit_ticket: int = 30

    kafka_wait_topic: str = "ride.wait.v1"
    kafka_footfall_topic: str = "crowd.footfall.v1"
    kafka_consumer_group: str = "parkpal-bff-waits"
    kafka_enabled: bool = True

    idempotency_ttl_seconds: int = 86_400

    default_family_id: str = "f0000000-0000-4000-8000-000000000001"


@lru_cache
def get_settings() -> Settings:
    return Settings()


def asyncpg_dsn(url: str) -> str:
    """asyncpg wants postgresql:// — strip SQLAlchemy-style +asyncpg if present."""
    if url.startswith("postgresql+asyncpg://"):
        return "postgresql://" + url.removeprefix("postgresql+asyncpg://")
    if url.startswith("postgres+asyncpg://"):
        return "postgresql://" + url.removeprefix("postgres+asyncpg://")
    return url
