import json
import unittest
import urllib.error
import urllib.request

BASE = "http://127.0.0.1:8000"


def req(method: str, path: str, body: dict | None = None, token: str | None = None):
    data = json.dumps(body).encode() if body is not None else None
    headers = {"Content-Type": "application/json"} if body is not None else {}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    r = urllib.request.Request(f"{BASE}{path}", data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(r, timeout=5) as resp:
            return resp.status, json.loads(resp.read().decode())
    except urllib.error.HTTPError as e:
        raw = e.read().decode()
        try:
            return e.code, json.loads(raw)
        except Exception:
            return e.code, raw


class ParkPalProductionQA(unittest.TestCase):
    def test_01_guest_and_ops_jwt_login(self):
        code, guest = req("POST", "/api/auth/quick-login", {"role": "guest"})
        self.assertEqual(code, 200)
        self.assertEqual(guest["user"]["role"], "guest")

        code, ops = req("POST", "/api/auth/quick-login", {"role": "ops"})
        self.assertEqual(code, 200)
        self.assertEqual(ops["user"]["role"], "ops")

        me_code, me = req("GET", "/api/auth/me", token=ops["access_token"])
        self.assertEqual(me_code, 200)
        self.assertEqual(me["sub"], "ops@parkpal.app")

    def test_02_rbac_blocks_guest_from_ops_endpoints(self):
        _, guest = req("POST", "/api/auth/quick-login", {"role": "guest"})
        code, _ = req("POST", "/api/admin/rain", {}, token=guest["access_token"])
        self.assertIn(code, (401, 403, 404))

        code_unauth, _ = req("POST", "/api/turnstile/verify", {"pass_token": "PP1.x.y"})
        self.assertEqual(code_unauth, 401)

    def test_03_turnstile_rejects_forged_signature(self):
        _, ops = req("POST", "/api/auth/quick-login", {"role": "ops"})
        code, res = req("POST", "/api/turnstile/verify", {"pass_token": "PP1.forged.sig"}, token=ops["access_token"])
        self.assertEqual(code, 200)
        self.assertEqual(res["decision"], "DENIED")

    def test_04_guests_and_rides_live_from_postgres(self):
        code_g, guests = req("GET", "/api/guests")
        self.assertEqual(code_g, 200)
        self.assertGreaterEqual(len(guests), 3)

        code_r, rides = req("GET", "/api/rides")
        self.assertEqual(code_r, 200)
        self.assertGreater(len(rides), 0)


if __name__ == "__main__":
    unittest.main(verbosity=2)
