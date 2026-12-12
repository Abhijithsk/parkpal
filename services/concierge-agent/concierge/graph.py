"""LangGraph StateGraph: load_context -> height_safety_guardrail -> concierge_planner
-> execute_action -> publish_audit_and_alert."""
from __future__ import annotations

import logging
import uuid
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any, TypedDict

from langgraph.graph import END, START, StateGraph

from . import guardrails
from .bff_client import BffError
from .guardrails import Guardrail
from .models import Claim, Guest, Ride
from .planner import Plan, Planner, fmt

log = logging.getLogger("concierge.graph")


class AgentState(TypedDict, total=False):
    mode: str                      # "chat" | "rebook"
    guest_id: str
    message: str
    affected_ride_id: str | None
    guest: Guest
    rides: list[Ride]
    guardrail: Guardrail
    plan: Plan
    actions: list[dict[str, Any]]
    outcome: dict[str, Any]
    outcome_text: str
    reply: str
    published: dict[str, bool | None]


@dataclass
class Deps:
    repo: Any
    bff: Any
    publisher: Any
    planner: Planner
    audit_topic: str = "agent.actions.v1"
    alert_topic: str = "alerts.outbound.v1"


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def build_graph(d: Deps):
    async def load_context(s: AgentState) -> AgentState:
        guest = await d.repo.get_guest(s["guest_id"])
        rides = await d.repo.list_rides()
        return {"guest": guest, "rides": rides, "actions": []}

    async def height_safety_guardrail(s: AgentState) -> AgentState:
        if s["mode"] == "rebook":
            g = guardrails.evaluate_rebook(s["guest"], s["rides"], s["affected_ride_id"])
        else:
            g = guardrails.evaluate_chat(s["guest"], s["rides"], s["message"])
        actions = list(s["actions"])
        if g.blocked:
            actions.append({
                "type": "SAFETY_BLOCKED", "code": g.code, "ride_id": g.requested_ride_id,
                "reason": g.reason, "safe_alternatives": [r.id for r in g.alternatives],
            })
        return {"guardrail": g, "actions": actions}

    async def concierge_planner(s: AgentState) -> AgentState:
        plan = await d.planner.plan(s["mode"], s["guest"], s["rides"], s["guardrail"], s.get("message", ""))
        return {"plan": plan}

    async def execute_action(s: AgentState) -> AgentState:
        g, guest, plan = s["guardrail"], s["guest"], s["plan"]
        by_id = {r.id: r for r in s["rides"]}
        actions = list(s["actions"])
        mode = s["mode"]

        if g.blocked:
            return {"actions": actions, "outcome": {"action": "SAFETY_BLOCKED", "ride_id": g.requested_ride_id}, "outcome_text": ""}
        if mode == "rebook" and g.no_op:
            return {"actions": actions, "outcome": {"action": "NO_ACTION", "ride_id": g.requested_ride_id, "code": g.code}, "outcome_text": ""}
        if mode == "chat" and not (g.wants_booking and g.can_book and g.requested_ride_id):
            return {"actions": actions, "outcome": {"action": "NO_ACTION", "ride_id": g.requested_ride_id, "code": g.code}, "outcome_text": ""}

        if mode == "chat":
            candidates = [g.requested_ride_id]            # never silently substitute another ride in chat
        else:
            ordered = [r.id for r in g.alternatives]      # already indoor + height-safe + open, Space Dome first
            candidates = ([plan.ride_id] if plan.ride_id in ordered else []) + [i for i in ordered if i != plan.ride_id]

        claim: Claim | None = None
        error: str | None = None
        for rid in candidates:
            ride = by_id[rid]
            # Defense in depth: re-verify immediately before touching the booking API.
            if not (guardrails.height_check(guest, ride)[0] and guardrails.is_bookable(ride)):
                actions.append({"type": "GUARDRAIL_RECHECK_SKIPPED", "ride_id": rid})
                continue
            try:
                claim = await (d.bff.claim_first_available_slot(
                    guest.id, rid, idem_key=f"concierge:{mode}:{guest.id}:{g.requested_ride_id or rid}"
                , family_id=getattr(guest, 'family_id', None)) if 'family_id' in getattr(d.bff.claim_first_available_slot, '__code__', type('', (), {'co_varnames': ()})()).co_varnames else d.bff.claim_first_available_slot(
                    guest.id, rid, idem_key=f"concierge:{mode}:{guest.id}:{g.requested_ride_id or rid}"
                ))
            except BffError as e:
                error = str(e)
                log.error("booking error: %s", e)
                break
            if claim:
                break
            actions.append({"type": "NO_OPEN_SLOT", "ride_id": rid})

        if claim:
            label = "REBOOKED" if mode == "rebook" else "BOOKED"
            actions.append({
                "type": label, "ride_id": claim.ride_id, "slot_id": claim.slot_id,
                "slot_start": claim.slot_start, "reservation_id": claim.reservation_id,
            })
            ride = by_id[claim.ride_id]
            when = f" at {claim.slot_start}" if claim.slot_start else ""
            text = f"Done: {guest.name} is booked on {ride.name}{when}."
            return {"actions": actions, "outcome_text": text, "outcome": {
                "action": label, "ride_id": claim.ride_id, "slot_id": claim.slot_id,
                "slot_start": claim.slot_start, "reservation_id": claim.reservation_id,
                "from_ride_id": g.requested_ride_id if mode == "rebook" else None,
            }}
        text = "I couldn't reach the booking system just now, so nothing was booked." if error else \
               "No open Virtual Pass slots were available, so nothing was booked."
        return {"actions": actions, "outcome_text": text,
                "outcome": {"action": "BOOKING_FAILED" if error else "NO_SLOT_AVAILABLE", "ride_id": candidates[0] if candidates else None, "error": error}}

    async def publish_audit_and_alert(s: AgentState) -> AgentState:
        g, guest, out = s["guardrail"], s["guest"], s["outcome"]
        ride_id = out.get("ride_id") or g.requested_ride_id
        audit = {
            "event_id": str(uuid.uuid4()),
            "guest_id": guest.id,
            "action": out["action"],
            "guardrail_triggered": g.triggered,
            "ride_id": ride_id,
            "ts": _now(),
            "details": {"mode": s["mode"], "code": g.code, "reason": g.reason or None,
                        "slot_id": out.get("slot_id"), "used_llm": s["plan"].used_llm},
        }
        published: dict[str, bool | None] = {
            "audit": await d.publisher.publish(d.audit_topic, guest.id, audit),
            "alert": None,
        }
        if out["action"] == "REBOOKED":
            to_ride = next(r for r in s["rides"] if r.id == out["ride_id"])
            from_ride = next((r for r in s["rides"] if r.id == out.get("from_ride_id")), None)
            alert = {
                "guest_id": guest.id,
                "type": "AGENT_REBOOKED",
                "payload": {
                    "from_ride_id": out.get("from_ride_id"),
                    "from_ride_name": from_ride.name if from_ride else None,
                    "to_ride_id": to_ride.id,
                    "to_ride_name": to_ride.name,
                    "slot_id": out.get("slot_id"),
                    "slot_start": out.get("slot_start"),
                    "reservation_id": out.get("reservation_id"),
                    "message": f"{from_ride.name if from_ride else 'Your ride'} is on weather hold. "
                               f"We moved you to {to_ride.name}.",
                },
                "ts": _now(),
            }
            published["alert"] = await d.publisher.publish(d.alert_topic, guest.id, alert)
        reply = s["plan"].reply + (f"\n\n{s['outcome_text']}" if s.get("outcome_text") else "")
        return {"published": published, "reply": reply}

    sg = StateGraph(AgentState)
    sg.add_node("load_context", load_context)
    sg.add_node("height_safety_guardrail", height_safety_guardrail)
    sg.add_node("concierge_planner", concierge_planner)
    sg.add_node("execute_action", execute_action)
    sg.add_node("publish_audit_and_alert", publish_audit_and_alert)
    sg.add_edge(START, "load_context")
    sg.add_edge("load_context", "height_safety_guardrail")
    sg.add_edge("height_safety_guardrail", "concierge_planner")
    sg.add_edge("concierge_planner", "execute_action")
    sg.add_edge("execute_action", "publish_audit_and_alert")
    sg.add_edge("publish_audit_and_alert", END)
    return sg.compile()
