"""DETERMINISTIC safety logic. Pure Python: no LLM, no I/O. Fails closed on missing data."""
from __future__ import annotations

import re
from dataclasses import dataclass, field

from .models import Guest, Ride

PRIORITY_RIDES = ("space-dome",)
BOOK_RE = re.compile(r"\b(book|reserve|rebook|claim|get me|virtual pass|slot|sign me up)\b", re.I)


def height_check(guest: Guest, ride: Ride) -> tuple[bool, str]:
    if guest.height_cm is None:
        return False, f"{guest.name}'s height is unknown, so ride safety cannot be verified"
    if ride.min_height_cm is None:
        return False, f"the minimum height for {ride.name} is unknown"
    if guest.height_cm < ride.min_height_cm:
        return False, (
            f"{ride.name} requires {ride.min_height_cm} cm and "
            f"{guest.name} is {guest.height_cm} cm"
        )
    return True, ""


def is_bookable(ride: Ride) -> bool:
    return ride.status == "open"


def _rank(r: Ride) -> tuple:
    pri = PRIORITY_RIDES.index(r.id) if r.id in PRIORITY_RIDES else len(PRIORITY_RIDES)
    return (0 if r.is_indoor else 1, pri, r.wait_minutes if r.wait_minutes is not None else 10_000, r.name)


def safe_rides(guest: Guest, rides: list[Ride], exclude: set[str] = frozenset(), indoor_only: bool = False) -> list[Ride]:
    out = [
        r for r in rides
        if r.id not in exclude
        and is_bookable(r)
        and height_check(guest, r)[0]
        and (r.is_indoor or not indoor_only)
    ]
    return sorted(out, key=_rank)


def parse_intent(message: str, rides: list[Ride]) -> tuple[bool, str | None]:
    text = re.sub(r"[-_]+", " ", message.lower())
    wants = bool(BOOK_RE.search(message))
    for r in sorted(rides, key=lambda x: -len(x.name)):
        for needle in {r.name.lower(), r.id.lower().replace("-", " ")}:
            if re.search(rf"\b{re.escape(needle)}\b", text):
                return wants, r.id
    return wants, None


@dataclass
class Guardrail:
    blocked: bool = False            # SAFETY block (height / unknown data)
    code: str | None = None          # SAFETY_BLOCKED | HEIGHT_UNKNOWN | RIDE_UNAVAILABLE | UNKNOWN_RIDE | NOT_ON_HOLD | NO_SAFE_ALTERNATIVE
    reason: str = ""
    requested_ride_id: str | None = None
    wants_booking: bool = False
    can_book: bool = False
    no_op: bool = False
    filtered_by_height: list[str] = field(default_factory=list)
    alternatives: list[Ride] = field(default_factory=list)

    @property
    def triggered(self) -> bool:
        return self.blocked or bool(self.filtered_by_height)


def evaluate_chat(guest: Guest, rides: list[Ride], message: str) -> Guardrail:
    wants, rid = parse_intent(message, rides)
    by_id = {r.id: r for r in rides}
    g = Guardrail(wants_booking=wants, requested_ride_id=rid)
    exclude = {rid} if rid else set()
    g.alternatives = safe_rides(guest, rides, exclude=exclude)[:3]
    if rid is None:
        return g
    ride = by_id[rid]
    ok, why = height_check(guest, ride)
    if not ok:
        g.blocked, g.reason = True, why
        g.code = "HEIGHT_UNKNOWN" if "unknown" in why else "SAFETY_BLOCKED"
        return g
    if not is_bookable(ride):
        g.code, g.reason = "RIDE_UNAVAILABLE", f"{ride.name} is currently {ride.status.replace('_', ' ')}"
        return g
    g.can_book = True
    return g


def evaluate_rebook(guest: Guest, rides: list[Ride], affected_ride_id: str) -> Guardrail:
    by_id = {r.id: r for r in rides}
    g = Guardrail(requested_ride_id=affected_ride_id, wants_booking=True)
    affected = by_id.get(affected_ride_id)
    if affected is None:
        g.no_op, g.code, g.reason = True, "UNKNOWN_RIDE", f"unknown ride '{affected_ride_id}'"
        return g
    if affected.status != "weather_hold":
        g.no_op, g.code = True, "NOT_ON_HOLD"
        g.reason = f"{affected.name} is not on weather hold (status: {affected.status})"
        return g
    exclude = {affected_ride_id}
    g.alternatives = safe_rides(guest, rides, exclude=exclude, indoor_only=True)
    g.filtered_by_height = [
        r.id for r in rides
        if r.id not in exclude and r.is_indoor and is_bookable(r) and not height_check(guest, r)[0]
    ]
    if not g.alternatives:
        g.no_op, g.code = True, "NO_SAFE_ALTERNATIVE"
        g.reason = f"no open, height-safe indoor ride is available for {guest.name}"
    else:
        g.can_book = True
    return g
