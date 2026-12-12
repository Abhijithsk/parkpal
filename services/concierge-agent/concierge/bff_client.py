"""Calls the existing BFF virtual-pass endpoints (http://127.0.0.1:8000)."""
from __future__ import annotations

import logging
import httpx
from .models import Claim

log = logging.getLogger("concierge.bff")
MAX_SLOT_ATTEMPTS = 8


class BffError(Exception):
    pass


def _slot_id(s: dict) -> str | None:
    v = s.get("slot_id", s.get("id"))
    return str(v) if v is not None else None


def _available(s: dict) -> bool:
    if "available" in s:
        return bool(s["available"])
    for k in ("remaining", "capacity_remaining", "spots_left"):
        if k in s:
            return (s[k] or 0) > 0
    return True


class BffClient:
    def __init__(self, base_url: str, slots_path: str = "/api/rides/{ride_id}", book_path: str = "/api/reservations", token: str = ""):
        headers = {"Authorization": f"Bearer {token}"} if token else {}
        self._http = httpx.AsyncClient(base_url=base_url, headers=headers, timeout=httpx.Timeout(10.0, connect=3.0))
        self._slots_path = "/api/rides/{ride_id}" if slots_path == "/api/virtual-pass/slots" else slots_path
        self._book_path = "/api/reservations" if book_path == "/api/virtual-pass/book" else book_path

    async def list_slots(self, ride_id: str) -> list[dict]:
        try:
            if "{ride_id}" in self._slots_path:
                r = await self._http.get(self._slots_path.format(ride_id=ride_id))
            else:
                r = await self._http.get(self._slots_path, params={"ride_id": ride_id})
        except httpx.HTTPError as e:
            raise BffError(f"BFF unreachable: {e}") from e
        if r.status_code != 200:
            raise BffError(f"slots lookup failed ({r.status_code}); check BFF_SLOTS_PATH={self._slots_path}")
        data = r.json()
        slots = data.get("slots", []) if isinstance(data, dict) else data
        return [s for s in slots if isinstance(s, dict) and _slot_id(s) and _available(s)]

    async def claim_first_available_slot(
        self, guest_id: str, ride_id: str, idem_key: str, family_id: str | None = None
    ) -> Claim | None:
        """Tries open slots in order; a 409/422 means someone else won the race -> try the next slot."""
        for slot in (await self.list_slots(ride_id))[:MAX_SLOT_ATTEMPTS]:
            sid = _slot_id(slot)
            payload = {
                "family_id": family_id or guest_id,
                "ride_id": ride_id,
                "slot_id": sid,
                "rider_count": 1,
            }
            try:
                r = await self._http.post(
                    self._book_path,
                    json=payload,
                    headers={"Idempotency-Key": f"{idem_key}:{sid}"},
                )
            except httpx.HTTPError as e:
                raise BffError(f"BFF unreachable: {e}") from e
            if r.status_code in (200, 201):
                body = r.json() if r.content else {}
                body = body if isinstance(body, dict) else {}
                return Claim(
                    ride_id=ride_id,
                    slot_id=sid,
                    slot_start=str(slot.get("slot_start") or slot.get("start") or slot.get("start_time") or "") or None,
                    reservation_id=str(body.get("reservation_id") or body.get("id") or "") or None,
                )
            if r.status_code in (409, 422):
                log.info("slot %s for %s taken/rejected (%s), trying next", sid, ride_id, r.text[:120])
                continue
            raise BffError(f"booking failed ({r.status_code}): {r.text[:200]}")
        return None

    async def close(self) -> None:
        await self._http.aclose()
