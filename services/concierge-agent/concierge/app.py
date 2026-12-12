from __future__ import annotations

import asyncio
import logging
import time
from contextlib import asynccontextmanager

from fastapi import FastAPI, HTTPException

from .bff_client import BffClient
from .config import Settings
from .events import EventPublisher
from .graph import Deps, build_graph
from .models import AgentResponse, ChatRequest, RebookRequest
from .planner import Planner
from .repo import GuestNotFound, PgRepo

log = logging.getLogger("concierge.app")
REBOOK_DEDUPE_TTL_S = 30.0


def build_real_deps() -> Deps:
    s = Settings.from_env()
    return Deps(
        repo=PgRepo(s.database_url),
        bff=BffClient(s.bff_url, s.slots_path, s.book_path, s.bff_token),
        publisher=EventPublisher(s.kafka_bootstrap),
        planner=Planner.from_settings(s),
        audit_topic=s.audit_topic,
        alert_topic=s.alert_topic,
    )


def create_app(deps: Deps | None = None) -> FastAPI:
    holder: dict[str, Deps] = {}
    locks: dict[str, asyncio.Lock] = {}
    recent: dict[tuple[str, str], tuple[float, AgentResponse]] = {}

    @asynccontextmanager
    async def lifespan(_: FastAPI):
        holder["d"] = deps or build_real_deps()
        yield
        d = holder["d"]
        for c in (d.repo, d.bff, d.publisher):
            try:
                await c.close()
            except Exception:
                pass

    app = FastAPI(title="ParkPal Concierge Agent", lifespan=lifespan)
    graph_cache: dict[str, object] = {}

    def graph():
        if "g" not in graph_cache:
            graph_cache["g"] = build_graph(holder["d"])
        return graph_cache["g"]

    async def run(state: dict) -> AgentResponse:
        gid = state["guest_id"]
        lock = locks.setdefault(gid, asyncio.Lock())   # serialize per guest: no double-booking races
        async with lock:
            try:
                if state["mode"] == "rebook":
                    key = (gid, state["affected_ride_id"])
                    hit = recent.get(key)
                    if hit and time.monotonic() - hit[0] < REBOOK_DEDUPE_TTL_S:
                        return hit[1]
                final = await graph().ainvoke(state)
            except GuestNotFound:
                raise HTTPException(404, f"guest '{gid}' not found")
            except HTTPException:
                raise
            except Exception as e:
                log.exception("agent run failed")
                raise HTTPException(503, f"concierge dependency failure: {type(e).__name__}") from e
            g = final["guardrail"]
            resp = AgentResponse(
                reply=final["reply"],
                guardrail_blocked=g.blocked,
                actions=final["actions"],
                used_llm=final["plan"].used_llm,
                guardrail_code=g.code,
                outcome=final["outcome"],
                published=final["published"],
            )
            if state["mode"] == "rebook" and final["outcome"]["action"] == "REBOOKED":
                recent[(gid, state["affected_ride_id"])] = (time.monotonic(), resp)
            return resp

    @app.get("/health")
    async def health():
        return {"status": "ok", "service": "concierge-agent"}

    @app.post("/chat", response_model=AgentResponse)
    async def chat(req: ChatRequest):
        return await run({"mode": "chat", "guest_id": req.guest_id, "message": req.message})

    @app.post("/rebook-weather", response_model=AgentResponse)
    async def rebook(req: RebookRequest):
        return await run({"mode": "rebook", "guest_id": req.guest_id, "affected_ride_id": req.affected_ride_id, "message": ""})

    return app


app = create_app()
