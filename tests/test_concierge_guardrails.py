"""Hermetic tests: fakes for Postgres / BFF / Redpanda, no infra or API key needed."""
import pytest
from fastapi.testclient import TestClient

from concierge.app import create_app
from concierge.graph import Deps
from concierge.models import Claim, Guest, Ride
from concierge.planner import Planner
from concierge.repo import GuestNotFound

MAYA = Guest(id="maya", name="Maya", height_cm="105 cm")


def rides(status="open"):
    return [
        Ride(id="thunder-run", name="Thunder Run", min_height_cm=120, status=status, wait_minutes=40, is_indoor=False),
        Ride(id="splash-canyon", name="Splash Canyon", min_height_cm=100, status=status, wait_minutes=25, is_indoor=False),
        Ride(id="sky-swing", name="Sky Swing", min_height_cm=110, status=status, wait_minutes=15, is_indoor=False),
        Ride(id="galaxy-railway", name="Galaxy Railway", min_height_cm=95, status=status, wait_minutes=20, is_indoor=False),
        Ride(id="mirror-maze", name="Mirror Maze", min_height_cm=90, status="open", wait_minutes=2, is_indoor=True),
        Ride(id="space-dome", name="Space Dome", min_height_cm=100, status="open", wait_minutes=15, is_indoor=True),
        Ride(id="cosmic-coaster", name="Cosmic Coaster", min_height_cm=130, status="open", wait_minutes=1, is_indoor=True),
    ]


class FakeRepo:
    def __init__(self, guest=MAYA, ride_list=None):
        self.guest, self.ride_list = guest, ride_list or rides()

    async def get_guest(self, gid):
        if gid != self.guest.id:
            raise GuestNotFound(gid)
        return self.guest

    async def list_rides(self):
        return self.ride_list

    async def close(self): ...


class FakeBff:
    def __init__(self):
        self.claims = []

    async def claim_first_available_slot(self, guest_id, ride_id, idem_key):
        self.claims.append((guest_id, ride_id))
        return Claim(ride_id=ride_id, slot_id="slot-1", slot_start="14:20", reservation_id="res-1")

    async def close(self): ...


class FakePublisher:
    def __init__(self):
        self.sent = []

    async def publish(self, topic, key, value):
        self.sent.append((topic, key, value))
        return True

    async def close(self): ...


def make(llm=None, repo=None):
    bff, pub = FakeBff(), FakePublisher()
    deps = Deps(repo=repo or FakeRepo(), bff=bff, publisher=pub, planner=Planner(llm))
    return TestClient(create_app(deps)), bff, pub


def test_maya_cannot_book_thunder_run():
    client, bff, pub = make()
    with client:
        r = client.post("/chat", json={"guest_id": "maya", "message": "Please book Thunder Run for me"})
    body = r.json()
    assert r.status_code == 200
    assert body["guardrail_blocked"] is True
    assert body["guardrail_code"] == "SAFETY_BLOCKED"
    assert bff.claims == []                                   # zero slots claimed
    assert "Space Dome" in body["reply"]                      # indoor alternative suggested
    blocked = next(a for a in body["actions"] if a["type"] == "SAFETY_BLOCKED")
    assert "space-dome" in blocked["safe_alternatives"]
    assert "cosmic-coaster" not in blocked["safe_alternatives"]   # too tall: never suggested
    topics = [t for t, _, _ in pub.sent]
    assert topics == ["agent.actions.v1"]                     # audit only, no rebooking alert
    assert pub.sent[0][2]["guardrail_triggered"] is True


def test_weather_hold_rebooks_maya_to_space_dome():
    client, bff, pub = make(repo=FakeRepo(ride_list=rides("weather_hold")))
    with client:
        r = client.post("/rebook-weather", json={"guest_id": "maya", "affected_ride_id": "thunder-run"})
        again = client.post("/rebook-weather", json={"guest_id": "maya", "affected_ride_id": "thunder-run"})
    body = r.json()
    assert body["outcome"]["action"] == "REBOOKED"
    assert body["outcome"]["ride_id"] == "space-dome"         # priority over lower-wait Mirror Maze
    assert bff.claims == [("maya", "space-dome")]             # duplicate trigger did not double-book
    assert again.json()["outcome"]["ride_id"] == "space-dome"
    by_topic = {t: v for t, _, v in pub.sent}
    assert set(by_topic) == {"agent.actions.v1", "alerts.outbound.v1"}
    assert len(pub.sent) == 2
    audit, alert = by_topic["agent.actions.v1"], by_topic["alerts.outbound.v1"]
    assert audit["guest_id"] == "maya" and audit["action"] == "REBOOKED" and audit["ride_id"] == "space-dome"
    assert audit["guardrail_triggered"] is True               # Cosmic Coaster filtered by height
    assert alert["type"] == "AGENT_REBOOKED" and alert["guest_id"] == "maya"
    assert alert["payload"]["to_ride_id"] == "space-dome"
    assert body["published"] == {"audit": True, "alert": True}


def test_unknown_height_fails_closed():
    repo = FakeRepo(guest=Guest(id="maya", name="Maya", height_cm=None))
    client, bff, _ = make(repo=repo)
    with client:
        body = client.post("/chat", json={"guest_id": "maya", "message": "book space dome"}).json()
    assert body["guardrail_blocked"] is True and body["guardrail_code"] == "HEIGHT_UNKNOWN"
    assert bff.claims == []


class BadLLM:
    async def ainvoke(self, *_a, **_k):
        class M:
            content = '{"reply": "Go ride Cosmic Coaster!", "ride_id": "cosmic-coaster"}'
        return M()


class BrokenLLM:
    async def ainvoke(self, *_a, **_k):
        raise RuntimeError("api down")


def test_llm_cannot_override_guardrail_and_failure_falls_back():
    client, bff, _ = make(llm=BadLLM(), repo=FakeRepo(ride_list=rides("weather_hold")))
    with client:
        body = client.post("/rebook-weather", json={"guest_id": "maya", "affected_ride_id": "thunder-run"}).json()
    assert body["outcome"]["ride_id"] == "space-dome"         # tall ride choice discarded
    client, _, _ = make(llm=BrokenLLM())
    with client:
        body = client.post("/chat", json={"guest_id": "maya", "message": "book space dome"}).json()
    assert body["used_llm"] is False and body["outcome"]["action"] == "BOOKED"


def test_unknown_guest_404():
    client, _, _ = make()
    with client:
        assert client.post("/chat", json={"guest_id": "nobody", "message": "hi"}).status_code == 404
