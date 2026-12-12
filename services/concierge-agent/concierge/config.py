"""Settings. Loads the repo-root .env automatically (same pattern as alert-service)."""
from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path

from dotenv import load_dotenv


def load_root_env() -> None:
    for parent in Path(__file__).resolve().parents:
        env = parent / ".env"
        if env.is_file():
            load_dotenv(env, override=False)
            return


load_root_env()


@dataclass(frozen=True)
class Settings:
    bff_url: str
    bff_token: str
    slots_path: str
    book_path: str
    database_url: str
    kafka_bootstrap: str
    audit_topic: str
    alert_topic: str
    groq_api_key: str
    groq_model: str
    gemini_api_key: str
    gemini_model: str
    anthropic_api_key: str
    anthropic_model: str
    llm_timeout_s: float

    @classmethod
    def from_env(cls) -> "Settings":
        g = os.environ.get
        db = g("DATABASE_URL") or (
            f"postgresql://{g('POSTGRES_USER', 'parkpal')}:{g('POSTGRES_PASSWORD', 'parkpal')}"
            f"@{g('POSTGRES_HOST', '127.0.0.1')}:{g('POSTGRES_PORT', '5433')}/{g('POSTGRES_DB', 'parkpal')}"
        )
        return cls(
            bff_url=g("BFF_URL", "http://127.0.0.1:8000").rstrip("/"),
            bff_token=g("BFF_SERVICE_TOKEN", ""),
            slots_path=g("BFF_SLOTS_PATH", "/api/rides/{ride_id}"),
            book_path=g("BFF_BOOK_PATH", "/api/reservations"),
            database_url=db,
            kafka_bootstrap=g("KAFKA_BOOTSTRAP", g("REDPANDA_BROKERS", "127.0.0.1:19092")),
            audit_topic=g("AGENT_AUDIT_TOPIC", "agent.actions.v1"),
            alert_topic=g("ALERTS_OUTBOUND_TOPIC", "alerts.outbound.v1"),
            groq_api_key=g("GROQ_API_KEY", ""),
            groq_model=g("GROQ_MODEL", "llama-3.3-70b-versatile"),
            gemini_api_key=g("GEMINI_API_KEY", ""),
            gemini_model=g("GEMINI_MODEL", "gemini-2.5-flash"),
            anthropic_api_key=g("ANTHROPIC_API_KEY", ""),
            anthropic_model=g("ANTHROPIC_MODEL", "claude-sonnet-4-20250514"),
            llm_timeout_s=float(g("LLM_TIMEOUT_S", g("CONCIERGE_LLM_TIMEOUT_S", "4"))),
        )
