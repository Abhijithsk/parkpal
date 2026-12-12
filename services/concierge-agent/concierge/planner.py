"""Planner: Groq (primary) -> Gemini (fallback) -> deterministic local planner.

The LLM can only phrase the reply and pick among guardrail-approved ride ids; any other
choice is discarded. Replies for guardrail-triggered cases are always deterministic.
"""
from __future__ import annotations

import asyncio
import json
import logging
import re
from dataclasses import dataclass

import httpx

from .guardrails import Guardrail
from .models import Guest, Ride

log = logging.getLogger("concierge.planner")

SYSTEM = (
    "You are ParkPal's friendly theme-park concierge. Reply ONLY with a JSON object "
    '{"reply": string, "ride_id": string|null}. Rules: only mention or choose rides from '
    "allowed_rides; ride_id must be one of their ids or null; never say a booking is already "
    "done (the system confirms it afterwards); max 60 words; no markdown."
)


@dataclass
class Plan:
    reply: str
    ride_id: str | None
    used_llm: bool


@dataclass(frozen=True)
class _Provider:
    name: str
    url: str
    api_key: str
    model: str


def fmt(r: Ride) -> str:
    wait = f"{r.wait_minutes} min wait" if r.wait_minutes is not None else "wait unknown"
    return f"{r.name} ({'indoor' if r.is_indoor else 'outdoor'}, {wait})"


def local_plan(mode: str, guest: Guest, rides: list[Ride], g: Guardrail) -> Plan:
    by_id = {r.id: r for r in rides}
    alts = ", ".join(fmt(r) for r in g.alternatives) or "none right now"
    req = by_id.get(g.requested_ride_id) if g.requested_ride_id else None
    if mode == "rebook":
        if g.no_op:
            return Plan(f"I can't rebook {guest.name}: {g.reason}.", None, False)
        best = g.alternatives[0]
        return Plan(
            f"{req.name} is on weather hold. I'll move {guest.name} to {fmt(best)}, "
            f"which is height-safe and unaffected by weather.",
            best.id, False,
        )
    if g.blocked:
        return Plan(
            f"I can't book {req.name if req else 'that ride'} for {guest.name}: {g.reason}. "
            f"Safe, open alternatives: {alts}.",
            None, False,
        )
    if g.code == "RIDE_UNAVAILABLE":
        return Plan(f"{g.reason}, so I can't book it. Open, height-safe options: {alts}.", None, False)
    if req and g.can_book and g.wants_booking:
        return Plan(f"Sure, I'll reserve the next open Virtual Pass slot for {req.name}.", req.id, False)
    if req and g.can_book:
        return Plan(f"{fmt(req)} is open and safe for {guest.name}. Want me to book a slot?", req.id, False)
    if g.wants_booking:
        return Plan(f"Which ride should I book? Height-safe options right now: {alts}.", None, False)
    return Plan(f"Best height-safe rides for {guest.name} right now: {alts}.", None, False)


def _text(content) -> str:
    if isinstance(content, str):
        return content
    return "".join(b.get("text", "") if isinstance(b, dict) else str(b) for b in content)


class Planner:
    def __init__(self, llm=None, timeout_s: float = 4.0, providers: list[_Provider] | None = None):
        self._llm = llm
        self._timeout = timeout_s
        self._providers = providers or []

    @classmethod
    def from_settings(cls, s) -> "Planner":
        providers: list[_Provider] = []
        if getattr(s, "groq_api_key", ""):
            providers.append(_Provider(
                "groq",
                "https://api.groq.com/openai/v1/chat/completions",
                s.groq_api_key,
                s.groq_model,
            ))
        if getattr(s, "gemini_api_key", ""):
            providers.append(_Provider(
                "gemini",
                "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
                s.gemini_api_key,
                s.gemini_model,
            ))
        if providers:
            log.info("LLM provider chain: %s", " -> ".join(f"{p.name}({p.model})" for p in providers))
            return cls(None, s.llm_timeout_s, providers)
        if getattr(s, "anthropic_api_key", ""):
            from langchain_anthropic import ChatAnthropic
            llm = ChatAnthropic(
                model=s.anthropic_model, api_key=s.anthropic_api_key,
                temperature=0, max_tokens=400, timeout=s.llm_timeout_s, max_retries=1,
            )
            return cls(llm, s.llm_timeout_s)
        log.warning("No LLM API keys set: using deterministic local planner")
        return cls(None, s.llm_timeout_s)

    async def _call_provider(self, p: _Provider, facts_json: str) -> str:
        payload = {
            "model": p.model,
            "messages": [
                {"role": "system", "content": SYSTEM},
                {"role": "user", "content": facts_json},
            ],
            "temperature": 0.1,
            "max_tokens": 600,
            **( {"response_format": {"type": "json_object"}} if p.name == "gemini" else {} ),
        }
        headers = {"Authorization": f"Bearer {p.api_key}", "Content-Type": "application/json"}
        async with httpx.AsyncClient(timeout=httpx.Timeout(self._timeout), verify=False) as client:
            for attempt in range(2):
                r = await client.post(p.url, json=payload, headers=headers)
                if r.status_code == 429 and attempt == 0:
                    log.warning("%s returned 429; retrying once after 0.4s", p.name)
                    await asyncio.sleep(0.4)
                    continue
                r.raise_for_status()
                body = r.json()
                return str(body["choices"][0]["message"]["content"])
        raise RuntimeError(f"{p.name} exhausted retries")

    def _parse_plan(self, raw_text: str, pool: list[Ride], allowed: list[str] | None, fallback: Plan) -> Plan:
        raw = re.sub(r"^```(?:json)?|```$", "", raw_text.strip(), flags=re.M).strip()
        m = re.search(r"\{.*\}", raw, re.S)
        data = json.loads(m.group(0) if m else raw)
        reply = str(data["reply"]).strip()
        rid = data.get("ride_id")
        ids = {r.id for r in pool}
        if not reply:
            raise ValueError("empty reply")
        if rid not in ids:
            rid = fallback.ride_id
        if allowed:
            rid = allowed[0]
        return Plan(reply, rid, True)

    async def plan(self, mode: str, guest: Guest, rides: list[Ride], g: Guardrail, message: str) -> Plan:
        fallback = local_plan(mode, guest, rides, g)
        # Guardrail-triggered / no-op / not-actionable cases stay deterministic.
        if (not self._providers and self._llm is None) or g.blocked or g.no_op or g.code in {"RIDE_UNAVAILABLE", "UNKNOWN_RIDE"}:
            return fallback
        allowed = [g.requested_ride_id] if (mode == "chat" and g.can_book and g.requested_ride_id) else None
        pool = [r for r in rides if r.id in allowed] if allowed else g.alternatives
        facts_json = json.dumps({
            "mode": mode,
            "guest": {"name": guest.name, "height_cm": guest.height_cm},
            "guest_message": message,
            "affected_ride": g.requested_ride_id if mode == "rebook" else None,
            "allowed_rides": [
                {"id": r.id, "name": r.name, "indoor": r.is_indoor, "wait_minutes": r.wait_minutes} for r in pool
            ],
        })
        for p in self._providers:
            try:
                raw_text = await self._call_provider(p, facts_json)
                plan = self._parse_plan(raw_text, pool, allowed, fallback)
                log.info("LLM planner answered via %s (%s)", p.name, p.model)
                return plan
            except Exception as e:
                log.warning("LLM provider %s (%s) failed: %s", p.name, p.model, e)
        if self._llm is not None:
            try:
                from langchain_core.messages import HumanMessage, SystemMessage
                msg = await asyncio.wait_for(
                    self._llm.ainvoke([SystemMessage(content=SYSTEM), HumanMessage(content=facts_json)]),
                    timeout=self._timeout + 5,
                )
                return self._parse_plan(_text(msg.content), pool, allowed, fallback)
            except Exception as e:
                log.warning("Anthropic LLM planner failed (%s); using local planner", e)
        return fallback
